/* Mobile Song Picker & Remote Controller (Multi-Room + Persistent Local Favorites) */
const urlParams = new URLSearchParams(window.location.search);
const roomId = (urlParams.get('room') || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24) || 'default';
const socket = io({ query: { role: 'remote', room: roomId } });

// Local favorites mirror so family favorites survive ephemeral cloud restarts
let localFavorites = [];
try {
  localFavorites = JSON.parse(localStorage.getItem('karaoke_local_favorites') || '[]');
  if (!Array.isArray(localFavorites)) localFavorites = [];
} catch (_) {
  localFavorites = [];
}

function saveLocalFavorites() {
  try {
    localStorage.setItem('karaoke_local_favorites', JSON.stringify(localFavorites.slice(0, 150)));
  } catch (_) {}
}

function getMergedFavorites() {
  const seen = new Set();
  const merged = [];
  for (const item of [...(appState.favorites || []), ...localFavorites]) {
    if (!item || !item.videoId || seen.has(item.videoId)) continue;
    seen.add(item.videoId);
    merged.push(item);
  }
  return merged;
}

// State
let appState = {
  nowPlaying: null,
  queue: [],
  player: { status: 'idle', currentTime: 0, duration: 0, volume: 90, muted: false },
  tvSettings: { showQrOverlay: true, showHud: true, scoringEnabled: true },
  favorites: [],
  history: [],
  clients: { tvCount: 0, remoteCount: 0 }
};

let activeTab = 'search';
let activeMode = 'karaoke';
let activeLibraryView = 'favorites';
let lastSearchQuery = '';
let lastSearchItems = [];
let isSeeking = false;
let toastTimer = null;
let searchAbortController = null;
let suggestTimer = null;
const clientSearchCache = new Map();
const CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;

// Stored user preferences
let memberName = localStorage.getItem('karaoke_member_name') || 'Cả nhà';
let recentSearches = [];
try {
  recentSearches = JSON.parse(localStorage.getItem('karaoke_recent_searches') || '[]');
} catch (_) {
  recentSearches = [];
}

// DOM Refs
const tvStatusBadge = document.getElementById('tvStatusBadge');
const tvStatusText = document.getElementById('tvStatusText');
const profileBtn = document.getElementById('profileBtn');
const profileNameEl = document.getElementById('profileName');
const nameModal = document.getElementById('nameModal');
const closeNameModal = document.getElementById('closeNameModal');
const presetNames = document.getElementById('presetNames');
const nameForm = document.getElementById('nameForm');
const customNameInput = document.getElementById('customNameInput');

const searchForm = document.getElementById('searchForm');
const searchInput = document.getElementById('searchInput');
const clearSearchBtn = document.getElementById('clearSearchBtn');
const voiceBtn = document.getElementById('voiceBtn');
const voiceHeroBtn = document.getElementById('voiceHeroBtn');
const suggestDropdown = document.getElementById('suggestDropdown');
const voiceModal = document.getElementById('voiceModal');
const voiceStatusTitle = document.getElementById('voiceStatusTitle');
const voiceLiveTranscript = document.getElementById('voiceLiveTranscript');
const voiceCancelBtn = document.getElementById('voiceCancelBtn');
const voiceDoneBtn = document.getElementById('voiceDoneBtn');
const modeChips = document.getElementById('modeChips');
const discoverSection = document.getElementById('discoverSection');
const recentSearchesWrap = document.getElementById('recentSearchesWrap');
const recentSearchesRow = document.getElementById('recentSearchesRow');
const clearRecentBtn = document.getElementById('clearRecentBtn');
const categoryGrid = document.getElementById('categoryGrid');
const searchResultsSection = document.getElementById('searchResultsSection');
const resultsSummary = document.getElementById('resultsSummary');
const backDiscoverBtn = document.getElementById('backDiscoverBtn');
const searchLoading = document.getElementById('searchLoading');
const searchError = document.getElementById('searchError');
const searchResultsList = document.getElementById('searchResultsList');

const queueNowCard = document.getElementById('queueNowCard');
const queueNowThumb = document.getElementById('queueNowThumb');
const queueNowTitle = document.getElementById('queueNowTitle');
const queueNowBy = document.getElementById('queueNowBy');
const queueNowTime = document.getElementById('queueNowTime');
const qTogglePlayBtn = document.getElementById('qTogglePlayBtn');
const qReplayBtn = document.getElementById('qReplayBtn');
const qNextBtn = document.getElementById('qNextBtn');
const qSwapBtn = document.getElementById('qSwapBtn');
const queueCountHeading = document.getElementById('queueCountHeading');
const clearQueueBtn = document.getElementById('clearQueueBtn');
const queueEmpty = document.getElementById('queueEmpty');
const goSearchBtn = document.getElementById('goSearchBtn');
const queueList = document.getElementById('queueList');

