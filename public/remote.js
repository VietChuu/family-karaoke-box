/* Mobile Song Picker & Remote Controller — Nocturne Lounge Design System */
const urlParams = new URLSearchParams(window.location.search);
const roomId =
  (urlParams.get('room') || 'default')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24) || 'default';
const socket = io({ query: { role: 'remote', room: roomId } });

// Material Symbols mapping for the 8 server categories (replaces emojis cleanly)
const CATEGORY_ICONS = {
  hot: 'local_fire_department',
  bolero: 'music_note',
  nhacvang: 'radio',
  songca: 'diversity_3',
  remix: 'graphic_eq',
  quehuong: 'park',
  nhacdo: 'star',
  thieunhi: 'child_care'
};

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
  tvSettings: { showQrOverlay: true, showHud: true, autoHideHud: true, scoringEnabled: true },
  favorites: [],
  history: [],
  clients: { tvCount: 0, remoteCount: 0 }
};

let activeTab = 'search';
let activeMode = 'karaoke';
let activeLibraryView = 'favorites';
let inCustomSearch = false;
let lastSearchItems = [];
let discoveryItems = [];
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
const searchHeaderChrome = document.getElementById('searchHeaderChrome');

const searchForm = document.getElementById('searchForm');
const searchInput = document.getElementById('searchInput');
const clearSearchBtn = document.getElementById('clearSearchBtn');
const voiceBtn = document.getElementById('voiceBtn');
const suggestDropdown = document.getElementById('suggestDropdown');
const modeChips = document.getElementById('modeChips');

const resultsHeading = document.getElementById('resultsHeading');
const resultsSubtitle = document.getElementById('resultsSubtitle');
const backDiscoverBtn = document.getElementById('backDiscoverBtn');
const searchLoading = document.getElementById('searchLoading');
const searchError = document.getElementById('searchError');
const searchResultsList = document.getElementById('searchResultsList');
const discoverSection = document.getElementById('discoverSection');
const recentSearchesWrap = document.getElementById('recentSearchesWrap');
const recentSearchesRow = document.getElementById('recentSearchesRow');
const clearRecentBtn = document.getElementById('clearRecentBtn');
const categoryGrid = document.getElementById('categoryGrid');

const queueCountHeading = document.getElementById('queueCountHeading');
const queueSubtitle = document.getElementById('queueSubtitle');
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

const remoteNowThumb = document.getElementById('remoteNowThumb');
const remoteThumbPlaceholder = document.getElementById('remoteThumbPlaceholder');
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
const remMuteIcon = document.getElementById('remMuteIcon');
const remVolDownBtn = document.getElementById('remVolDownBtn');
const remVolUpBtn = document.getElementById('remVolUpBtn');
const volumeSlider = document.getElementById('volumeSlider');
const volumeValueText = document.getElementById('volumeValueText');

const toggleQr = document.getElementById('toggleQr');
const toggleHud = document.getElementById('toggleHud');
const toggleAutoHide = document.getElementById('toggleAutoHide');
const toggleScore = document.getElementById('toggleScore');

const miniBarWrap = document.getElementById('miniBarWrap');
const miniProgressFill = document.getElementById('miniProgressFill');
const miniOpenRemote = document.getElementById('miniOpenRemote');
const miniThumb = document.getElementById('miniThumb');
const miniTitle = document.getElementById('miniTitle');
const miniSub = document.getElementById('miniSub');
const miniPlayBtn = document.getElementById('miniPlayBtn');
const miniPlayIcon = document.getElementById('miniPlayIcon');
const miniNextBtn = document.getElementById('miniNextBtn');

const controlsSheet = document.getElementById('controlsSheet');
const closeControlsSheet = document.getElementById('closeControlsSheet');
const sheetReplayBtn = document.getElementById('sheetReplayBtn');
const sheetSwapBtn = document.getElementById('sheetSwapBtn');
const sheetFullRemoteBtn = document.getElementById('sheetFullRemoteBtn');
const sheetSkipBtn = document.getElementById('sheetSkipBtn');

