const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { exec } = require('child_process');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const yts = require('yt-search');

const REQUESTED_PORT = process.env.PORT ? Number(process.env.PORT) : null;
const FALLBACK_PORT = 3000;
let activePort = REQUESTED_PORT || 80;
const AUTO_OPEN_BROWSER = process.argv.includes('--open');
const YOUTUBE_API_KEY = String(process.env.YOUTUBE_API_KEY || '').trim();
const IS_CLOUD = Boolean(process.env.RENDER || process.env.KOYEB_APP_NAME || process.env.RAILWAY_ENVIRONMENT || process.env.NODE_ENV === 'production');
const ROOM_INACTIVITY_MS = Math.max(1000, Number(process.env.ROOM_INACTIVITY_MS) || 3 * 60 * 1000);

const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const app = express();
app.set('trust proxy', 1);

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  pingInterval: 15000,
  pingTimeout: 25000
});

app.use(express.json());
app.use(express.static(PUBLIC_DIR, { index: false }));

// ---------------------------------------------------------------------------
// Curated Family Karaoke Quick Categories
// ---------------------------------------------------------------------------
const CATEGORIES = [
  { id: 'hot', icon: '🔥', label: 'Nhạc Trẻ Hot', query: 'nhạc trẻ karaoke hot nhất hiện nay' },
  { id: 'bolero', icon: '🎸', label: 'Bolero Trữ Tình', query: 'karaoke nhạc bolero trữ tình hay nhất' },
  { id: 'nhacvang', icon: '📻', label: 'Nhạc Vàng Bất Hủ', query: 'karaoke nhạc vàng xưa bất hủ' },
  { id: 'songca', icon: '💑', label: 'Song Ca Nam Nữ', query: 'karaoke song ca nam nữ hay nhất' },
  { id: 'remix', icon: '⚡', label: 'Remix Sôi Động', query: 'karaoke nhạc trẻ remix sôi động' },
  { id: 'quehuong', icon: '🌾', label: 'Quê Hương & Dân Ca', query: 'karaoke nhạc quê hương dân ca trữ tình' },
  { id: 'nhacdo', icon: '⭐', label: 'Nhạc Đỏ Hào Hùng', query: 'karaoke nhạc đỏ cách mạng hay nhất' },
  { id: 'thieunhi', icon: '🧸', label: 'Thiếu Nhi Cho Bé', query: 'karaoke nhạc thiếu nhi vui nhộn' }
];

const SCORE_MESSAGES = [
  { min: 99, text: 'Tuyệt đỉnh! Giọng ca vàng của gia đình! 🏆' },
  { min: 97, text: 'Xuất sắc như ca sĩ chuyên nghiệp! 🌟' },
  { min: 95, text: 'Quá ngọt ngào, cả nhà vỗ tay rần rần! 👏' },
  { min: 93, text: 'Hát rất truyền cảm, làm thêm bài nữa nào! 🎤' },
  { min: 90, text: 'Phong độ cực ổn, không khí quá vui! 🎉' }
];

// ---------------------------------------------------------------------------
// Persistence (Global blocked embeds + Per-room Favorites, History, Settings)
// ---------------------------------------------------------------------------
function loadStore() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      const rooms = parsed.rooms && typeof parsed.rooms === 'object' ? parsed.rooms : {};
      // Migrate v1 single-room data to default room if present
      if (!rooms.default && (Array.isArray(parsed.favorites) || Array.isArray(parsed.history))) {
        rooms.default = {
          favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
          history: Array.isArray(parsed.history) ? parsed.history : [],
          tvSettings: {
            showQrOverlay: parsed.tvSettings?.showQrOverlay !== false,
            showHud: parsed.tvSettings?.showHud !== false,
            autoHideHud: parsed.tvSettings?.autoHideHud !== false,
            scoringEnabled: parsed.tvSettings?.scoringEnabled !== false
          }
        };
      }
      return {
        blockedEmbedIds: Array.isArray(parsed.blockedEmbedIds) ? parsed.blockedEmbedIds : [],
        rooms
      };
    }
  } catch (err) {
    console.warn('[Store] Không đọc được store.json, tạo mới:', err.message);
  }
  return {
    blockedEmbedIds: [],
    rooms: {}
  };
}

const persisted = loadStore();

function saveStore() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(persisted, null, 2), 'utf8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (err) {
    console.warn('[Store] Lỗi lưu store.json:', err.message);
  }
}

function sanitizeRoomId(raw) {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24);
  return clean || 'default';
}

function getPersistedRoom(roomId) {
  if (!persisted.rooms[roomId]) {
    persisted.rooms[roomId] = {
      favorites: [],
      history: [],
      tvSettings: {
        showQrOverlay: true,
        showHud: true,
        autoHideHud: true,
        scoringEnabled: true
      }
    };
  }
  const r = persisted.rooms[roomId];
  if (!Array.isArray(r.favorites)) r.favorites = [];
  if (!Array.isArray(r.history)) r.history = [];
  if (!r.tvSettings) {
    r.tvSettings = { showQrOverlay: true, showHud: true, autoHideHud: true, scoringEnabled: true };
  }
  return r;
}

// ---------------------------------------------------------------------------
// Network & URL Helpers (LAN + Cloud HTTPS Reverse Proxy)
// ---------------------------------------------------------------------------
const VIRTUAL_IFACE_RE = /(loopback|vethernet|wsl|virtualbox|vmware|docker|hyper-v|tailscale|zerotier|warp|cloudflare|bluetooth|tap|tun|nordlynx|hamachi)/i;
const TV_UA_RE = /(android.*tv|googletv|browsehere|tvbro|tv bro|web0s|webos|netcast|lge|lg browser|large screen|webappmanager|tizen|smart-?tv|bravia|tcl|vidaa|hbbtv|viera|opera tv|cobalt|aftb|aftt|aftm|afts|crkey)/i;