const segFavBtn = document.getElementById('segFavBtn');
const segHistBtn = document.getElementById('segHistBtn');
const favCountEl = document.getElementById('favCount');
const histCountEl = document.getElementById('histCount');
const libraryEmpty = document.getElementById('libraryEmpty');
const libraryList = document.getElementById('libraryList');

const remoteNowTitle = document.getElementById('remoteNowTitle');
const remoteNowSinger = document.getElementById('remoteNowSinger');
const seekSlider = document.getElementById('seekSlider');
const seekCurrent = document.getElementById('seekCurrent');
const seekTotal = document.getElementById('seekTotal');
const remReplayBtn = document.getElementById('remReplayBtn');
const remPlayBtn = document.getElementById('remPlayBtn');
const remPlayIcon = document.getElementById('remPlayIcon');
const remNextBtn = document.getElementById('remNextBtn');
const remSwapBtn = document.getElementById('remSwapBtn');
const remMuteBtn = document.getElementById('remMuteBtn');
const remVolDownBtn = document.getElementById('remVolDownBtn');
const remVolUpBtn = document.getElementById('remVolUpBtn');
const volumeSlider = document.getElementById('volumeSlider');
const volumeValueText = document.getElementById('volumeValueText');
const toggleQr = document.getElementById('toggleQr');
const toggleHud = document.getElementById('toggleHud');
const toggleAutoHide = document.getElementById('toggleAutoHide');
const toggleScore = document.getElementById('toggleScore');

const miniBar = document.getElementById('miniBar');
const miniProgressFill = document.getElementById('miniProgressFill');
const miniOpenRemote = document.getElementById('miniOpenRemote');
const miniThumb = document.getElementById('miniThumb');
const miniTitle = document.getElementById('miniTitle');
const miniSub = document.getElementById('miniSub');
const miniPlayBtn = document.getElementById('miniPlayBtn');
const miniNextBtn = document.getElementById('miniNextBtn');

const navQueueBadge = document.getElementById('navQueueBadge');
const remoteToast = document.getElementById('remoteToast');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function formatTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function showToast(msg, duration = 2600) {
  remoteToast.textContent = msg;
  remoteToast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => remoteToast.classList.add('hidden'), duration);
}

function isFavorite(videoId) {
  return getMergedFavorites().some((f) => f.videoId === videoId);
}

function saveMemberName(name) {
  const clean = String(name || '').trim().slice(0, 24) || 'Cả nhà';
  memberName = clean;
  localStorage.setItem('karaoke_member_name', clean);
  profileNameEl.textContent = clean;
}
profileNameEl.textContent = memberName;

function addRecentSearch(q) {
  const clean = q.trim();
  if (!clean || clean.startsWith('http')) return;
  recentSearches = [clean, ...recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
  localStorage.setItem('karaoke_recent_searches', JSON.stringify(recentSearches));
  renderRecentSearches();
}

function renderRecentSearches() {
  if (recentSearches.length === 0) {
    recentSearchesWrap.classList.add('hidden');
    return;
  }
  recentSearchesWrap.classList.remove('hidden');
  recentSearchesRow.innerHTML = recentSearches
    .map((q) => `<button type="button" class="recent-pill" data-q="${escapeHtml(q)}">🕒 ${escapeHtml(q)}</button>`)
    .join('');
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------
function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll('.tab-panel').forEach((el) => {
    el.classList.toggle('active', el.id === `tab-${tab}`);
  });
  document.querySelectorAll('.nav-item').forEach((el) => {
    el.classList.toggle('active', el.dataset.tab === tab);
  });
  window.scrollTo({ top: 0, behavior: 'instant' });
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

goSearchBtn.addEventListener('click', () => {
  switchTab('search');
  searchInput.focus();
});

miniOpenRemote.addEventListener('click', () => switchTab('remote'));

// ---------------------------------------------------------------------------
// Profile Modal
// ---------------------------------------------------------------------------
profileBtn.addEventListener('click', () => {
  customNameInput.value = memberName === 'Cả nhà' ? '' : memberName;
  nameModal.classList.remove('hidden');
});

closeNameModal.addEventListener('click', () => nameModal.classList.add('hidden'));
nameModal.addEventListener('click', (e) => {
  if (e.target === nameModal) nameModal.classList.add('hidden');
});

presetNames.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-name]');
  if (!btn) return;
  saveMemberName(btn.dataset.name);
  nameModal.classList.add('hidden');
  showToast(`👤 Đã đổi tên thành "${btn.dataset.name}"`);
});

