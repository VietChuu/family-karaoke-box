/* TV Player Controller — YouTube IFrame API + Real-Time Sync + Multi-Room + Android TV Lite Mode */
const params = new URLSearchParams(window.location.search);

function resolveTvRoomId() {
  const fromUrl = (params.get('room') || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24);
  if (fromUrl) {
    try { localStorage.setItem('karaoke_tv_room_id', fromUrl); } catch (_) {}
    return fromUrl;
  }
  const h = window.location.hostname;
  const isPrivateHost =
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h.endsWith('.local') ||
    /^192\.168\./.test(h) ||
    /^10\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(h);

  if (isPrivateHost) return 'default';

  // On Cloud (Render/etc.), assign each TV its own persistent private room code automatically
  let saved = '';
  try { saved = localStorage.getItem('karaoke_tv_room_id') || ''; } catch (_) {}
  if (!saved) {
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    let code = '';
    for (let i = 0; i < 5; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
    saved = code;
    try { localStorage.setItem('karaoke_tv_room_id', saved); } catch (_) {}
  }
  try {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('room', saved);
    window.history.replaceState({}, '', nextUrl.toString());
  } catch (_) {}
  return saved;
}

const roomId = resolveTvRoomId();
const socket = io({ query: { role: 'tv', room: roomId } });

// Auto-detect Android TV / Google TV / low-RAM TV browsers for Lite GPU mode
const isLiteMode =
  params.get('lite') === '1' ||
  /(android|googletv|browsehere|tvbro|tv bro|tcl|aftb|aftt|aftm)/i.test(navigator.userAgent);
if (isLiteMode) {
  document.body.classList.add('lite-mode');
}

// Keep free Cloud hosting (Render.com) awake while TV karaoke screen is open
setInterval(() => {
  fetch('/healthz').catch(() => {});
}, 4 * 60 * 1000);

// DOM elements
const playerStage = document.getElementById('playerStage');
const idleScreen = document.getElementById('idleScreen');
const tvHud = document.getElementById('tvHud');
const liveEq = document.getElementById('liveEq');
const hudNowTitle = document.getElementById('hudNowTitle');
const hudSingerBadge = document.getElementById('hudSingerBadge');
const hudNextTitle = document.getElementById('hudNextTitle');
const hudQueueCount = document.getElementById('hudQueueCount');
const cornerQr = document.getElementById('cornerQr');
const cornerQrImg = document.getElementById('cornerQrImg');
const idleQrImg = document.getElementById('idleQrImg');
const idleQrSub = document.getElementById('idleQrSub');
const idleRoomCodeText = document.getElementById('idleRoomCodeText');
const idleUrlText = document.getElementById('idleUrlText');
const idleDevicePill = document.getElementById('idleDevicePill');
const idlePhoneCount = document.getElementById('idlePhoneCount');
const unlockBtn = document.getElementById('unlockBtn');
const readyBadge = document.getElementById('readyBadge');
const autoplayPrompt = document.getElementById('autoplayPrompt');
const autoplayResumeBtn = document.getElementById('autoplayResumeBtn');
const upNextBanner = document.getElementById('upNextBanner');
const upNextTitle = document.getElementById('upNextTitle');
const tvToast = document.getElementById('tvToast');
const reactionLayer = document.getElementById('reactionLayer');

// Score overlay elements
const scoreOverlay = document.getElementById('scoreOverlay');
const scoreSongTitle = document.getElementById('scoreSongTitle');
const scoreSinger = document.getElementById('scoreSinger');
const scoreNumber = document.getElementById('scoreNumber');
const scoreMessage = document.getElementById('scoreMessage');
const scoreNextBox = document.getElementById('scoreNextBox');
const scoreNextTitle = document.getElementById('scoreNextTitle');
const scoreProgressFill = document.getElementById('scoreProgressFill');

// Runtime state
let ytReady = false;
let ytPlayer = null;
let audioUnlocked = false;
let latestState = null;
let activeEntry = null;
let activeScoreEndsAt = null;
let endedEmittedForId = null;
let autoplayCheckTimer = null;
let toastTimer = null;
let hudAutoHideTimer = null;
let hudTemporarilyHidden = false;
let heartbeatTimer = null;
let wakeLock = null;

// ---------------------------------------------------------------------------
// Load QR & LAN Info
// ---------------------------------------------------------------------------
async function loadServerInfo() {
  try {
    const res = await fetch(`/api/info?room=${encodeURIComponent(roomId)}`);
    const info = await res.json();
    idleQrImg.src = info.qrDataUrl;
    cornerQrImg.src = info.qrDataUrl;
    const roomUpper = roomId && roomId !== 'default' ? roomId.toUpperCase() : 'GIA ĐÌNH';
    if (idleRoomCodeText) idleRoomCodeText.textContent = `MÃ PHÒNG: ${roomUpper}`;
    idleUrlText.textContent =
      roomId && roomId !== 'default'
        ? `Phòng ${roomUpper} • Chung Wi-Fi`
        : `${info.remoteUrl}`;
    if (idleQrSub) {
      idleQrSub.textContent =
        roomId && roomId !== 'default' ? `remote?room=${roomId}` : info.remoteUrl;
    }
  } catch (err) {
    idleUrlText.textContent = `${window.location.origin}/remote`;
  }
}
loadServerInfo();

// ---------------------------------------------------------------------------
// Wake Lock & Audio Unlock (for Google TV / Chrome / BrowseHere autoplay)
// ---------------------------------------------------------------------------
async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
      });
    }
  } catch (_) {}
}