const voiceModal = document.getElementById('voiceModal');
const voiceStatusTitle = document.getElementById('voiceStatusTitle');
const voiceLiveTranscript = document.getElementById('voiceLiveTranscript');
const voiceCancelBtn = document.getElementById('voiceCancelBtn');
const voiceDoneBtn = document.getElementById('voiceDoneBtn');

const nameModal = document.getElementById('nameModal');
const closeNameModal = document.getElementById('closeNameModal');
const presetNames = document.getElementById('presetNames');
const nameForm = document.getElementById('nameForm');
const customNameInput = document.getElementById('customNameInput');

const navQueueBadge = document.getElementById('navQueueBadge');
const remoteToast = document.getElementById('remoteToast');
const remoteToastText = document.getElementById('remoteToastText');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function formatTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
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

function showToast(msg, duration = 2200) {
  remoteToastText.textContent = msg;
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

function setSwitchVisual(btn, checked) {
  const val = Boolean(checked);
  btn.setAttribute('aria-checked', String(val));
  btn.classList.toggle('on', val);
}

function addRecentSearch(q) {
  const clean = q.trim();
  if (!clean || clean.startsWith('http')) return;
  recentSearches = [clean, ...recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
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
    .map(
      (q) =>
        `<button type="button" class="recent-pill" data-q="${escapeHtml(q)}"><span class="material-symbols-outlined">history</span><span>${escapeHtml(q)}</span></button>`
    )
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
    const isActive = el.dataset.tab === tab;
    el.classList.toggle('active', isActive);
    if (isActive) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
    const ic = el.querySelector('.nav-ic');
    if (ic) ic.classList.toggle('filled', isActive);
  });

  // Search bar & filter chips belong to Chọn bài tab (clean shell parity like Stitch)
  searchHeaderChrome.classList.toggle('hidden', tab !== 'search');
  renderPlayerUi();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

goSearchBtn.addEventListener('click', () => {
  switchTab('search');
  searchInput.focus();
});

// Mini-player tap opens Quick Controls Sheet (progressive disclosure from Stitch!)
miniOpenRemote.addEventListener('click', () => {
  controlsSheet.classList.remove('hidden');
});
closeControlsSheet.addEventListener('click', () => controlsSheet.classList.add('hidden'));
controlsSheet.addEventListener('click', (e) => {
  if (e.target === controlsSheet) controlsSheet.classList.add('hidden');
});
sheetReplayBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'replay' });
  controlsSheet.classList.add('hidden');
  showToast('Đang phát lại từ đầu');
});
sheetSwapBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'swapVersion' });
  controlsSheet.classList.add('hidden');
  showToast('Đang tìm bản beat khác...');
});
sheetFullRemoteBtn.addEventListener('click', () => {
  controlsSheet.classList.add('hidden');
  switchTab('remote');
});
sheetSkipBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'next' });
  controlsSheet.classList.add('hidden');
  showToast('Đã chuyển sang bài tiếp theo');
});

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
  showToast(`Đã đổi tên thành ${btn.dataset.name}`);
});

nameForm.addEventListener('submit', (e) => {
  e.preventDefault();
  saveMemberName(customNameInput.value);
  nameModal.classList.add('hidden');
  showToast(`Xin chào ${memberName}`);
});

// ---------------------------------------------------------------------------
// Categories, Initial Hot Picks & Fast YouTube Search
// ---------------------------------------------------------------------------
async function loadCategoriesAndInitialPicks() {
  try {
    const res = await fetch('/api/categories');
    const data = await res.json();
    const cats = data.categories || [];
    categoryGrid.innerHTML = cats
      .map((cat) => {
        const iconName = CATEGORY_ICONS[cat.id] || 'music_note';
        return `
          <button class="genre-card" type="button" data-query="${escapeHtml(cat.query)}" data-label="${escapeHtml(cat.label)}">
            <span class="material-symbols-outlined" aria-hidden="true">${iconName}</span>
            <span class="genre-label">${escapeHtml(cat.label)}</span>
          </button>`;
      })
      .join('');

    // Auto-populate "Gợi ý hát nhiều hôm nay" (first 6 pre-warmed hot tracks, just like Stitch!)
    if (cats[0] && !inCustomSearch) {
      searchLoading.classList.remove('hidden');
      try {
        const sRes = await fetch(`/api/search?q=${encodeURIComponent(cats[0].query)}&mode=original`);
        const sData = await sRes.json();
        searchLoading.classList.add('hidden');
        if (!inCustomSearch && Array.isArray(sData.items) && sData.items.length > 0) {
          discoveryItems = sData.items.slice(0, 6);
          lastSearchItems = discoveryItems;
          renderSongRows(searchResultsList, discoveryItems);
        }
      } catch (_) {
        searchLoading.classList.add('hidden');
      }
    }
  } catch (_) {}
}
loadCategoriesAndInitialPicks();
renderRecentSearches();