nameForm.addEventListener('submit', (e) => {
  e.preventDefault();
  saveMemberName(customNameInput.value);
  nameModal.classList.add('hidden');
  showToast(`👤 Xin chào ${memberName}!`);
});

// ---------------------------------------------------------------------------
// Categories & YouTube Search
// ---------------------------------------------------------------------------
async function loadCategories() {
  try {
    const res = await fetch('/api/categories');
    const data = await res.json();
    categoryGrid.innerHTML = (data.categories || [])
      .map(
        (cat) => `
        <button class="cat-card" type="button" data-query="${escapeHtml(cat.query)}" data-label="${escapeHtml(cat.label)}">
          <span class="cat-icon">${cat.icon}</span>
          <span class="cat-label">${escapeHtml(cat.label)}</span>
        </button>`
      )
      .join('');
  } catch (_) {}
}
loadCategories();
renderRecentSearches();

categoryGrid.addEventListener('click', (e) => {
  const card = e.target.closest('.cat-card');
  if (!card) return;
  const query = card.dataset.query;
  const label = card.dataset.label;
  searchInput.value = label;
  clearSearchBtn.classList.remove('hidden');
  runSearch(query, 'original', label);
});

recentSearchesRow.addEventListener('click', (e) => {
  const pill = e.target.closest('.recent-pill');
  if (!pill) return;
  searchInput.value = pill.dataset.q;
  clearSearchBtn.classList.remove('hidden');
  runSearch(pill.dataset.q, activeMode);
});

clearRecentBtn.addEventListener('click', () => {
  recentSearches = [];
  localStorage.removeItem('karaoke_recent_searches');
  renderRecentSearches();
});

function hideSuggestions() {
  suggestDropdown.classList.add('hidden');
  suggestDropdown.innerHTML = '';
}