function unlockAudioAndFullscreen(tryFullscreen = false) {
  audioUnlocked = true;
  unlockBtn.classList.add('hidden');
  readyBadge.classList.remove('hidden');
  autoplayPrompt.classList.add('hidden');
  requestWakeLock();

  // Tiny silent WebAudio gesture to satisfy browser autoplay policies
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.05);
    }
  } catch (_) {}

  if (tryFullscreen && !document.fullscreenElement && document.documentElement.requestFullscreen) {
    document.documentElement.requestFullscreen().catch(() => {});
  }

  if (ytPlayer && activeEntry) {
    try {
      ytPlayer.unMute();
      if (latestState?.player?.volume != null) ytPlayer.setVolume(latestState.player.volume);
      ytPlayer.playVideo();
    } catch (_) {}
  }
}

unlockBtn.addEventListener('click', () => unlockAudioAndFullscreen(true));
autoplayResumeBtn.addEventListener('click', () => unlockAudioAndFullscreen(false));

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && audioUnlocked) {
    requestWakeLock();
  }
});

// TV Remote / Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  const key = e.key;
  if (!audioUnlocked && (key === 'Enter' || key === ' ' || key === 'MediaPlayPause')) {
    e.preventDefault();
    unlockAudioAndFullscreen(true);
    return;
  }

  if (key === 'f' || key === 'F') {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  } else if (key === 'MediaTrackNext' || (key === 'ArrowRight' && e.ctrlKey)) {
    socket.emit('player:command', { type: 'next' });
  } else if (key === 'MediaPlayPause' || key === ' ') {
    if (activeEntry) {
      e.preventDefault();
      handleTvCommand({ type: 'togglePlay' });
    }
  } else if (key === 'q' || key === 'Q') {
    if (latestState) {
      socket.emit('tv:updateSettings', {
        showQrOverlay: !latestState.tvSettings.showQrOverlay
      });
    }
  }
});

// ---------------------------------------------------------------------------
// Load YouTube IFrame API
// ---------------------------------------------------------------------------
(function injectYouTubeApi() {
  const tag = document.createElement('script');
  tag.src = 'https://www.youtube.com/iframe_api';
  document.head.appendChild(tag);
})();

window.onYouTubeIframeAPIReady = function () {
  ytReady = true;
  if (activeEntry) {
    loadYouTubeVideo(activeEntry);
  }
};

function ensurePlayer(initialVideoId) {
  if (ytPlayer) return ytPlayer;
  ytPlayer = new YT.Player('ytPlayerMount', {
    width: '100%',
    height: '100%',
    videoId: initialVideoId,
    playerVars: {
      autoplay: 1,
      controls: 1,
      rel: 0,
      modestbranding: 1,
      iv_load_policy: 3,
      cc_load_policy: 0,
      disablekb: 1,
      playsinline: 1,
      fs: 0,
      enablejsapi: 1,
      origin: window.location.origin
    },
    events: {
      onReady: (ev) => {
        try {
          const iframe = ev.target.getIframe?.();
          if (iframe) iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        } catch (_) {}
        const vol = latestState?.player?.volume ?? 90;
        const muted = latestState?.player?.muted ?? false;
        ev.target.setVolume(vol);
        if (muted) ev.target.mute();
        else ev.target.unMute();
        if (isLiteMode && typeof ev.target.setPlaybackQuality === 'function') {
          try { ev.target.setPlaybackQuality('hd720'); } catch (_) {}
        }
        ev.target.playVideo();
        scheduleAutoplayCheck();
        startHeartbeat();
      },
      onStateChange: onYtStateChange,
      onError: onYtError
    }
  });
  return ytPlayer;
}