function getLanAddresses() {
  const ifaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (info.address.startsWith('169.254.')) continue;

      let priority = 0;
      if (VIRTUAL_IFACE_RE.test(name)) priority -= 100;
      if (/wi-fi|wifi|wlan/i.test(name)) priority += 30;
      if (/ethernet/i.test(name)) priority += 25;
      if (info.address.startsWith('192.168.')) priority += 20;
      else if (info.address.startsWith('10.')) priority += 10;
      else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(info.address)) priority += 5;

      candidates.push({ name, address: info.address, priority });
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);
  const primary = candidates[0]?.address || '127.0.0.1';
  return { primary, all: candidates };
}

function formatHostPort(host, port, proto = 'http') {
  if ((proto === 'http' && port === 80) || (proto === 'https' && port === 443)) {
    return `${proto}://${host}`;
  }
  return `${proto}://${host}:${port}`;
}

function getBaseUrl(req) {
  const hostHeader = req.get('host') || '';
  const proto = req.headers['x-forwarded-proto']
    ? String(req.headers['x-forwarded-proto']).split(',')[0].trim()
    : req.protocol || 'http';

  const isLocalHost =
    !hostHeader ||
    hostHeader.startsWith('localhost') ||
    hostHeader.startsWith('127.0.0.1');

  if (!isLocalHost) {
    return `${proto}://${hostHeader}`;
  }
  const { primary } = getLanAddresses();
  return formatHostPort(primary, activePort, 'http');
}

function isTvUserAgent(req) {
  const ua = String(req.headers['user-agent'] || '');
  return TV_UA_RE.test(ua);
}

// ---------------------------------------------------------------------------
// YouTube Search (Fast Innertube JSON + Official API v3 + yt-search fallback)
// ---------------------------------------------------------------------------
const searchCache = new Map();
const inFlightSearches = new Map();
const SEARCH_CACHE_TTL_MS = 30 * 60 * 1000;
const blockedEmbedIds = new Set(persisted.blockedEmbedIds || []);
const BEAT_GOC_RE = /(beat\s*g[oố]c|official|mv\s*g[oố]c|b[aả]n\s*g[oố]c)/i;

function rememberBlockedEmbed(videoId) {
  if (!videoId || blockedEmbedIds.has(videoId)) return;
  blockedEmbedIds.add(videoId);
  persisted.blockedEmbedIds = Array.from(blockedEmbedIds).slice(-500);
  saveStore();
}

function cleanSongTitleForFallback(rawTitle) {
  return String(rawTitle || '')
    .replace(/[\[\(【][^\]\)】]*[\]\)】]/g, ' ')
    .replace(/\|.*$/g, ' ')
    .replace(
      /\b(karaoke|beat\s*g[oố]c|beat|instrumental|official|mv|video|lyric|lyrics|hd|4k|full|tone\s*nam|tone\s*n[uữ]|chu[aẩ]n|nh[aạ]c\s*s[oố]ng)\b/gi,
      ' '
    )
    .replace(/[-_•/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractYouTubeVideoId(input) {
  if (!input) return null;
  const trimmed = String(input).trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;

  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = url.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) return id;
    }
    if (host.endsWith('youtube.com')) {
      const v = url.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const parts = url.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && parts[1]) {
        if (/^[a-zA-Z0-9_-]{11}$/.test(parts[1])) return parts[1];
      }
    }
  } catch (_) {}
  return null;
}

function buildSearchQuery(rawQuery, mode = 'karaoke') {
  const q = String(rawQuery || '').trim();
  if (!q) return '';
  const lower = q.toLowerCase();

  switch (mode) {
    case 'original':
      return q;
    case 'tone-nam':
      return `${q} karaoke tone nam`;
    case 'tone-nu':
      return `${q} karaoke tone nữ`;
    case 'bolero':
      return lower.includes('karaoke') ? `${q} bolero` : `${q} karaoke bolero`;
    case 'remix':
      return lower.includes('karaoke') ? `${q} remix` : `${q} karaoke remix`;
    case 'karaoke':
    default:
      if (lower.includes('karaoke') || lower.includes('beat') || lower.includes('instrumental')) {
        return q;
      }
      return `${q} karaoke`;
  }
}