searchInput.addEventListener('input', () => {
  const q = searchInput.value.trim();
  clearSearchBtn.classList.toggle('hidden', !q);
  clearTimeout(suggestTimer);

  if (!q || q.length < 2 || q.startsWith('http')) {
    hideSuggestions();
    return;
  }

  suggestTimer = setTimeout(async () => {
    try {
      const res = await fetch(`/api/suggest?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      const list = data.suggestions || [];
      if (list.length === 0 || document.activeElement !== searchInput) {
        hideSuggestions();
        return;
      }
      suggestDropdown.innerHTML = list
        .map(
          (item) =>
            `<button type="button" class="suggest-item" data-s="${escapeHtml(item)}"><span class="s-ic">🔍</span><span>${escapeHtml(item)}</span></button>`
        )
        .join('');
      suggestDropdown.classList.remove('hidden');
    } catch (_) {}
  }, 180);
});

suggestDropdown.addEventListener('click', (e) => {
  const item = e.target.closest('.suggest-item');
  if (!item) return;
  const q = item.dataset.s;
  hideSuggestions();
  searchInput.value = q;
  clearSearchBtn.classList.remove('hidden');
  searchInput.blur();
  addRecentSearch(q);
  runSearch(q, activeMode);
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-sticky')) hideSuggestions();
});

clearSearchBtn.addEventListener('click', () => {
  searchInput.value = '';
  clearSearchBtn.classList.add('hidden');
  hideSuggestions();
  showDiscoverView();
  searchInput.focus();
});

// ---------------------------------------------------------------------------
// Vietnamese Voice Search (Web Speech API)
// ---------------------------------------------------------------------------
const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
let activeRecognition = null;
let capturedVoiceText = '';

function cleanVoiceQuery(raw) {
  return String(raw || '')
    .trim()
    .replace(/^(cho\s+(tôi|mình|em|anh|chị|ba|mẹ)\s+)?(hát|mở|tìm|chọn|bật|phát)\s+(bài\s+hát|bài|nhạc)?\s*/i, '')
    .replace(/[.,!?]+$/g, '')
    .trim();
}

function closeVoiceModal() {
  voiceModal.classList.add('hidden');
  voiceBtn.classList.remove('listening');
  if (activeRecognition) {
    try { activeRecognition.abort(); } catch (_) {}
    activeRecognition = null;
  }
}

function commitVoiceSearch(text) {
  const cleaned = cleanVoiceQuery(text);
  closeVoiceModal();
  if (!cleaned) {
    showToast('Chưa nghe rõ tên bài hát, bạn nói lại nhé!');
    return;
  }
  switchTab('search');
  hideSuggestions();
  searchInput.value = cleaned;
  clearSearchBtn.classList.remove('hidden');
  addRecentSearch(cleaned);
  runSearch(cleaned, activeMode);
}

function startVoiceSearch() {
  if (!SpeechRecognitionAPI) {
    showToast('Trình duyệt này chưa hỗ trợ micro web — bạn hãy dùng nút micro trên bàn phím điện thoại nhé!', 4000);
    searchInput.focus();
    return;
  }
  if (!window.isSecureContext && window.location.hostname !== 'localhost') {
    showToast('Tìm bằng giọng nói cần mở qua link HTTPS online (Render) nhé!', 4000);
    return;
  }

  closeVoiceModal();
  capturedVoiceText = '';
  voiceStatusTitle.textContent = 'Đang lắng nghe...';
  voiceLiveTranscript.textContent = 'Hãy nói tên bài hát hoặc ca sĩ (VD: "Duyên phận")';
  voiceDoneBtn.classList.add('hidden');
  voiceModal.classList.remove('hidden');
  voiceBtn.classList.add('listening');

  const rec = new SpeechRecognitionAPI();
  activeRecognition = rec;
  rec.lang = 'vi-VN';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;

  let finished = false;

  rec.onresult = (event) => {
    let interim = '';
    let finalStr = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const text = event.results[i][0]?.transcript || '';
      if (event.results[i].isFinal) finalStr += text;
      else interim += text;
    }
    const display = (finalStr || interim).trim();
    if (display) {
      capturedVoiceText = display;
      voiceLiveTranscript.textContent = `"${display}"`;
      voiceDoneBtn.classList.remove('hidden');
    }
    if (finalStr.trim() && !finished) {
      finished = true;
      commitVoiceSearch(finalStr);
    }
  };

  rec.onerror = (event) => {
    if (finished) return;
    finished = true;
    const err = event.error;
    closeVoiceModal();
    if (err === 'not-allowed' || err === 'service-not-allowed') {
      showToast('Vui lòng bấm "Cho phép" quyền Micro cho trình duyệt để dùng giọng nói!', 4000);
    } else if (err === 'no-speech') {
      showToast('Chưa nghe thấy giọng nói, bạn bấm micro và thử lại nhé!');
    } else if (err !== 'aborted') {
      showToast('Không nhận diện được giọng nói lúc này, bạn thử lại nhé!');
    }
  };

  rec.onend = () => {
    if (!finished) {
      finished = true;
      if (capturedVoiceText) {
        commitVoiceSearch(capturedVoiceText);
      } else {
        closeVoiceModal();
      }
    }
  };

  try {
    rec.start();
  } catch (_) {
    closeVoiceModal();
    showToast('Không mở được micro, bạn thử lại nhé!');
  }
}

voiceBtn.addEventListener('click', startVoiceSearch);
voiceHeroBtn.addEventListener('click', startVoiceSearch);
voiceCancelBtn.addEventListener('click', closeVoiceModal);
voiceDoneBtn.addEventListener('click', () => {
  if (capturedVoiceText) commitVoiceSearch(capturedVoiceText);
  else closeVoiceModal();
});
voiceModal.addEventListener('click', (e) => {
  if (e.target === voiceModal) closeVoiceModal();
});

backDiscoverBtn.addEventListener('click', showDiscoverView);

function showDiscoverView() {
  searchResultsSection.classList.add('hidden');
  discoverSection.classList.remove('hidden');
}

modeChips.addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  activeMode = chip.dataset.mode;
  modeChips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === chip));
  const currentText = searchInput.value.trim();
  if (currentText && !searchResultsSection.classList.contains('hidden')) {
    runSearch(currentText, activeMode);
  }
});

searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  hideSuggestions();
  const q = searchInput.value.trim();
  if (!q) {
    showDiscoverView();
    return;
  }
  searchInput.blur();
  addRecentSearch(q);
  runSearch(q, activeMode);
});

async function runSearch(query, mode = 'karaoke', displayLabel = null) {
  lastSearchQuery = query;
  hideSuggestions();
  discoverSection.classList.add('hidden');
  searchResultsSection.classList.remove('hidden');
  searchError.classList.add('hidden');

  const cacheKey = `${mode}::${query.toLowerCase()}`;
  const cached = clientSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CLIENT_CACHE_TTL_MS) {
    lastSearchItems = cached.items;
    searchLoading.classList.add('hidden');
    resultsSummary.textContent = displayLabel
      ? `${displayLabel} (${lastSearchItems.length} bài)`
      : `Tìm thấy ${lastSearchItems.length} bài • "${cached.effectiveQuery}"`;
    renderSongCards(searchResultsList, lastSearchItems);
    return;
  }

  if (searchAbortController) {
    try { searchAbortController.abort(); } catch (_) {}
  }
  searchAbortController = new AbortController();

  searchLoading.classList.remove('hidden');
  searchResultsList.innerHTML = '';
  resultsSummary.textContent = displayLabel ? `Đang mở: ${displayLabel}...` : `Đang tìm "${query}"...`;

  try {
    const res = await fetch(
      `/api/search?q=${encodeURIComponent(query)}&mode=${encodeURIComponent(mode)}`,
      { signal: searchAbortController.signal }
    );
    const data = await res.json();
    searchLoading.classList.add('hidden');

    if (!res.ok || data.error) {
      throw new Error(data.error || 'Không tìm được bài hát');
    }

    lastSearchItems = data.items || [];
    if (lastSearchItems.length === 0) {
      searchError.innerHTML = `<div>Không tìm thấy bài phù hợp với "<strong>${escapeHtml(query)}</strong>". Thử từ khóa ngắn hơn nhé!</div>`;
      searchError.classList.remove('hidden');
      resultsSummary.textContent = '0 kết quả';
      return;
    }

    clientSearchCache.set(cacheKey, {
      ts: Date.now(),
      items: lastSearchItems,
      effectiveQuery: data.effectiveQuery
    });

    resultsSummary.textContent = displayLabel
      ? `${displayLabel} (${lastSearchItems.length} bài)`
      : `Tìm thấy ${lastSearchItems.length} bài • "${data.effectiveQuery}"`;
    renderSongCards(searchResultsList, lastSearchItems);
  } catch (err) {
    if (err.name === 'AbortError') return;
    searchLoading.classList.add('hidden');
    searchError.innerHTML = `<div>⚠️ ${escapeHtml(err.message)}</div>`;
    searchError.classList.remove('hidden');
  }
}

function renderSongCards(container, items) {
  container.innerHTML = items
    .map((song, idx) => {
      const fav = isFavorite(song.videoId);
      return `
        <article class="song-card" data-idx="${idx}" data-vid="${escapeHtml(song.videoId)}">
          <div class="song-top">
            <div class="thumb-wrap">
              <img src="${escapeHtml(song.thumbnail)}" alt="" loading="lazy" />
              ${song.durationText ? `<span class="dur-badge">${escapeHtml(song.durationText)}</span>` : ''}
            </div>
            <div class="song-info">
              <div class="song-title">${escapeHtml(song.title)}</div>
              <div class="song-meta">${escapeHtml(song.channel || 'YouTube')}</div>
            </div>
          </div>
          <div class="song-actions">
            <button class="btn-add" type="button" data-action="add">➕ Thêm chờ</button>
            <button class="btn-priority" type="button" data-action="priority">⚡ Ưu tiên</button>
            <button class="btn-icon ${fav ? 'fav-on' : ''}" type="button" data-action="fav" aria-label="Yêu thích">
              ${fav ? '❤️' : '🤍'}
            </button>
          </div>
        </article>`;
    })
    .join('');

  container._items = items;
}

function handleSongListClick(e, container) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const card = btn.closest('.song-card');
  const idx = Number(card?.dataset.idx);
  const song = container._items?.[idx];
  if (!song) return;

  const action = btn.dataset.action;
  if (action === 'add' || action === 'priority') {
    const priority = action === 'priority';
    socket.emit('queue:add', { song, addedBy: memberName, priority }, (ack) => {
      if (ack?.ok) {
        if (navigator.vibrate) navigator.vibrate(25);
        if (ack.mode === 'playing') {
          showToast(`🎤 Đang phát ngay: ${song.title}`);
        } else if (ack.mode === 'priority') {
          showToast(`⚡ Đã đẩy lên hát kế tiếp: ${song.title}`);
        } else {
          showToast(`➕ Đã thêm vào hàng chờ: ${song.title}`);
        }
        if (action === 'add') {
          btn.classList.add('added');
          btn.textContent = '✓ Đã thêm';
          setTimeout(() => {
            btn.classList.remove('added');
            btn.textContent = '➕ Thêm chờ';
          }, 1500);
        }
      }
    });
  } else if (action === 'fav') {
    const currentlyFav = isFavorite(song.videoId);
    if (currentlyFav) {
      localFavorites = localFavorites.filter((f) => f.videoId !== song.videoId);
    } else {
      localFavorites.unshift({
        videoId: song.videoId,
        title: song.title || 'Bài hát Karaoke',
        channel: song.channel || 'YouTube',
        durationText: song.durationText || '',
        seconds: Number(song.seconds || 0),
        thumbnail: song.thumbnail || `https://i.ytimg.com/vi/${song.videoId}/hqdefault.jpg`,
        savedAt: Date.now()
      });
    }
    saveLocalFavorites();
    socket.emit('favorite:toggle', song, (ack) => {
      if (ack?.ok) {
        showToast(ack.isFavorite ? '❤️ Đã lưu vào Yêu thích gia đình' : 'Đã bỏ khỏi Yêu thích');
      }
      renderLibrary();
      syncFavoriteButtons();
    });
  }
}

searchResultsList.addEventListener('click', (e) => handleSongListClick(e, searchResultsList));
libraryList.addEventListener('click', (e) => handleSongListClick(e, libraryList));

// ---------------------------------------------------------------------------
// Queue Rendering & Actions
// ---------------------------------------------------------------------------
function renderQueue() {
  const np = appState.nowPlaying;
  const q = appState.queue || [];

  // Badge on bottom nav
  navQueueBadge.textContent = String(q.length);
  navQueueBadge.classList.toggle('hidden', q.length === 0);
  queueCountHeading.textContent = String(q.length);
  clearQueueBtn.classList.toggle('hidden', q.length === 0);

  if (np) {
    queueNowCard.classList.remove('hidden');
    queueNowThumb.src = np.thumbnail;
    queueNowTitle.textContent = np.title;
    queueNowBy.textContent = `🎤 ${np.addedBy || 'Gia đình'}`;
  } else {
    queueNowCard.classList.add('hidden');
  }

  if (q.length === 0) {
    queueEmpty.classList.remove('hidden');
    queueList.innerHTML = '';
    return;
  }

  queueEmpty.classList.add('hidden');
  queueList.innerHTML = q
    .map(
      (item, idx) => `
      <article class="song-card" data-id="${escapeHtml(item.id)}">
        <div class="song-top">
          <div class="thumb-wrap">
            <img src="${escapeHtml(item.thumbnail)}" alt="" loading="lazy" />
            <span class="queue-pos-badge">#${idx + 1}</span>
            ${item.durationText ? `<span class="dur-badge">${escapeHtml(item.durationText)}</span>` : ''}
          </div>
          <div class="song-info">
            <div class="song-title">${escapeHtml(item.title)}</div>
            <div class="song-meta">🎤 ${escapeHtml(item.addedBy || 'Gia đình')} • ${escapeHtml(item.channel || 'YouTube')}</div>
          </div>
        </div>
        <div class="song-actions">
          ${idx > 0 ? `<button class="btn-priority" type="button" data-qact="top" style="flex:1; min-width:0; flex-shrink:1;">⬆️ Hát kế tiếp</button>` : `<div style="flex:1; min-width:0; font-size:0.82rem; color:var(--gold); font-weight:700; padding-left:4px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">⭐ Sẽ phát kế tiếp</div>`}
          ${idx > 0 ? `<button class="btn-icon" type="button" data-qact="up" aria-label="Lên">▲</button>` : ''}
          ${idx < q.length - 1 ? `<button class="btn-icon" type="button" data-qact="down" aria-label="Xuống">▼</button>` : ''}
          <button class="btn-icon danger" type="button" data-qact="remove" aria-label="Xóa">🗑️</button>
        </div>
      </article>`
    )
    .join('');
}

queueList.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-qact]');
  if (!btn) return;
  const id = btn.closest('.song-card')?.dataset.id;
  if (!id) return;
  const act = btn.dataset.qact;
  if (act === 'top') {
    socket.emit('queue:moveTop', { id });
    showToast('⬆️ Đã đưa lên hát kế tiếp');
  } else if (act === 'up') {
    socket.emit('queue:move', { id, direction: 'up' });
  } else if (act === 'down') {
    socket.emit('queue:move', { id, direction: 'down' });
  } else if (act === 'remove') {
    socket.emit('queue:remove', { id });
    showToast('🗑️ Đã xóa khỏi hàng chờ');
  }
});