function showDiscoverView() {
  inCustomSearch = false;
  resultsHeading.textContent = 'Gợi ý hát nhiều hôm nay';
  resultsSubtitle.textContent = 'Chạm + để thêm vào hàng chờ, chạm tia sét để ưu tiên';
  backDiscoverBtn.classList.add('hidden');
  discoverSection.classList.remove('hidden');
  searchError.classList.add('hidden');
  searchLoading.classList.add('hidden');
  if (discoveryItems.length > 0) {
    lastSearchItems = discoveryItems;
    renderSongRows(searchResultsList, discoveryItems);
  }
}

categoryGrid.addEventListener('click', (e) => {
  const card = e.target.closest('.genre-card');
  if (!card) return;
  const query = card.dataset.query;
  const label = card.dataset.label;
  searchInput.value = label;
  clearSearchBtn.classList.remove('hidden');
  runSearch(query, 'original', label);
  window.scrollTo({ top: 0, behavior: 'smooth' });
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
            `<button type="button" class="suggest-item" data-s="${escapeHtml(item)}"><span class="material-symbols-outlined">search</span><span>${escapeHtml(item)}</span></button>`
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
  if (!e.target.closest('.search-chrome')) hideSuggestions();
});

clearSearchBtn.addEventListener('click', () => {
  searchInput.value = '';
  clearSearchBtn.classList.add('hidden');
  hideSuggestions();
  showDiscoverView();
  searchInput.focus();
});

backDiscoverBtn.addEventListener('click', () => {
  searchInput.value = '';
  clearSearchBtn.classList.add('hidden');
  showDiscoverView();
});