function formatSeconds(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function parseIso8601Duration(iso) {
  const m = String(iso || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function normalizeYtsVideo(v) {
  if (!v || !v.videoId) return null;
  const seconds = Number(v.seconds || v.duration?.seconds || 0);
  return {
    videoId: v.videoId,
    title: v.title || 'Không có tiêu đề',
    channel: v.author?.name || v.channel || 'YouTube',
    durationText: v.timestamp || v.duration?.timestamp || (seconds ? formatSeconds(seconds) : ''),
    seconds,
    thumbnail: v.thumbnail || v.image || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
    views: Number(v.views || 0)
  };
}

async function searchViaYouTubeApi(query) {
  if (!YOUTUBE_API_KEY) return [];
  const searchUrl =
    `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true` +
    `&regionCode=VN&relevanceLanguage=vi&maxResults=18&q=${encodeURIComponent(query)}` +
    `&key=${encodeURIComponent(YOUTUBE_API_KEY)}`;

  const res = await fetch(searchUrl);
  if (!res.ok) throw new Error(`YouTube API HTTP ${res.status}`);
  const data = await res.json();
  const rawItems = (data.items || []).filter((it) => it?.id?.videoId);
  if (rawItems.length === 0) return [];

  // Batch fetch exact durations (only 1 API unit total!)
  const ids = rawItems.map((it) => it.id.videoId).join(',');
  const durMap = new Map();
  try {
    const detUrl =
      `https://www.googleapis.com/youtube/v3/videos?part=contentDetails,status` +
      `&id=${encodeURIComponent(ids)}&key=${encodeURIComponent(YOUTUBE_API_KEY)}`;
    const detRes = await fetch(detUrl);
    if (detRes.ok) {
      const detData = await detRes.json();
      for (const item of detData.items || []) {
        durMap.set(item.id, {
          seconds: parseIso8601Duration(item.contentDetails?.duration),
          embeddable: item.status?.embeddable !== false
        });
      }
    }
  } catch (_) {}

  return rawItems
    .map((it) => {
      const vid = it.id.videoId;
      const meta = durMap.get(vid);
      if (meta && !meta.embeddable) return null;
      const seconds = meta?.seconds || 0;
      return {
        videoId: vid,
        title: decodeHtmlEntities(it.snippet?.title || 'Karaoke'),
        channel: decodeHtmlEntities(it.snippet?.channelTitle || 'YouTube'),
        durationText: seconds ? formatSeconds(seconds) : '',
        seconds,
        thumbnail:
          it.snippet?.thumbnails?.high?.url ||
          it.snippet?.thumbnails?.medium?.url ||
          `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        views: 0
      };
    })
    .filter((v) => v && (v.seconds === 0 || (v.seconds > 20 && v.seconds < 7200)));
}

async function searchViaInnertubeJson(query) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
      },
      body: JSON.stringify({
        query,
        params: 'EgIQAQ%3D%3D', // Filter: Videos only (skips channels/playlists/shelves => ~5x smaller & faster!)
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: '2.20260101.00.00',
            hl: 'vi',
            gl: 'VN'
          }
        }
      })
    });
    if (!res.ok) throw new Error(`Innertube HTTP ${res.status}`);
    const data = await res.json();
    const sections =
      data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
    const results = [];

    for (const section of sections) {
      const items = section?.itemSectionRenderer?.contents || [];
      for (const item of items) {
        const vr = item.videoRenderer;
        if (!vr || !vr.videoId) continue;
        const durationText = vr.lengthText?.simpleText || '';
        if (!durationText) continue; // skip live streams
        const parts = durationText.split(':').map(Number);
        let seconds = 0;
        if (parts.length === 2) seconds = parts[0] * 60 + parts[1];
        else if (parts.length === 3) seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
        if (seconds <= 20 || seconds >= 7200) continue;

        const title = vr.title?.runs?.map((r) => r.text).join('') || vr.title?.simpleText || 'Karaoke';
        const channel =
          vr.ownerText?.runs?.[0]?.text || vr.longBylineText?.runs?.[0]?.text || 'YouTube';

        results.push({
          videoId: vr.videoId,
          title,
          channel,
          durationText,
          seconds,
          thumbnail: `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`,
          views: 0
        });
        if (results.length >= 20) break;
      }
      if (results.length >= 20) break;
    }
    return results;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchYouTubeSuggestions(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);
  try {
    const url = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=vi&gl=VN&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.[1]) ? data[1].slice(0, 6) : [];
  } catch (_) {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

async function fallbackScrapeYouTube(query) {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=vi&gl=VN`;
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8'
    }
  });
  if (!res.ok) throw new Error(`YouTube HTTP ${res.status}`);
  const html = await res.text();
  const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!match) return [];

  const data = JSON.parse(match[1]);
  const sections =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
  const results = [];

  for (const section of sections) {
    const items = section?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      const vr = item.videoRenderer;
      if (!vr || !vr.videoId) continue;
      const title = vr.title?.runs?.map((r) => r.text).join('') || vr.title?.simpleText || '';
      const channel = vr.ownerText?.runs?.[0]?.text || 'YouTube';
      const durationText = vr.lengthText?.simpleText || '';
      if (!durationText) continue;
      const parts = durationText.split(':').map(Number);
      let seconds = 0;
      if (parts.length === 2) seconds = parts[0] * 60 + parts[1];
      else if (parts.length === 3) seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];

      results.push({
        videoId: vr.videoId,
        title,
        channel,
        durationText,
        seconds,
        thumbnail: `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`,
        views: 0
      });
      if (results.length >= 20) break;
    }
    if (results.length >= 20) break;
  }
  return results;
}