clearQueueBtn.addEventListener('click', () => {
  if (confirm('Xóa toàn bộ danh sách bài đang chờ?')) {
    socket.emit('queue:clear');
    showToast('Đã xóa danh sách chờ');
  }
});

// ---------------------------------------------------------------------------
// Favorites & History Library
// ---------------------------------------------------------------------------
segFavBtn.addEventListener('click', () => {
  activeLibraryView = 'favorites';
  segFavBtn.classList.add('active');
  segHistBtn.classList.remove('active');
  renderLibrary();
});

segHistBtn.addEventListener('click', () => {
  activeLibraryView = 'history';
  segHistBtn.classList.add('active');
  segFavBtn.classList.remove('active');
  renderLibrary();
});

function renderLibrary() {
  const favs = getMergedFavorites();
  const hist = appState.history || [];
  favCountEl.textContent = String(favs.length);
  histCountEl.textContent = String(hist.length);

  const items = activeLibraryView === 'favorites' ? favs : hist;
  if (items.length === 0) {
    libraryList.innerHTML = '';
    libraryEmpty.classList.remove('hidden');
    libraryEmpty.innerHTML =
      activeLibraryView === 'favorites'
        ? `<div class="empty-emoji">❤️</div><div><strong>Chưa có bài yêu thích nào</strong></div><p>Bấm nút trái tim 🤍 cạnh bài hát để lưu tủ bài của gia đình!</p>`
        : `<div class="empty-emoji">🕒</div><div><strong>Chưa có lịch sử hát</strong></div><p>Các bài hát gia đình đã hát sẽ tự lưu ở đây để chọn lại nhanh.</p>`;
    return;
  }

  libraryEmpty.classList.add('hidden');
  renderSongCards(libraryList, items);
}