modeChips.addEventListener('click', (e) => {
  const chip = e.target.closest('.filter-chip');
  if (!chip) return;
  activeMode = chip.dataset.mode;
  modeChips.querySelectorAll('.filter-chip').forEach((c) => {
    const active = c === chip;
    c.classList.toggle('active', active);
    c.setAttribute('aria-pressed', String(active));
  });
  const currentText = searchInput.value.trim();
  if (currentText && inCustomSearch) {
    runSearch(currentText, activeMode);
  } else {
    showToast(`Đã chọn bộ lọc ${chip.textContent.trim()}`);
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
  inCustomSearch = true;
  hideSuggestions();
  discoverSection.classList.add('hidden');
  backDiscoverBtn.classList.remove('hidden');
  searchError.classList.add('hidden');

  const cacheKey = `${mode}::${query.toLowerCase()}`;
  const cached = clientSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CLIENT_CACHE_TTL_MS) {
    lastSearchItems = cached.items;
    searchLoading.classList.add('hidden');
    resultsHeading.textContent = displayLabel || `Kết quả cho "${query}"`;
    resultsSubtitle.textContent = `Tìm thấy ${lastSearchItems.length} bản karaoke phù hợp`;
    renderSongRows(searchResultsList, lastSearchItems);
    return;
  }

  if (searchAbortController) {
    try { searchAbortController.abort(); } catch (_) {}
  }
  searchAbortController = new AbortController();

  searchLoading.classList.remove('hidden');
  searchResultsList.innerHTML = '';
  resultsHeading.textContent = displayLabel || `Đang tìm "${query}"...`;
  resultsSubtitle.textContent = 'Đang tìm các bản karaoke trên YouTube';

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
      searchError.innerHTML = `
        <div class="empty-icon-circle"><span class="material-symbols-outlined">search_off</span></div>
        <div class="empty-title">Không tìm thấy bài phù hợp</div>
        <p class="empty-desc">Thử gõ từ khóa ngắn hơn cho "${escapeHtml(query)}" nhé!</p>`;
      searchError.classList.remove('hidden');
      resultsHeading.textContent = displayLabel || `Kết quả cho "${query}"`;
      resultsSubtitle.textContent = '0 kết quả';
      return;
    }

    clientSearchCache.set(cacheKey, {
      ts: Date.now(),
      items: lastSearchItems,
      effectiveQuery: data.effectiveQuery
    });

    resultsHeading.textContent = displayLabel || `Kết quả cho "${query}"`;
    resultsSubtitle.textContent = `Tìm thấy ${lastSearchItems.length} bản karaoke • chạm + để thêm`;
    renderSongRows(searchResultsList, lastSearchItems);
  } catch (err) {
    if (err.name === 'AbortError') return;
    searchLoading.classList.add('hidden');
    searchError.innerHTML = `
      <div class="empty-icon-circle"><span class="material-symbols-outlined">error_outline</span></div>
      <div class="empty-title">Lỗi tìm kiếm</div>
      <p class="empty-desc">${escapeHtml(err.message)}</p>`;
    searchError.classList.remove('hidden');
  }
}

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
    showToast('Chưa nghe rõ tên bài hát, thử lại nhé');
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
    showToast('Dùng nút micro trên bàn phím điện thoại nhé', 3200);
    searchInput.focus();
    return;
  }
  if (!window.isSecureContext && window.location.hostname !== 'localhost') {
    showToast('Tìm giọng nói cần mở qua link HTTPS online', 3200);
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
      showToast('Hãy cho phép quyền Micro trong trình duyệt', 3500);
    } else if (err === 'no-speech') {
      showToast('Chưa nghe thấy giọng nói, thử lại nhé');
    } else if (err !== 'aborted') {
      showToast('Không nhận diện được giọng nói lúc này');
    }
  };

  rec.onend = () => {
    if (!finished) {
      finished = true;
      if (capturedVoiceText) commitVoiceSearch(capturedVoiceText);
      else closeVoiceModal();
    }
  };

  try {
    rec.start();
  } catch (_) {
    closeVoiceModal();
    showToast('Không mở được micro, thử lại nhé');
  }
}

voiceBtn.addEventListener('click', startVoiceSearch);
voiceCancelBtn.addEventListener('click', closeVoiceModal);
voiceDoneBtn.addEventListener('click', () => {
  if (capturedVoiceText) commitVoiceSearch(capturedVoiceText);
  else closeVoiceModal();
});
voiceModal.addEventListener('click', (e) => {
  if (e.target === voiceModal) closeVoiceModal();
});

// ---------------------------------------------------------------------------
// Scannable Single-Row Song Rendering (Stitch list-trailing-action)
// ---------------------------------------------------------------------------
function renderSongRows(container, items) {
  container.innerHTML = items
    .map((song, idx) => {
      const fav = isFavorite(song.videoId);
      return `
        <li class="song-row" data-idx="${idx}" data-vid="${escapeHtml(song.videoId)}">
          <div class="row-thumb">
            <img src="${escapeHtml(song.thumbnail)}" alt="" loading="lazy" />
            <button
              type="button"
              class="thumb-fav-btn ${fav ? 'fav-on' : ''}"
              data-action="fav"
              aria-label="Lưu vào yêu thích"
            >
              <span class="material-symbols-outlined ${fav ? 'filled' : ''}">favorite</span>
            </button>
            ${song.durationText ? `<span class="dur-pill tabular-nums">${escapeHtml(song.durationText)}</span>` : ''}
          </div>
          <div class="row-info">
            <span class="row-title">${escapeHtml(song.title)}</span>
            <span class="row-meta">${escapeHtml(song.channel || 'YouTube')}</span>
          </div>
          <div class="row-actions">
            <button
              type="button"
              class="icon-action-btn bolt"
              data-action="priority"
              aria-label="Ưu tiên phát kế tiếp"
              title="Ưu tiên phát kế tiếp"
            >
              <span class="material-symbols-outlined">bolt</span>
            </button>
            <button
              type="button"
              class="icon-action-btn add-btn"
              data-action="add"
              aria-label="Thêm vào hàng chờ"
              title="Thêm vào hàng chờ"
            >
              <span class="material-symbols-outlined">add</span>
            </button>
          </div>
        </li>`;
    })
    .join('');

  container._items = items;
}