async function lookupSingleVideo(videoId) {
  try {
    const v = await yts({ videoId });
    const norm = normalizeYtsVideo(v);
    if (norm) return norm;
  } catch (_) {}
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&format=json`;
    const res = await fetch(oembedUrl);
    if (res.ok) {
      const data = await res.json();
      return {
        videoId,
        title: data.title || `Video ${videoId}`,
        channel: data.author_name || 'YouTube',
        durationText: '',
        seconds: 0,
        thumbnail: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        views: 0
      };
    }
  } catch (_) {}
  return {
    videoId,
    title: `Video YouTube (${videoId})`,
    channel: 'YouTube',
    durationText: '',
    seconds: 0,
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    views: 0
  };
}

async function searchYouTube(rawQuery, mode = 'karaoke') {
  const directId = extractYouTubeVideoId(rawQuery);
  if (directId) {
    const item = await lookupSingleVideo(directId);
    return { query: rawQuery, effectiveQuery: rawQuery, isDirectUrl: true, items: [item] };
  }

  const effectiveQuery = buildSearchQuery(rawQuery, mode);
  if (!effectiveQuery) return { query: '', effectiveQuery: '', items: [] };

  const cacheKey = effectiveQuery.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) {
    return {
      query: rawQuery,
      effectiveQuery,
      cached: true,
      items: cached.items.filter((x) => !blockedEmbedIds.has(x.videoId))
    };
  }

  // Deduplicate simultaneous identical searches
  if (inFlightSearches.has(cacheKey)) {
    const sharedItems = await inFlightSearches.get(cacheKey);
    return {
      query: rawQuery,
      effectiveQuery,
      items: sharedItems.filter((x) => !blockedEmbedIds.has(x.videoId))
    };
  }

  const searchPromise = (async () => {
    let items = [];

    if (YOUTUBE_API_KEY) {
      try {
        items = await searchViaYouTubeApi(effectiveQuery);
      } catch (err) {
        console.warn('[Search] YouTube API v3 lỗi, chuyển sang Innertube:', err.message);
      }
    }

    // Fast path: direct Innertube JSON API (~5x smaller & avoids heavy HTML DOM parsing on free CPU!)
    if (items.length === 0) {
      try {
        items = await searchViaInnertubeJson(effectiveQuery);
      } catch (err) {
        console.warn('[Search] Innertube JSON lỗi, chuyển sang yt-search:', err.message);
      }
    }

    // Fallback 1: yt-search
    if (items.length === 0) {
      try {
        const res = await yts({ query: effectiveQuery, hl: 'vi', gl: 'VN' });
        items = (res.videos || [])
          .map(normalizeYtsVideo)
          .filter((v) => v && v.seconds > 20 && v.seconds < 7200)
          .slice(0, 20);
      } catch (err) {
        console.warn('[Search] yt-search lỗi, chuyển sang HTML fallback:', err.message);
      }
    }

    // Fallback 2: HTML regex extraction
    if (items.length === 0) {
      try {
        items = await fallbackScrapeYouTube(effectiveQuery);
      } catch (err) {
        console.error('[Search] Tất cả nguồn tìm kiếm đều lỗi:', err.message);
        throw new Error('Không thể tìm kiếm trên YouTube lúc này. Thử lại sau vài giây nhé!');
      }
    }

    if (searchCache.size >= 250) {
      const oldestKey = searchCache.keys().next().value;
      searchCache.delete(oldestKey);
    }
    searchCache.set(cacheKey, { ts: Date.now(), items });
    return items;
  })();

  inFlightSearches.set(cacheKey, searchPromise);
  try {
    const items = await searchPromise;
    return {
      query: rawQuery,
      effectiveQuery,
      items: items.filter((x) => !blockedEmbedIds.has(x.videoId))
    };
  } finally {
    inFlightSearches.delete(cacheKey);
  }
}

// Background pre-warm quick categories so tapping any category is instant (~150ms)!
function prewarmCategories() {
  CATEGORIES.forEach((cat, idx) => {
    setTimeout(() => {
      searchYouTube(cat.query, 'original').catch(() => {});
    }, 2500 + idx * 650);
  });
}

// ---------------------------------------------------------------------------
// Multi-Room Karaoke State Machine
// ---------------------------------------------------------------------------
function uid() {
  return crypto.randomBytes(6).toString('hex');
}

const activeRooms = new Map();

function getRoom(rawRoomId) {
  const roomId = sanitizeRoomId(rawRoomId);
  if (!activeRooms.has(roomId)) {
    activeRooms.set(roomId, {
      roomId,
      nowPlaying: null,
      queue: [],
      player: {
        status: 'idle',
        currentTime: 0,
        duration: 0,
        volume: 90,
        muted: false
      },
      pendingScore: null,
      tvClients: new Set(),
      remoteClients: new Set(),
      scoreTimer: null,
      errorRetryTimer: null,
      inactivityTimer: null,
      lastActivity: Date.now()
    });
  }
  const room = activeRooms.get(roomId);
  room.lastActivity = Date.now();
  return room;
}

function clearRoomTimers(room) {
  if (room.scoreTimer) {
    clearTimeout(room.scoreTimer);
    room.scoreTimer = null;
  }
  if (room.errorRetryTimer) {
    clearTimeout(room.errorRetryTimer);
    room.errorRetryTimer = null;
  }
}

function clearInactivityTimer(room) {
  if (room.inactivityTimer) {
    clearTimeout(room.inactivityTimer);
    room.inactivityTimer = null;
  }
}

function resetRoomToIdle(room, reasonText) {
  clearRoomTimers(room);
  clearInactivityTimer(room);
  const hadContent = Boolean(room.nowPlaying || room.queue.length > 0 || room.pendingScore);
  room.nowPlaying = null;
  room.queue = [];
  room.pendingScore = null;
  room.player.status = 'idle';
  room.player.currentTime = 0;
  room.player.duration = 0;
  if (hadContent) {
    broadcastRoomState(room);
    io.to(channelOf(room.roomId)).emit('tv:loadSong', null);
    if (reasonText) {
      io.to(channelOf(room.roomId)).emit('toast', { type: 'info', message: reasonText });
    }
    console.log(`[Room:${room.roomId}] Tự động làm mới phòng sau ${Math.round(ROOM_INACTIVITY_MS / 1000)}s không sử dụng.`);
  }
}

/**
 * Keeps the 3-minute inactivity reset timer accurate:
 * - Active singing (TV connected + player status === 'playing'): timer OFF (never interrupts a song!)
 * - No TV connected OR player is paused/buffering/idle while room still holds songs:
 *   starts/refreshes a 3-minute countdown; if still inactive when it fires, clears queue & returns TV to QR screen.
 */
function syncRoomInactivityTimer(room, forceRestart = false) {
  const hasContent = Boolean(room.nowPlaying || room.queue.length > 0 || room.pendingScore);
  if (!hasContent) {
    clearInactivityTimer(room);
    return;
  }

  const activelyPlayingOnTv = room.tvClients.size > 0 && room.player.status === 'playing';
  if (activelyPlayingOnTv) {
    clearInactivityTimer(room);
    return;
  }

  if (room.inactivityTimer && !forceRestart) {
    return;
  }

  clearInactivityTimer(room);
  room.inactivityTimer = setTimeout(() => {
    room.inactivityTimer = null;
    const stillActive = room.tvClients.size > 0 && room.player.status === 'playing';
    if (!stillActive) {
      resetRoomToIdle(room, '⏳ Đã tự làm mới phòng hát sau 3 phút không sử dụng.');
    }
  }, ROOM_INACTIVITY_MS);
}

// Clean up idle empty rooms from RAM after 6 hours
setInterval(() => {
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  for (const [id, room] of activeRooms.entries()) {
    if (
      id !== 'default' &&
      room.tvClients.size === 0 &&
      room.remoteClients.size === 0 &&
      room.lastActivity < cutoff
    ) {
      clearRoomTimers(room);
      clearInactivityTimer(room);
      activeRooms.delete(id);
    }
  }
}, 30 * 60 * 1000);

function channelOf(roomId) {
  return `room:${roomId}`;
}

function getPublicRoomState(room) {
  const store = getPersistedRoom(room.roomId);
  return {
    roomId: room.roomId,
    nowPlaying: room.nowPlaying,
    queue: room.queue,
    player: room.player,
    tvSettings: store.tvSettings,
    pendingScore: room.pendingScore,
    favorites: store.favorites,
    history: store.history.slice(0, 40),
    clients: {
      tvCount: room.tvClients.size,
      remoteCount: room.remoteClients.size
    }
  };
}

function broadcastRoomState(room) {
  io.to(channelOf(room.roomId)).emit('state:update', getPublicRoomState(room));
}

function pushRoomHistory(room, song) {
  if (!song || !song.videoId) return;
  const store = getPersistedRoom(room.roomId);
  const entry = {
    videoId: song.videoId,
    title: song.title,
    channel: song.channel,
    durationText: song.durationText || '',
    seconds: song.seconds || 0,
    thumbnail: song.thumbnail || `https://i.ytimg.com/vi/${song.videoId}/hqdefault.jpg`,
    addedBy: song.addedBy || 'Gia đình',
    playedAt: Date.now()
  };
  store.history = [entry, ...store.history.filter((h) => h.videoId !== entry.videoId)].slice(0, 60);
  saveStore();
}