// ---------------------------------------------------------------------------
// Player Controls, Mini Bar & Settings
// ---------------------------------------------------------------------------
function renderPlayerUi() {
  const np = appState.nowPlaying;
  const p = appState.player || {};
  const isPlaying = p.status === 'playing';

  // Mini Bar
  const showMini = Boolean(np);
  miniBar.classList.toggle('hidden', !showMini);
  document.body.classList.toggle('has-mini', showMini);

  if (np) {
    miniThumb.src = np.thumbnail;
    miniTitle.textContent = np.title;
    miniSub.textContent = `🎤 ${np.addedBy || 'Gia đình'} • ${formatTime(p.currentTime)} / ${formatTime(p.duration || np.seconds)}`;
    miniPlayBtn.textContent = isPlaying ? '⏸️' : '▶️';
    const pct = p.duration > 0 ? Math.min(100, (p.currentTime / p.duration) * 100) : 0;
    miniProgressFill.style.width = `${pct}%`;

    // Queue tab now card
    queueNowTime.textContent = `${formatTime(p.currentTime)} / ${formatTime(p.duration || np.seconds)}`;
    qTogglePlayBtn.textContent = isPlaying ? '⏸️ Tạm dừng' : '▶️ Tiếp tục';

    // Remote tab
    remoteNowTitle.textContent = np.title;
    remoteNowSinger.textContent = `🎤 Chọn bởi: ${np.addedBy || 'Gia đình'}`;
    remPlayIcon.textContent = isPlaying ? '⏸️' : '▶️';
    seekSlider.disabled = !(p.duration > 0);
    if (!isSeeking) {
      seekSlider.max = Math.max(1, Math.floor(p.duration || np.seconds || 100));
      seekSlider.value = Math.floor(p.currentTime || 0);
    }
    seekCurrent.textContent = formatTime(p.currentTime);
    seekTotal.textContent = formatTime(p.duration || np.seconds);
  } else {
    remoteNowTitle.textContent = appState.pendingScore
      ? `🎉 Chấm điểm: ${appState.pendingScore.score} điểm!`
      : 'Chưa có bài nào đang phát';
    remoteNowSinger.textContent = appState.pendingScore
      ? appState.pendingScore.message
      : 'Chọn bài hát ở tab Chọn bài để bắt đầu';
    remPlayIcon.textContent = '▶️';
    seekSlider.disabled = true;
    seekSlider.value = 0;
    seekCurrent.textContent = '0:00';
    seekTotal.textContent = '0:00';
  }

  // Volume
  const vol = typeof p.volume === 'number' ? p.volume : 90;
  volumeSlider.value = vol;
  volumeValueText.textContent = p.muted ? 'Đã tắt tiếng' : `${vol}%`;
  remMuteBtn.textContent = p.muted || vol === 0 ? '🔇' : '🔊';

  // TV Settings toggles
  toggleQr.checked = appState.tvSettings?.showQrOverlay !== false;
  toggleHud.checked = appState.tvSettings?.showHud !== false;
  toggleAutoHide.checked = appState.tvSettings?.autoHideHud !== false;
  toggleScore.checked = appState.tvSettings?.scoringEnabled !== false;
}