function loadYouTubeVideo(entry) {
  if (!entry || !entry.videoId) return;
  endedEmittedForId = null;
  hudTemporarilyHidden = false;
  clearTimeout(hudAutoHideTimer);
  upNextBanner.classList.add('hidden');
  scoreOverlay.classList.add('hidden');
  idleScreen.classList.add('hidden');
  playerStage.classList.remove('hidden');
  updateHudVisibility();

  if (!ytReady) return;

  if (!ytPlayer) {
    ensurePlayer(entry.videoId);
  } else {
    try {
      ytPlayer.loadVideoById({
        videoId: entry.videoId,
        startSeconds: 0,
        suggestedQuality: isLiteMode ? 'hd720' : 'default'
      });
      if (latestState?.player?.muted) ytPlayer.mute();
      else ytPlayer.unMute();
      ytPlayer.playVideo();
      scheduleAutoplayCheck();
    } catch (err) {
      console.error('[TV] loadVideoById error:', err);
    }
  }
}

function stopYouTubeVideo() {
  clearTimeout(autoplayCheckTimer);
  autoplayPrompt.classList.add('hidden');
  upNextBanner.classList.add('hidden');
  if (ytPlayer && typeof ytPlayer.stopVideo === 'function') {
    try {
      ytPlayer.stopVideo();
    } catch (_) {}
  }
  playerStage.classList.add('hidden');
  tvHud.classList.add('hidden');
  cornerQr.classList.add('hidden');
  if (!latestState?.pendingScore) {
    idleScreen.classList.remove('hidden');
  }
}

function scheduleAutoplayCheck() {
  clearTimeout(autoplayCheckTimer);
  autoplayCheckTimer = setTimeout(() => {
    if (!ytPlayer || !activeEntry) return;
    try {
      const st = ytPlayer.getPlayerState();
      // -1 unstarted, 5 video cued => browser blocked autoplay until user clicks OK
      if (st === -1 || st === 5) {
        autoplayPrompt.classList.remove('hidden');
        autoplayResumeBtn.focus();
      }
    } catch (_) {}
  }, 2400);
}

function scheduleHudAutoHide() {
  clearTimeout(hudAutoHideTimer);
  const shouldAutoHide = isLiteMode || latestState?.tvSettings?.autoHideHud !== false;
  if (!shouldAutoHide || !activeEntry) {
    hudTemporarilyHidden = false;
    updateHudVisibility();
    return;
  }
  hudAutoHideTimer = setTimeout(() => {
    hudTemporarilyHidden = true;
    updateHudVisibility();
  }, 5000);
}

function onYtStateChange(ev) {
  const st = ev.data;
  if (st === YT.PlayerState.PLAYING) {
    audioUnlocked = true;
    unlockBtn.classList.add('hidden');
    readyBadge.classList.remove('hidden');
    autoplayPrompt.classList.add('hidden');
    clearTimeout(autoplayCheckTimer);
    liveEq.classList.remove('paused');
    if (isLiteMode && ytPlayer && typeof ytPlayer.setPlaybackQuality === 'function') {
      try { ytPlayer.setPlaybackQuality('hd720'); } catch (_) {}
    }
    scheduleHudAutoHide();
    emitPlayerHeartbeat('playing');
  } else if (st === YT.PlayerState.PAUSED) {
    liveEq.classList.add('paused');
    clearTimeout(hudAutoHideTimer);
    hudTemporarilyHidden = false;
    updateHudVisibility();
    emitPlayerHeartbeat('paused');
  } else if (st === YT.PlayerState.BUFFERING) {
    emitPlayerHeartbeat('buffering');
  } else if (st === YT.PlayerState.ENDED) {
    liveEq.classList.add('paused');
    clearTimeout(hudAutoHideTimer);
    upNextBanner.classList.add('hidden');
    if (activeEntry && endedEmittedForId !== activeEntry.id) {
      endedEmittedForId = activeEntry.id;
      socket.emit('tv:songEnded', { entryId: activeEntry.id });
    }
  }
}

function onYtError(ev) {
  const code = ev.data;
  console.warn('[TV] YouTube Player Error:', code);
  if (activeEntry) {
    showTvToast('🔄 Bản này bị bản quyền chặn phát nhúng — đang tự tìm bản karaoke khác...', 4000);
    socket.emit('tv:songError', { entryId: activeEntry.id, code });
  }
}