function playEntry(room, entry) {
  clearRoomTimers(room);
  room.pendingScore = null;
  room.nowPlaying = entry;
  room.player.status = entry ? 'buffering' : 'idle';
  room.player.currentTime = 0;
  room.player.duration = entry?.seconds || 0;
  syncRoomInactivityTimer(room, true);
  broadcastRoomState(room);
  io.to(channelOf(room.roomId)).emit('tv:loadSong', entry);
}

function advanceQueue(room) {
  clearRoomTimers(room);
  room.pendingScore = null;
  if (room.queue.length > 0) {
    const next = room.queue.shift();
    playEntry(room, next);
  } else {
    playEntry(room, null);
  }
}

function generateFunScore() {
  const score = 92 + Math.floor(Math.random() * 9);
  const msgObj = SCORE_MESSAGES.find((m) => score >= m.min) || SCORE_MESSAGES[SCORE_MESSAGES.length - 1];
  return { score, message: msgObj.text };
}

function handleSongEnded(room, entryId) {
  if (!room.nowPlaying || room.nowPlaying.id !== entryId) return;
  const finished = room.nowPlaying;
  pushRoomHistory(room, finished);

  const store = getPersistedRoom(room.roomId);
  const shouldScore = store.tvSettings.scoringEnabled && room.player.currentTime >= 15;
  if (shouldScore) {
    clearRoomTimers(room);
    const { score, message } = generateFunScore();
    const nextSong = room.queue[0] || null;
    const countdownMs = 4500;
    room.pendingScore = {
      score,
      message,
      finishedTitle: finished.title,
      finishedBy: finished.addedBy || 'Gia đình',
      nextTitle: nextSong?.title || null,
      nextBy: nextSong?.addedBy || null,
      endsAt: Date.now() + countdownMs
    };
    room.nowPlaying = null;
    room.player.status = 'idle';
    room.player.currentTime = 0;
    broadcastRoomState(room);
    io.to(channelOf(room.roomId)).emit('tv:showScore', room.pendingScore);

    room.scoreTimer = setTimeout(() => {
      room.scoreTimer = null;
      advanceQueue(room);
    }, countdownMs);
  } else {
    advanceQueue(room);
  }
}

async function findAlternativeKaraokeVersion(entry, markCurrentBlocked = true) {
  if (markCurrentBlocked) rememberBlockedEmbed(entry.videoId);
  const triedIds = new Set(entry.triedVideoIds || []);
  triedIds.add(entry.videoId);

  const baseTitle = entry.originalCleanTitle || cleanSongTitleForFallback(entry.title) || entry.title;
  const retryCount = Number(entry.retryCount || 0);

  const fallbackQueries = [
    `${baseTitle} karaoke`,
    `${baseTitle} karaoke acoustic guitar`,
    `${baseTitle} karaoke piano nhạc sống`,
    `${baseTitle} karaoke cover tone`
  ];

  const queryOrder = [];
  for (let i = retryCount; i < fallbackQueries.length; i++) queryOrder.push(fallbackQueries[i]);
  for (let i = 0; i < Math.min(retryCount, fallbackQueries.length); i++) queryOrder.push(fallbackQueries[i]);

  for (const q of queryOrder) {
    try {
      const alt = await searchYouTube(q, 'original');
      const candidates = (alt.items || []).filter(
        (x) => !triedIds.has(x.videoId) && !blockedEmbedIds.has(x.videoId)
      );
      if (candidates.length === 0) continue;
      const preferred = candidates.find((x) => !BEAT_GOC_RE.test(x.title)) || candidates[0];
      if (preferred) {
        return {
          ...entry,
          id: uid(),
          videoId: preferred.videoId,
          title: preferred.title,
          channel: preferred.channel,
          durationText: preferred.durationText,
          seconds: preferred.seconds,
          thumbnail: preferred.thumbnail,
          originalCleanTitle: baseTitle,
          retryCount: retryCount + 1,
          triedVideoIds: Array.from(triedIds).concat(preferred.videoId)
        };
      }
    } catch (_) {}
  }
  return null;
}