function sendPlayerCmd(cmd) {
  if (navigator.vibrate) navigator.vibrate(15);
  socket.emit('player:command', cmd);
}

miniPlayBtn.addEventListener('click', () => sendPlayerCmd({ type: 'togglePlay' }));
miniNextBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'next' });
  showToast('⏭️ Đã chuyển sang bài tiếp theo');
});

qTogglePlayBtn.addEventListener('click', () => sendPlayerCmd({ type: 'togglePlay' }));
qReplayBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'replay' });
  showToast('🔁 Hát lại từ đầu');
});
qNextBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'next' });
  showToast('⏭️ Đã chuyển bài');
});
qSwapBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'swapVersion' });
  showToast('🔄 Đang tìm bản karaoke khác...');
});

remPlayBtn.addEventListener('click', () => sendPlayerCmd({ type: 'togglePlay' }));
remReplayBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'replay' });
  showToast('🔁 Hát lại từ đầu');
});
remNextBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'next' });
  showToast('⏭️ Qua bài tiếp theo');
});
remSwapBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'swapVersion' });
  showToast('🔄 Đang tìm bản karaoke khác...');
});

seekSlider.addEventListener('input', () => {
  isSeeking = true;
  seekCurrent.textContent = formatTime(seekSlider.value);
});
seekSlider.addEventListener('change', () => {
  isSeeking = false;
  sendPlayerCmd({ type: 'seek', seconds: Number(seekSlider.value) });
});