function emitPlayerHeartbeat(forcedStatus) {
  if (!ytPlayer || typeof ytPlayer.getCurrentTime !== 'function') return;
  try {
    const rawState = ytPlayer.getPlayerState();
    let status = forcedStatus;
    if (!status) {
      if (rawState === YT.PlayerState.PLAYING) status = 'playing';
      else if (rawState === YT.PlayerState.PAUSED) status = 'paused';
      else if (rawState === YT.PlayerState.BUFFERING) status = 'buffering';
      else status = activeEntry ? 'paused' : 'idle';
    }
    const currentTime = ytPlayer.getCurrentTime() || 0;
    const duration = ytPlayer.getDuration() || activeEntry?.seconds || 0;
    const volume = ytPlayer.getVolume();
    const muted = ytPlayer.isMuted();

    socket.emit('tv:playerState', { status, currentTime, duration, volume, muted });

    // Show "Up Next" banner in last 15 seconds if there's a next song
    const nextSong = latestState?.queue?.[0];
    if (
      status === 'playing' &&
      nextSong &&
      duration > 30 &&
      duration - currentTime <= 15 &&
      duration - currentTime > 1
    ) {
      upNextTitle.textContent = `${nextSong.title}${nextSong.addedBy ? ` • ${nextSong.addedBy}` : ''}`;
      upNextBanner.classList.remove('hidden');
    } else {
      upNextBanner.classList.add('hidden');
    }
  } catch (_) {}
}

function startHeartbeat() {
  if (heartbeatTimer) return;
  const interval = isLiteMode ? 2500 : 1200;
  heartbeatTimer = setInterval(() => {
    if (activeEntry && ytPlayer) emitPlayerHeartbeat();
  }, interval);
}

// ---------------------------------------------------------------------------
// HUD, Toast, Score & Reactions UI
// ---------------------------------------------------------------------------
function updateHudVisibility() {
  if (!activeEntry) {
    tvHud.classList.add('hidden');
    cornerQr.classList.add('hidden');
    return;
  }
  const settings = latestState?.tvSettings || { showQrOverlay: true, showHud: true, autoHideHud: true };
  const hideHud = !settings.showHud || (hudTemporarilyHidden && (isLiteMode || settings.autoHideHud !== false));
  tvHud.classList.toggle('hidden', hideHud);
  // Always keep corner QR visible while singing when enabled (default ON), tucking into top-right when HUD hides
  cornerQr.classList.toggle('hidden', !settings.showQrOverlay);
  cornerQr.classList.toggle('hud-hidden', hideHud);
}

function renderState(st) {
  latestState = st;

  const remoteCount = st.clients?.remoteCount || 0;
  if (idleDevicePill) idleDevicePill.classList.toggle('connected', remoteCount > 0);
  idlePhoneCount.textContent =
    remoteCount > 0
      ? `${remoteCount} điện thoại đã kết nối`
      : 'Chưa có điện thoại kết nối';

  // Sync active song if page just connected or reconnected
  const incomingId = st.nowPlaying?.id || null;
  const currentId = activeEntry?.id || null;

  if (incomingId !== currentId) {
    activeEntry = st.nowPlaying || null;
    if (activeEntry) {
      loadYouTubeVideo(activeEntry);
    } else {
      stopYouTubeVideo();
    }
  }

  // Update HUD text
  if (st.nowPlaying) {
    hudNowTitle.textContent = st.nowPlaying.title;
    hudSingerBadge.textContent = st.nowPlaying.addedBy || 'Cả nhà';
    const nextSong = st.queue?.[0];
    hudNextTitle.textContent = nextSong ? nextSong.title : 'Hàng chờ trống';
    hudQueueCount.textContent = String(st.queue?.length || 0);
  }

  // Handle pending score screen
  if (st.pendingScore) {
    renderScoreOverlay(st.pendingScore);
  } else {
    activeScoreEndsAt = null;
    scoreOverlay.classList.add('hidden');
    if (!st.nowPlaying) idleScreen.classList.remove('hidden');
  }

  updateHudVisibility();
}

function showTvToast(text, duration = 4000) {
  tvToast.textContent = text;
  tvToast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    tvToast.classList.add('hidden');
  }, duration);
}