function handleSongListClick(e, container) {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const row = btn.closest('.song-row');
  const idx = Number(row?.dataset.idx);
  const song = container._items?.[idx];
  if (!song) return;

  const action = btn.dataset.action;
  if (action === 'add' || action === 'priority') {
    const priority = action === 'priority';
    socket.emit('queue:add', { song, addedBy: memberName, priority }, (ack) => {
      if (ack?.ok) {
        if (navigator.vibrate) navigator.vibrate(20);
        if (ack.mode === 'playing') {
          showToast('Đang phát ngay trên TV');
        } else if (ack.mode === 'priority') {
          showToast('Đã ưu tiên phát kế tiếp');
        } else {
          const total = (appState.queue?.length || 0) + 1;
          showToast(`Đã thêm vào hàng chờ (#${total})`);
        }
        if (action === 'add') {
          const ic = btn.querySelector('.material-symbols-outlined');
          btn.classList.add('added');
          if (ic) ic.textContent = 'check';
          setTimeout(() => {
            btn.classList.remove('added');
            if (ic) ic.textContent = 'add';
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
        showToast(ack.isFavorite ? 'Đã lưu vào Yêu thích' : 'Đã bỏ khỏi Yêu thích');
      }
      renderLibrary();
      syncFavoriteButtons();
    });
  }
}

searchResultsList.addEventListener('click', (e) => handleSongListClick(e, searchResultsList));
libraryList.addEventListener('click', (e) => handleSongListClick(e, libraryList));

// ---------------------------------------------------------------------------
// Queue Tab Rendering (Stitch RemoteQueue.html)
// ---------------------------------------------------------------------------
function renderQueue() {
  const q = appState.queue || [];

  navQueueBadge.textContent = String(q.length);
  navQueueBadge.classList.toggle('hidden', q.length === 0);
  queueCountHeading.textContent = String(q.length);
  clearQueueBtn.classList.toggle('hidden', q.length === 0);

  if (q.length === 0) {
    queueSubtitle.textContent = 'Chưa có bài hát nào trong hàng chờ';
    queueEmpty.classList.remove('hidden');
    queueList.classList.add('hidden');
    queueList.innerHTML = '';
    return;
  }

  const totalSecs = q.reduce((acc, item) => acc + (Number(item.seconds) || 240), 0);
  const approxMins = Math.max(1, Math.round(totalSecs / 60));
  queueSubtitle.textContent = `~${approxMins} phút • Tự động phát trên TV`;

  queueEmpty.classList.add('hidden');
  queueList.classList.remove('hidden');
  queueList.innerHTML = q
    .map((item, idx) => {
      const isNext = idx === 0;
      const metaParts = [item.addedBy || 'Cả nhà', item.channel || 'YouTube'];
      if (item.durationText) metaParts.push(item.durationText);
      return `
        <li class="song-row ${isNext ? 'queue-next' : ''}" data-id="${escapeHtml(item.id)}">
          <span class="queue-order mono-text tabular-nums">#${idx + 1}</span>
          <div class="row-thumb sm">
            <img src="${escapeHtml(item.thumbnail)}" alt="" loading="lazy" />
          </div>
          <div class="row-info">
            <span class="row-title">${escapeHtml(item.title)}</span>
            <div class="row-meta-line">
              ${isNext ? `<span class="next-tag">Sẽ phát kế tiếp •</span>` : ''}
              <span class="row-meta">${escapeHtml(metaParts.join(' • '))}</span>
            </div>
          </div>
          <div class="row-actions">
            ${
              !isNext
                ? `<button type="button" class="icon-action-btn top-btn" data-qact="top" aria-label="Đưa lên hát kế tiếp" title="Đưa lên phát kế tiếp"><span class="material-symbols-outlined">vertical_align_top</span></button>`
                : ''
            }
            <button type="button" class="icon-action-btn del-btn" data-qact="remove" aria-label="Xóa khỏi hàng chờ" title="Xóa">
              <span class="material-symbols-outlined">delete_outline</span>
            </button>
          </div>
        </li>`;
    })
    .join('');
}

queueList.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-qact]');
  if (!btn) return;
  const id = btn.closest('.song-row')?.dataset.id;
  if (!id) return;
  const act = btn.dataset.qact;
  if (act === 'top') {
    socket.emit('queue:moveTop', { id });
    showToast('Đã đưa lên phát kế tiếp');
  } else if (act === 'remove') {
    socket.emit('queue:remove', { id });
    showToast('Đã xóa khỏi hàng chờ');
  }
});