remMuteBtn.addEventListener('click', () => sendPlayerCmd({ type: 'mute' }));
remVolDownBtn.addEventListener('click', () => {
  const next = Math.max(0, (appState.player?.volume ?? 90) - 10);
  sendPlayerCmd({ type: 'volume', value: next });
});
remVolUpBtn.addEventListener('click', () => {
  const next = Math.min(100, (appState.player?.volume ?? 90) + 10);
  sendPlayerCmd({ type: 'volume', value: next });
});
volumeSlider.addEventListener('input', () => {
  volumeValueText.textContent = `${volumeSlider.value}%`;
});
volumeSlider.addEventListener('change', () => {
  sendPlayerCmd({ type: 'volume', value: Number(volumeSlider.value) });
});

// Cheer Reactions
document.querySelectorAll('.react-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const emoji = btn.dataset.emoji;
    if (navigator.vibrate) navigator.vibrate(20);
    socket.emit('tv:reaction', { emoji, sender: memberName });
    showToast(`Đã gửi ${emoji} lên màn hình TV!`, 1400);
  });
});

// TV Settings
toggleQr.addEventListener('change', () => {
  socket.emit('tv:updateSettings', { showQrOverlay: toggleQr.checked });
});
toggleHud.addEventListener('change', () => {
  socket.emit('tv:updateSettings', { showHud: toggleHud.checked });
});
toggleAutoHide.addEventListener('change', () => {
  socket.emit('tv:updateSettings', { autoHideHud: toggleAutoHide.checked });
});
toggleScore.addEventListener('change', () => {
  socket.emit('tv:updateSettings', { scoringEnabled: toggleScore.checked });
});

// ---------------------------------------------------------------------------
// Socket Listeners
// ---------------------------------------------------------------------------
function syncFavoriteButtons() {
  document.querySelectorAll('.song-card[data-vid]').forEach((card) => {
    const vid = card.dataset.vid;
    const favBtn = card.querySelector('button[data-action="fav"]');
    if (!favBtn) return;
    const fav = isFavorite(vid);
    favBtn.classList.toggle('fav-on', fav);
    favBtn.textContent = fav ? '❤️' : '🤍';
  });
}

function renderAll() {
  const tvCount = appState.clients?.tvCount || 0;
  tvStatusBadge.classList.toggle('online', tvCount > 0);
  const roomTag = roomId !== 'default' ? ` (${roomId.toUpperCase()})` : '';
  tvStatusText.textContent = tvCount > 0 ? `TV đã sẵn sàng${roomTag}` : `Chưa mở màn hình TV${roomTag}`;

  renderQueue();
  renderLibrary();
  renderPlayerUi();
  syncFavoriteButtons();
}

socket.on('connect', () => {
  tvStatusText.textContent = 'Đã kết nối máy chủ';
});

socket.on('disconnect', () => {
  tvStatusBadge.classList.remove('online');
  tvStatusText.textContent = 'Mất kết nối — đang nối lại...';
});

socket.on('state:update', (st) => {
  appState = st;
  renderAll();
});

socket.on('player:sync', (player) => {
  appState.player = player;
  renderPlayerUi();
});

socket.on('toast', ({ message }) => {
  if (message) showToast(message, 3600);
});