function renderScoreOverlay(info) {
  if (!info) return;
  if (activeScoreEndsAt === info.endsAt && !scoreOverlay.classList.contains('hidden')) {
    // Update next-song preview if someone queued a song during score countdown
    if (info.nextTitle) {
      scoreNextTitle.textContent = `${info.nextTitle}${info.nextBy ? ` (${info.nextBy})` : ''}`;
      scoreNextBox.classList.remove('hidden');
    }
    return;
  }
  activeScoreEndsAt = info.endsAt;

  idleScreen.classList.add('hidden');
  playerStage.classList.add('hidden');
  tvHud.classList.add('hidden');
  cornerQr.classList.add('hidden');

  scoreSongTitle.textContent = info.finishedTitle || '';
  scoreSinger.textContent = `Trình bày bởi: ${info.finishedBy || 'Gia đình'}`;
  scoreNumber.textContent = String(info.score || 98);
  scoreMessage.textContent = info.message || 'Quá xuất sắc! 🎉';

  if (info.nextTitle) {
    scoreNextTitle.textContent = `${info.nextTitle}${info.nextBy ? ` (${info.nextBy})` : ''}`;
    scoreNextBox.classList.remove('hidden');
  } else {
    scoreNextBox.classList.add('hidden');
  }

  const remaining = Math.max(800, (info.endsAt || Date.now() + 4500) - Date.now());
  scoreProgressFill.style.transition = 'none';
  scoreProgressFill.style.transform = 'scaleX(1)';
  scoreOverlay.classList.remove('hidden');

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      scoreProgressFill.style.transition = `transform ${remaining}ms linear`;
      scoreProgressFill.style.transform = 'scaleX(0)';
    });
  });
}

const REACTION_ICON_MAP = {
  '👏': { icon: 'front_hand', label: 'Vỗ tay' },
  '❤️': { icon: 'favorite', label: 'Thả tim', filled: true },
  '🔥': { icon: 'local_fire_department', label: 'Quá cháy', filled: true },
  '🎉': { icon: 'celebration', label: 'Pháo hoa' },
  '🌟': { icon: 'star', label: 'Xuất sắc', filled: true },
  '🎤': { icon: 'mic', label: 'Quá hay', filled: true }
};

function spawnReaction({ emoji, sender }) {
  const info = REACTION_ICON_MAP[emoji] || { icon: 'celebration', label: 'Cổ vũ' };
  const el = document.createElement('div');
  el.className = 'reaction-bubble';
  el.style.right = `${8 + Math.floor(Math.random() * 48)}px`;
  el.innerHTML = `<span class="material-symbols-outlined${info.filled ? ' filled' : ''}">${info.icon}</span><span class="sender">${escapeHtml(sender ? `${sender} • ${info.label}` : info.label)}</span>`;
  reactionLayer.appendChild(el);
  setTimeout(() => el.remove(), 2900);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function handleTvCommand(cmd) {
  if (!ytPlayer) return;
  try {
    switch (cmd.type) {
      case 'togglePlay': {
        const st = ytPlayer.getPlayerState();
        if (st === YT.PlayerState.PLAYING) ytPlayer.pauseVideo();
        else ytPlayer.playVideo();
        break;
      }
      case 'play':
        ytPlayer.playVideo();
        break;
      case 'pause':
        ytPlayer.pauseVideo();
        break;
      case 'replay':
        ytPlayer.seekTo(0, true);
        ytPlayer.playVideo();
        showTvToast('🔁 Hát lại từ đầu!');
        break;
      case 'seek':
        ytPlayer.seekTo(Number(cmd.seconds) || 0, true);
        break;
      case 'volume':
        ytPlayer.unMute();
        ytPlayer.setVolume(Number(cmd.value) || 0);
        showTvToast(`🔊 Âm lượng: ${Math.round(cmd.value)}%`, 1800);
        break;
      case 'mute':
        if (cmd.muted) {
          ytPlayer.mute();
          showTvToast('🔇 Đã tắt tiếng', 1800);
        } else {
          ytPlayer.unMute();
          showTvToast('🔊 Đã bật tiếng', 1800);
        }
        break;
      default:
        break;
    }
    setTimeout(() => emitPlayerHeartbeat(), 200);
  } catch (err) {
    console.warn('[TV] Command error:', err);
  }
}

// ---------------------------------------------------------------------------
// Socket Listeners
// ---------------------------------------------------------------------------
socket.on('state:update', renderState);

socket.on('tv:loadSong', (entry) => {
  activeEntry = entry || null;
  if (activeEntry) loadYouTubeVideo(activeEntry);
  else stopYouTubeVideo();
});

socket.on('tv:command', handleTvCommand);

socket.on('tv:showScore', (info) => {
  renderScoreOverlay(info);
});

socket.on('tv:queueNotice', ({ action, title, addedBy }) => {
  const prefix = action === 'priority' ? '⚡ Ưu tiên lên đầu' : '➕ Vừa thêm bài';
  showTvToast(`${prefix}: ${title} (${addedBy || 'Gia đình'})`, 3800);
});

socket.on('tv:reaction', spawnReaction);

socket.on('toast', ({ message }) => {
  if (message) showTvToast(message, 4500);
});