clearQueueBtn.addEventListener('click', () => {
  if (confirm('Xóa toàn bộ danh sách bài đang chờ?')) {
    socket.emit('queue:clear');
    showToast('Đã xóa toàn bộ hàng chờ');
  }
});

// ---------------------------------------------------------------------------
// Favorites & History Tab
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
        ? `<div class="empty-icon-circle"><span class="material-symbols-outlined">favorite</span></div>
           <div class="empty-title">Chưa có bài yêu thích</div>
           <p class="empty-desc">Chạm biểu tượng trái tim trên ảnh bài hát để lưu tủ bài của gia đình</p>`
        : `<div class="empty-icon-circle"><span class="material-symbols-outlined">history</span></div>
           <div class="empty-title">Chưa có lịch sử hát</div>
           <p class="empty-desc">Các bài hát gia đình vừa hát sẽ tự lưu ở đây để chọn lại nhanh</p>`;
    return;
  }

  libraryEmpty.classList.add('hidden');
  renderSongRows(libraryList, items);
}

// ---------------------------------------------------------------------------
// Player Controls, Mini-Player & M3 Switches
// ---------------------------------------------------------------------------
function renderPlayerUi() {
  const np = appState.nowPlaying;
  const p = appState.player || {};
  const isPlaying = p.status === 'playing';

  // Hide docked mini-player on Điều khiển tab (full controls already visible, matching Stitch!)
  const showMini = Boolean(np) && activeTab !== 'remote';
  miniBarWrap.classList.toggle('hidden', !showMini);
  document.body.classList.toggle('has-mini', showMini);

  if (np) {
    miniThumb.src = np.thumbnail;
    miniTitle.textContent = np.title;
    miniSub.textContent = `${np.addedBy || 'Cả nhà'} • ${formatTime(p.currentTime)} / ${formatTime(p.duration || np.seconds)}`;
    miniPlayIcon.textContent = isPlaying ? 'pause' : 'play_arrow';
    const pct = p.duration > 0 ? Math.min(100, (p.currentTime / p.duration) * 100) : 0;
    miniProgressFill.style.width = `${pct}%`;

    // Remote Controls Tab
    remoteNowThumb.src = np.thumbnail;
    remoteNowThumb.classList.remove('hidden');
    remoteThumbPlaceholder.classList.add('hidden');
    remoteNowTitle.textContent = np.title;
    remoteNowSinger.textContent = `Chọn bởi: ${np.addedBy || 'Cả nhà'}`;
    remPlayIcon.textContent = isPlaying ? 'pause' : 'play_arrow';
    seekSlider.disabled = !(p.duration > 0);
    if (!isSeeking) {
      seekSlider.max = Math.max(1, Math.floor(p.duration || np.seconds || 100));
      seekSlider.value = Math.floor(p.currentTime || 0);
    }
    seekCurrent.textContent = formatTime(p.currentTime);
    seekTotal.textContent = formatTime(p.duration || np.seconds);
  } else {
    remoteNowThumb.classList.add('hidden');
    remoteThumbPlaceholder.classList.remove('hidden');
    remoteNowTitle.textContent = appState.pendingScore
      ? `Chấm điểm: ${appState.pendingScore.score} điểm!`
      : 'Chưa có bài nào đang phát';
    remoteNowSinger.textContent = appState.pendingScore
      ? appState.pendingScore.message
      : 'Chọn bài ở mục Chọn bài để bắt đầu';
    remPlayIcon.textContent = 'play_arrow';
    seekSlider.disabled = true;
    seekSlider.value = 0;
    seekCurrent.textContent = '00:00';
    seekTotal.textContent = '00:00';
  }

  // Volume
  const vol = typeof p.volume === 'number' ? p.volume : 90;
  volumeSlider.value = String(vol);
  volumeValueText.textContent = p.muted ? 'Tắt tiếng' : `${vol}%`;
  remMuteIcon.textContent = p.muted || vol === 0 ? 'volume_off' : 'volume_up';

  // M3 Switches
  setSwitchVisual(toggleQr, appState.tvSettings?.showQrOverlay !== false);
  setSwitchVisual(toggleHud, appState.tvSettings?.showHud !== false);
  setSwitchVisual(toggleAutoHide, appState.tvSettings?.autoHideHud !== false);
  setSwitchVisual(toggleScore, appState.tvSettings?.scoringEnabled !== false);
}