async function handleSongEmbedError(room, entryId, code) {
  if (!room.nowPlaying || room.nowPlaying.id !== entryId) return;
  const broken = room.nowPlaying;
  rememberBlockedEmbed(broken.videoId);

  const retryCount = Number(broken.retryCount || 0);
  const maxRetries = 4;

  if (retryCount < maxRetries && (code === 101 || code === 150 || code === 100 || code === 153)) {
    io.to(channelOf(room.roomId)).emit('toast', {
      type: 'warning',
      message: `Bản "${broken.title}" bị khóa phát nhúng (${code}). Đang tìm bản karaoke khác (${retryCount + 1}/${maxRetries})...`
    });
    const swapped = await findAlternativeKaraokeVersion(broken, true);
    if (swapped && room.nowPlaying && room.nowPlaying.id === entryId) {
      io.to(channelOf(room.roomId)).emit('toast', {
        type: 'info',
        message: `🔄 Đã tự đổi sang bản khác: ${swapped.title}`
      });
      playEntry(room, swapped);
      return;
    }
  }

  io.to(channelOf(room.roomId)).emit('toast', {
    type: 'warning',
    message: `Bài "${broken.title}" bị bản quyền khóa phát nhúng trên các bản tìm thấy. Tự chuyển bài tiếp theo...`
  });
  clearRoomTimers(room);
  room.errorRetryTimer = setTimeout(() => {
    room.errorRetryTimer = null;
    advanceQueue(room);
  }, 2500);
}

// ---------------------------------------------------------------------------
// HTTP Routes (Multi-Room + Auto TV Detection + Cloud Health Check)
// ---------------------------------------------------------------------------
app.get('/healthz', (_req, res) => {
  res.json({ ok: true, uptime: Math.round(process.uptime()), rooms: activeRooms.size });
});

app.get('/', (req, res) => {
  // On Cloud (Render), always serve the TV player at root so LG/Samsung/Android Boxes never land on PC dashboard
  if (IS_CLOUD || isTvUserAgent(req)) {
    return res.sendFile(path.join(PUBLIC_DIR, 'tv.html'));
  }
  return res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});
app.get('/dashboard', (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
app.get(['/tv', '/t'], (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'tv.html')));
app.get(['/remote', '/r'], (_req, res) => res.sendFile(path.join(PUBLIC_DIR, 'remote.html')));
app.get('/apk', (_req, res) => {
  res.redirect('https://github.com/VietChuu/family-karaoke-box/releases/latest/download/Karaoke-Gia-Dinh-TV.apk');
});

app.get('/api/info', async (req, res) => {
  try {
    const lan = getLanAddresses();
    const hostname = os.hostname().toLowerCase();
    const baseUrl = getBaseUrl(req);
    const roomId = sanitizeRoomId(req.query.room);
    const roomQuery = roomId && roomId !== 'default' ? `?room=${encodeURIComponent(roomId)}` : '';
    const remoteUrl = `${baseUrl}/remote${roomQuery}`;
    const tvUrl = `${baseUrl}/tv${roomQuery}`;
    const tvShortUrl = `${baseUrl}${roomQuery}`;
    const tvLocalUrl = `${formatHostPort(`${hostname}.local`, activePort, 'http')}${roomQuery}`;

    const qrDataUrl = await QRCode.toDataURL(remoteUrl, {
      width: 360,
      margin: 2,
      color: { dark: '#111827', light: '#FFFFFF' }
    });
    res.json({
      port: activePort,
      isCloud: IS_CLOUD,
      hasYouTubeApiKey: Boolean(YOUTUBE_API_KEY),
      roomId,
      lanPrimary: lan.primary,
      lanAll: lan.all,
      hostname,
      baseUrl,
      remoteUrl,
      tvUrl,
      tvShortUrl,
      tvLocalUrl,
      qrDataUrl
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/categories', (_req, res) => {
  res.json({ categories: CATEGORIES });
});

app.get('/api/suggest', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q || q.length < 2) return res.json({ suggestions: [] });
  const suggestions = await fetchYouTubeSuggestions(q);
  res.json({ suggestions });
});

app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const mode = String(req.query.mode || 'karaoke');
  if (!q) return res.json({ query: '', effectiveQuery: '', items: [] });

  try {
    const result = await searchYouTube(q, mode);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Lỗi tìm kiếm YouTube' });
  }
});

app.get('/api/state', (req, res) => {
  const room = getRoom(req.query.room);
  res.json(getPublicRoomState(room));
});