function sendPlayerCmd(cmd) {
  if (navigator.vibrate) navigator.vibrate(15);
  socket.emit('player:command', cmd);
}

miniPlayBtn.addEventListener('click', () => sendPlayerCmd({ type: 'togglePlay' }));
miniNextBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'next' });
  showToast('Đã chuyển sang bài tiếp theo');
});

remPlayBtn.addEventListener('click', () => sendPlayerCmd({ type: 'togglePlay' }));
remReplayBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'replay' });
  showToast('Đang phát lại từ đầu');
});
remNextBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'next' });
  showToast('Đã chuyển sang bài tiếp theo');
});
remSwapBtn.addEventListener('click', () => {
  sendPlayerCmd({ type: 'swapVersion' });
  showToast('Đang tìm bản beat khác...');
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
document.querySelectorAll('.cheer-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const emoji = btn.dataset.emoji;
    const label = btn.dataset.label || 'Cổ vũ';
    if (navigator.vibrate) navigator.vibrate(20);
    socket.emit('tv:reaction', { emoji, sender: memberName });
    showToast(`Đã bắn hiệu ứng ${label} lên TV`, 1600);
  });
});

// M3 Pill Switch Handlers
function bindSwitch(btn, settingKey) {
  btn.addEventListener('click', () => {
    const next = btn.getAttribute('aria-checked') !== 'true';
    setSwitchVisual(btn, next);
    socket.emit('tv:updateSettings', { [settingKey]: next });
  });
}
bindSwitch(toggleQr, 'showQrOverlay');
bindSwitch(toggleHud, 'showHud');
bindSwitch(toggleAutoHide, 'autoHideHud');
bindSwitch(toggleScore, 'scoringEnabled');

// ---------------------------------------------------------------------------
// Socket Listeners
// ---------------------------------------------------------------------------
function syncFavoriteButtons() {
  document.querySelectorAll('.song-row[data-vid]').forEach((row) => {
    const vid = row.dataset.vid;
    const favBtn = row.querySelector('button[data-action="fav"]');
    if (!favBtn) return;
    const fav = isFavorite(vid);
    favBtn.classList.toggle('fav-on', fav);
    const ic = favBtn.querySelector('.material-symbols-outlined');
    if (ic) ic.classList.toggle('filled', fav);
  });
}

function renderAll() {
  const tvCount = appState.clients?.tvCount || 0;
  tvStatusBadge.classList.toggle('online', tvCount > 0);
  const roomPrefix = roomId !== 'default' ? `Phòng ${roomId.toUpperCase()} • ` : '';
  tvStatusText.textContent = tvCount > 0 ? `${roomPrefix}TV Sẵn sàng` : `${roomPrefix}Chưa mở TV`;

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
  if (message) showToast(message, 3200);
});