// ---------------------------------------------------------------------------
// Socket.IO Real-time Sync (Isolated Per Room)
// ---------------------------------------------------------------------------
io.on('connection', (socket) => {
  const role = socket.handshake.query.role === 'tv' ? 'tv' : 'remote';
  const roomId = sanitizeRoomId(socket.handshake.query.room);
  const room = getRoom(roomId);
  const roomChannel = channelOf(roomId);

  socket.join(roomChannel);
  if (role === 'tv') room.tvClients.add(socket.id);
  else room.remoteClients.add(socket.id);

  syncRoomInactivityTimer(room, false);
  socket.emit('state:update', getPublicRoomState(room));
  broadcastRoomState(room);

  socket.on('disconnect', () => {
    room.tvClients.delete(socket.id);
    room.remoteClients.delete(socket.id);
    if (role === 'tv' && room.tvClients.size === 0 && room.player.status === 'playing') {
      room.player.status = 'paused';
    }
    syncRoomInactivityTimer(room, role === 'tv' && room.tvClients.size === 0);
    broadcastRoomState(room);
  });

  socket.on('queue:add', (payload = {}, ack) => {
    const song = payload.song;
    if (!song || !song.videoId) {
      if (ack) ack({ ok: false, error: 'Thiếu thông tin bài hát' });
      return;
    }

    const entry = {
      id: uid(),
      videoId: song.videoId,
      title: String(song.title || 'Bài hát Karaoke').slice(0, 140),
      channel: String(song.channel || 'YouTube').slice(0, 80),
      durationText: song.durationText || '',
      seconds: Number(song.seconds || 0),
      thumbnail: song.thumbnail || `https://i.ytimg.com/vi/${song.videoId}/hqdefault.jpg`,
      addedBy: String(payload.addedBy || 'Gia đình').trim().slice(0, 24) || 'Gia đình',
      addedAt: Date.now()
    };

    const priority = Boolean(payload.priority);
    const playNow = Boolean(payload.playNow);

    if (playNow) {
      if (room.nowPlaying) pushRoomHistory(room, room.nowPlaying);
      playEntry(room, entry);
      if (ack) ack({ ok: true, mode: 'playing', entry });
      return;
    }

    if (!room.nowPlaying && !room.scoreTimer) {
      playEntry(room, entry);
      if (ack) ack({ ok: true, mode: 'playing', entry });
      return;
    }

    if (priority) room.queue.unshift(entry);
    else room.queue.push(entry);

    syncRoomInactivityTimer(room, true);
    broadcastRoomState(room);
    io.to(roomChannel).emit('tv:queueNotice', {
      action: priority ? 'priority' : 'added',
      title: entry.title,
      addedBy: entry.addedBy
    });
    if (ack) ack({ ok: true, mode: priority ? 'priority' : 'queued', entry });
  });

  socket.on('queue:moveTop', ({ id } = {}) => {
    const idx = room.queue.findIndex((item) => item.id === id);
    if (idx > 0) {
      const [item] = room.queue.splice(idx, 1);
      room.queue.unshift(item);
      broadcastRoomState(room);
    }
  });

  socket.on('queue:move', ({ id, direction } = {}) => {
    const idx = room.queue.findIndex((item) => item.id === id);
    if (idx === -1) return;
    const target = direction === 'up' ? idx - 1 : idx + 1;
    if (target < 0 || target >= room.queue.length) return;
    const [item] = room.queue.splice(idx, 1);
    room.queue.splice(target, 0, item);
    broadcastRoomState(room);
  });

  socket.on('queue:remove', ({ id } = {}) => {
    const before = room.queue.length;
    room.queue = room.queue.filter((item) => item.id !== id);
    if (room.queue.length !== before) broadcastRoomState(room);
  });

  socket.on('queue:clear', () => {
    room.queue = [];
    broadcastRoomState(room);
  });

  socket.on('favorite:toggle', (song = {}, ack) => {
    if (!song || !song.videoId) return;
    const store = getPersistedRoom(room.roomId);
    const exists = store.favorites.some((f) => f.videoId === song.videoId);
    if (exists) {
      store.favorites = store.favorites.filter((f) => f.videoId !== song.videoId);
    } else {
      store.favorites.unshift({
        videoId: song.videoId,
        title: song.title || 'Bài hát Karaoke',
        channel: song.channel || 'YouTube',
        durationText: song.durationText || '',
        seconds: Number(song.seconds || 0),
        thumbnail: song.thumbnail || `https://i.ytimg.com/vi/${song.videoId}/hqdefault.jpg`,
        savedAt: Date.now()
      });
      store.favorites = store.favorites.slice(0, 150);
    }
    saveStore();
    broadcastRoomState(room);
    if (ack) ack({ ok: true, isFavorite: !exists });
  });

  socket.on('player:command', (cmd = {}) => {
    syncRoomInactivityTimer(room, true);
    switch (cmd.type) {
      case 'next':
        if (room.nowPlaying && room.player.currentTime >= 15) {
          pushRoomHistory(room, room.nowPlaying);
        }
        advanceQueue(room);
        break;
      case 'skipScore':
        if (room.pendingScore) advanceQueue(room);
        break;
      case 'replay':
        if (room.nowPlaying) {
          room.player.currentTime = 0;
          io.to(roomChannel).emit('tv:command', { type: 'replay' });
          broadcastRoomState(room);
        }
        break;
      case 'swapVersion':
        if (room.nowPlaying) {
          const current = room.nowPlaying;
          io.to(roomChannel).emit('toast', {
            type: 'info',
            message: `🔄 Đang tìm bản karaoke khác cho "${current.title}"...`
          });
          findAlternativeKaraokeVersion(current, false).then((swapped) => {
            if (swapped && room.nowPlaying && room.nowPlaying.id === current.id) {
              io.to(roomChannel).emit('toast', {
                type: 'info',
                message: `🎤 Đã đổi sang: ${swapped.title}`
              });
              playEntry(room, swapped);
            } else {
              io.to(roomChannel).emit('toast', {
                type: 'warning',
                message: 'Không tìm thấy bản karaoke khác phù hợp!'
              });
            }
          });
        }
        break;
      case 'togglePlay':
      case 'play':
      case 'pause':
        io.to(roomChannel).emit('tv:command', { type: cmd.type });
        break;
      case 'seek':
        if (typeof cmd.seconds === 'number' && !Number.isNaN(cmd.seconds)) {
          room.player.currentTime = Math.max(0, cmd.seconds);
          io.to(roomChannel).emit('tv:command', { type: 'seek', seconds: room.player.currentTime });
          broadcastRoomState(room);
        }
        break;
      case 'volume':
        if (typeof cmd.value === 'number') {
          room.player.volume = Math.max(0, Math.min(100, Math.round(cmd.value)));
          if (room.player.volume > 0) room.player.muted = false;
          io.to(roomChannel).emit('tv:command', { type: 'volume', value: room.player.volume });
          broadcastRoomState(room);
        }
        break;
      case 'mute':
        room.player.muted = typeof cmd.muted === 'boolean' ? cmd.muted : !room.player.muted;
        io.to(roomChannel).emit('tv:command', { type: 'mute', muted: room.player.muted });
        broadcastRoomState(room);
        break;
      default:
        break;
    }
  });

  socket.on('tv:updateSettings', (patch = {}) => {
    const store = getPersistedRoom(room.roomId);
    if (typeof patch.showQrOverlay === 'boolean') store.tvSettings.showQrOverlay = patch.showQrOverlay;
    if (typeof patch.showHud === 'boolean') store.tvSettings.showHud = patch.showHud;
    if (typeof patch.autoHideHud === 'boolean') store.tvSettings.autoHideHud = patch.autoHideHud;
    if (typeof patch.scoringEnabled === 'boolean') store.tvSettings.scoringEnabled = patch.scoringEnabled;
    saveStore();
    broadcastRoomState(room);
  });

  socket.on('tv:reaction', (payload = {}) => {
    const allowed = ['👏', '❤️', '🔥', '🎉', '🌟', '🎤'];
    const emoji = allowed.includes(payload.emoji) ? payload.emoji : '👏';
    const sender = String(payload.sender || '').trim().slice(0, 20);
    io.to(roomChannel).emit('tv:reaction', { emoji, sender, id: uid() });
  });

  socket.on('tv:playerState', (ps = {}) => {
    if (role !== 'tv') return;
    const prevStatus = room.player.status;
    if (ps.status) room.player.status = ps.status;
    if (typeof ps.currentTime === 'number' && !Number.isNaN(ps.currentTime)) {
      room.player.currentTime = ps.currentTime;
    }
    if (typeof ps.duration === 'number' && ps.duration > 0) {
      room.player.duration = ps.duration;
    }
    if (typeof ps.volume === 'number') room.player.volume = Math.round(ps.volume);
    if (typeof ps.muted === 'boolean') room.player.muted = ps.muted;
    if (room.player.status !== prevStatus) {
      syncRoomInactivityTimer(room, room.player.status !== 'playing');
    } else if (room.player.status === 'playing') {
      clearInactivityTimer(room);
    }
    socket.to(roomChannel).emit('player:sync', room.player);
  });

  socket.on('tv:songEnded', ({ entryId } = {}) => {
    if (role !== 'tv') return;
    handleSongEnded(room, entryId);
  });

  socket.on('tv:songError', ({ entryId, code } = {}) => {
    if (role !== 'tv') return;
    handleSongEmbedError(room, entryId, code);
  });
});

function onListening() {
  const { primary } = getLanAddresses();
  const shortTv = formatHostPort(primary, activePort, 'http');
  const dashUrl = formatHostPort('localhost', activePort, 'http');
  const localHostUrl = formatHostPort(`${os.hostname().toLowerCase()}.local`, activePort, 'http');

  console.log('');
  console.log('==============================================================');
  console.log('   🎤  KARAOKE MUSIC BOX GIA ĐÌNH ĐÃ SẴN SÀNG!  🎤');
  console.log('==============================================================');
  if (IS_CLOUD) {
    console.log(`   ☁️  Chế độ Cloud đang chạy trên cổng: ${activePort}`);
    console.log(`   🔑 YouTube Data API v3: ${YOUTUBE_API_KEY ? 'Đã bật (tối ưu)' : 'Chưa gắn (dùng yt-search)'}`);
  } else {
    console.log(`   📺 Gõ cực ngắn trên TV TCL / LG:      ${shortTv}`);
    console.log(`      (hoặc link theo tên máy tính):     ${localHostUrl}/tv`);
    console.log(`   📱 Mở trên điện thoại (hoặc quét QR): ${shortTv}/remote`);
    console.log(`   💻 Bảng điều khiển trên máy tính:     ${dashUrl}`);
  }
  console.log('==============================================================');
  console.log('');

  if (AUTO_OPEN_BROWSER && !IS_CLOUD) {
    exec(`start "" "${dashUrl}/dashboard"`);
  }

  // Pre-warm curated family karaoke categories in background
  prewarmCategories();
}

function startServer(portToTry, allowFallback) {
  activePort = portToTry;
  const onErr = (err) => {
    if (allowFallback && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
      console.log(`[Server] Cổng ${portToTry} đang bận hoặc bị chặn, tự chuyển sang cổng ${FALLBACK_PORT}...`);
      startServer(FALLBACK_PORT, false);
      return;
    }
    console.error('[Server] Không thể khởi động máy chủ:', err.message);
    process.exit(1);
  };
  server.once('error', onErr);
  server.listen(portToTry, '0.0.0.0', () => {
    server.removeListener('error', onErr);
    onListening();
  });
}

if (REQUESTED_PORT) {
  startServer(REQUESTED_PORT, false);
} else {
  startServer(80, true);
}
