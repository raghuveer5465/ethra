const MINI_CORNER_KEY = 'mytube_mini_corner';
const MINI_CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

let miniCorner = 'bottom-right';
let miniState = 'none';
let watchFloatObserver = null;
let floatDismissedForScroll = false;
let miniDragState = null;
let miniSuppressNextClick = false;
let miniGlobalEventsBound = false;

function loadSavedMiniCorner() {
  try {
    const val = localStorage.getItem(MINI_CORNER_KEY);
    if (MINI_CORNERS.includes(val)) return val;
  } catch (e) {
    console.warn('loadSavedMiniCorner failed:', e);
  }
  return 'bottom-right';
}

function saveMiniCorner(corner) {
  if (!MINI_CORNERS.includes(corner)) return;
  miniCorner = corner;
  try {
    localStorage.setItem(MINI_CORNER_KEY, corner);
  } catch (e) {
    console.warn('saveMiniCorner failed:', e);
  }
}

miniCorner = loadSavedMiniCorner();

function isMiniPlayerEnabled() {
  return typeof getSetting === 'function' ? getSetting('miniPlayerEnabled') !== false : true;
}

function isMinimizedPlayer() {
  return miniState === 'minimized';
}

function isFloatingPlayer() {
  return miniState === 'floating';
}

function isMiniOrFloating() {
  return miniState === 'minimized' || miniState === 'floating';
}

function isMiniBlockedByPiP() {
  return Boolean(document.pictureInPictureElement || (typeof pipVideo !== 'undefined' && pipVideo));
}

function canMinimizeCurrentVideo() {
  if (typeof isShortsMode === 'function' && isShortsMode()) return false;
  if (!isMiniPlayerEnabled()) return false;
  if (typeof playerOpen === 'function' && !playerOpen()) return false;
  if (isMiniBlockedByPiP()) return false;
  const box = document.getElementById('iframe-container');
  const video = document.getElementById('main-video');
  if (!box || !video) return false;
  if (video.ended) return false;
  if (box.querySelector('.player-error, .pui-end, .pip-note')) return false;
  return true;
}

function miniFmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}` : `${m}:${String(rem).padStart(2, '0')}`;
}

function getMiniGeometry(corner = miniCorner) {
  const narrow = window.innerWidth <= 768;
  const width = narrow ? Math.min(240, window.innerWidth - 20) : Math.min(360, window.innerWidth - 32);
  const height = Math.round(width * 9 / 16);
  const minX = (!narrow && document.body.classList.contains('watching')) ? 86 : (narrow ? 10 : 20);
  const maxX = Math.max(minX, window.innerWidth - width - (narrow ? 10 : 20));
  const minY = narrow ? 64 : 68;
  const bottomInset = narrow ? 60 : 20;
  const maxY = Math.max(minY, window.innerHeight - height - bottomInset);

  const isRight = corner.endsWith('right');
  const isBottom = corner.startsWith('bottom');
  return {
    width,
    height,
    minX,
    maxX,
    minY,
    maxY,
    left: isRight ? maxX : minX,
    top: isBottom ? maxY : minY,
  };
}

function applyMiniPosition(corner = miniCorner, animate = false) {
  const box = document.getElementById('iframe-container');
  if (!box || !box.classList.contains('mini-player')) return;
  const g = getMiniGeometry(corner);
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  box.style.width = `${g.width}px`;
  if (animate && !reducedMotion) {
    box.classList.add('mini-snapping');
    setTimeout(() => box.classList.remove('mini-snapping'), 220);
  } else {
    box.classList.remove('mini-snapping');
  }
  box.style.left = `${g.left}px`;
  box.style.top = `${g.top}px`;
}

function findNearestCorner(left, top, width, height) {
  const cx = left + width / 2;
  const cy = top + height / 2;
  const horiz = cx < window.innerWidth / 2 ? 'left' : 'right';
  const vert = cy < window.innerHeight / 2 ? 'top' : 'bottom';
  return `${vert}-${horiz}`;
}

function syncMiniControlsUI() {
  const box = document.getElementById('iframe-container');
  if (!box) return;
  let ui = box.querySelector('.mini-ui');
  if (!ui) {
    ui = document.createElement('div');
    ui.className = 'mini-ui';
    ui.innerHTML = `
      <div class="mini-top">
        <button type="button" class="mini-title-btn" title="Expand"></button>
        <div class="mini-top-actions">
          <button type="button" class="mini-btn mini-expand" title="Expand" aria-label="Expand"></button>
          <button type="button" class="mini-btn mini-close" title="Close" aria-label="Close">×</button>
        </div>
      </div>
      <div class="mini-center">
        <button type="button" class="mini-play-btn" title="Play/Pause" aria-label="Play or pause"></button>
      </div>
      <div class="mini-progress" role="slider" aria-label="Seek" tabindex="0">
        <div class="mini-progress-track"><div class="mini-progress-fill"></div></div>
      </div>`;
    box.appendChild(ui);

    const expandHandler = (e) => {
      e.stopPropagation();
      expandMiniPlayer();
    };
    ui.querySelector('.mini-title-btn').addEventListener('click', expandHandler);
    ui.querySelector('.mini-expand').addEventListener('click', expandHandler);
    ui.querySelector('.mini-close').addEventListener('click', (e) => {
      e.stopPropagation();
      if (isFloatingPlayer()) closeFloatingPlayer();
      else if (typeof closePlayer === 'function') closePlayer();
    });
    ui.querySelector('.mini-play-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      const v = document.getElementById('main-video');
      if (v && typeof togglePlayPause === 'function') togglePlayPause(v);
      updateMiniPlayVisual();
    });

    const prog = ui.querySelector('.mini-progress');
    let progDragging = false;
    const seekAtEvent = (e) => {
      const v = document.getElementById('main-video');
      if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
      const r = prog.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      v.currentTime = frac * v.duration;
      updateMiniProgressVisual();
    };
    prog.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      progDragging = true;
      prog.setPointerCapture(e.pointerId);
      seekAtEvent(e);
    });
    prog.addEventListener('pointermove', (e) => {
      if (!progDragging) return;
      e.stopPropagation();
      seekAtEvent(e);
    });
    prog.addEventListener('pointerup', (e) => {
      if (!progDragging) return;
      e.stopPropagation();
      progDragging = false;
    });
  }

  const titleBtn = ui.querySelector('.mini-title-btn');
  const expandBtn = ui.querySelector('.mini-expand');
  const titleText = currentVideoData?.title || document.getElementById('pui-title')?.textContent || 'Playing video';
  titleBtn.textContent = titleText;

  if (isFloatingPlayer()) {
    titleBtn.title = 'Back to player';
    expandBtn.title = 'Back to player';
    expandBtn.setAttribute('aria-label', 'Back to player');
    expandBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M7.41 15.41 12 10.83l4.59 4.58L18 14l-6-6-6 6z"/></svg>';
  } else {
    titleBtn.title = 'Expand';
    expandBtn.title = 'Expand';
    expandBtn.setAttribute('aria-label', 'Expand');
    expandBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M21 11V3h-8l3.29 3.29-10 10L3 13v8h8l-3.29-3.29 10-10z"/></svg>';
  }

  updateMiniPlayVisual();
  updateMiniProgressVisual();
}

function updateMiniPlayVisual() {
  const box = document.getElementById('iframe-container');
  const btn = box?.querySelector('.mini-play-btn');
  const v = document.getElementById('main-video');
  if (!btn || !v) return;
  const playSvg = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
  const pauseSvg = '<svg viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';
  btn.innerHTML = v.paused ? playSvg : pauseSvg;
}

function updateMiniProgressVisual() {
  const box = document.getElementById('iframe-container');
  const fill = box?.querySelector('.mini-progress-fill');
  const prog = box?.querySelector('.mini-progress');
  const v = document.getElementById('main-video');
  if (!fill || !v) return;
  const d = v.duration, t = v.currentTime;
  const pct = Number.isFinite(d) && d > 0 ? Math.min(100, Math.max(0, (t / d) * 100)) : 0;
  fill.style.width = `${pct}%`;
  if (prog && Number.isFinite(d) && d > 0) {
    prog.setAttribute('aria-valuenow', String(Math.round(pct)));
    prog.setAttribute('aria-valuetext', `${miniFmtTime(t)} / ${miniFmtTime(d)}`);
  }
}

function clearMiniStateOverlay() {
  document.getElementById('iframe-container')?.querySelector('.mini-state')?.remove();
}

function showMiniEndedState() {
  if (!isMinimizedPlayer()) return;
  const box = document.getElementById('iframe-container');
  if (!box) return;
  clearMiniStateOverlay();

  const plInfo = typeof getPlaylistUpNext === 'function' ? getPlaylistUpNext() : null;
  const hasNext = Boolean(plInfo && !plInfo.finished && plInfo.nextEntry);

  const st = document.createElement('div');
  st.className = 'mini-state';
  st.innerHTML = `<p class="mini-state-msg">Video ended</p><div class="mini-state-actions"></div>`;
  const actions = st.querySelector('.mini-state-actions');

  const mkBtn = (text, cls, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `mini-state-btn ${cls}`;
    b.textContent = text;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      fn();
    });
    return b;
  };

  actions.appendChild(mkBtn('Replay', 'primary', () => {
    clearMiniStateOverlay();
    if (typeof replayCurrentVideo === 'function') replayCurrentVideo();
  }));
  if (hasNext) {
    actions.appendChild(mkBtn('Next', '', () => {
      clearMiniStateOverlay();
      expandMiniPlayer();
      if (typeof advancePlaylistToVideo === 'function') {
        advancePlaylistToVideo(plInfo.playlistId, plInfo.nextEntry.id);
      }
    }));
  }
  actions.appendChild(mkBtn('Close', '', () => {
    if (typeof closePlayer === 'function') closePlayer();
  }));

  st.addEventListener('click', (e) => e.stopPropagation());
  box.appendChild(st);
}

function showMiniErrorState(message, opts = {}) {
  if (!isMinimizedPlayer()) return;
  const box = document.getElementById('iframe-container');
  if (!box) return;
  clearMiniStateOverlay();

  const st = document.createElement('div');
  st.className = 'mini-state';
  const msgEl = document.createElement('p');
  msgEl.className = 'mini-state-msg';
  msgEl.textContent = message || 'Playback failed';
  const actions = document.createElement('div');
  actions.className = 'mini-state-actions';

  if (opts.showReload !== false) {
    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'mini-state-btn primary';
    reloadBtn.textContent = 'Reload';
    reloadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      clearMiniStateOverlay();
      if (typeof reloadCurrentVideo === 'function') reloadCurrentVideo(false);
    });
    actions.appendChild(reloadBtn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'mini-state-btn';
  closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (typeof closePlayer === 'function') closePlayer();
  });
  actions.appendChild(closeBtn);

  st.append(msgEl, actions);
  st.addEventListener('click', (e) => e.stopPropagation());
  box.appendChild(st);
}

function enterFloatingPlayer() {
  if (miniState !== 'none') return;
  const slot = document.getElementById('watch-player-slot');
  const box = document.getElementById('iframe-container');
  const v = document.getElementById('main-video');
  if (!slot || !box || !v || v.ended || document.fullscreenElement || isMiniBlockedByPiP()) return;
  if (box.querySelector('.player-error, .pui-end, .pip-note')) return;

  const h = box.getBoundingClientRect().height;
  if (h <= 0) return;
  slot.style.height = `${h}px`;
  miniState = 'floating';
  box.classList.add('mini-player', 'floating-player');
  box.tabIndex = 0;
  syncMiniControlsUI();
  applyMiniPosition(miniCorner, false);
}

function exitFloatingPlayer(scrollTopToo = false) {
  if (miniState !== 'floating') return;
  const slot = document.getElementById('watch-player-slot');
  const box = document.getElementById('iframe-container');
  miniState = 'none';
  if (box) {
    box.classList.remove('mini-player', 'floating-player', 'mini-snapping', 'mini-dragging');
    box.style.width = '';
    box.style.left = '';
    box.style.top = '';
    box.removeAttribute('tabindex');
  }
  if (slot) slot.style.height = '';
  clearMiniStateOverlay();
  if (scrollTopToo) {
    const sc = document.getElementById('watch-scroll');
    if (sc) sc.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function closeFloatingPlayer() {
  const v = document.getElementById('main-video');
  if (v && !v.paused) v.pause();
  floatDismissedForScroll = true;
  exitFloatingPlayer(false);
}

function enterMiniPlayer() {
  if (isMinimizedPlayer()) return true;
  if (!canMinimizeCurrentVideo()) return false;
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
  if (typeof closeSavePopup === 'function') closeSavePopup();
  if (typeof closeReloadPopup === 'function') closeReloadPopup();
  if (typeof closePlayerMenu === 'function') closePlayerMenu();

  if (miniState === 'floating') {
    const slot = document.getElementById('watch-player-slot');
    if (slot) slot.style.height = '';
  }

  miniState = 'minimized';
  floatDismissedForScroll = false;

  document.body.classList.remove('watching', 'rail-open');
  document.body.classList.add('mini-mode');

  const box = document.getElementById('iframe-container');
  if (box) {
    box.classList.remove('floating-player', 'show-ui');
    box.classList.add('mini-player');
    box.tabIndex = 0;
  }

  syncMiniControlsUI();
  applyMiniPosition(miniCorner, false);
  return true;
}

function expandMiniPlayer() {
  if (miniState === 'floating') {
    floatDismissedForScroll = false;
    exitFloatingPlayer(true);
    return;
  }
  if (miniState !== 'minimized') return;

  miniState = 'none';
  clearMiniStateOverlay();
  document.body.classList.remove('mini-mode');
  document.body.classList.add('watching');

  const box = document.getElementById('iframe-container');
  if (box) {
    box.classList.remove('mini-player', 'floating-player', 'mini-snapping', 'mini-dragging');
    box.style.width = '';
    box.style.left = '';
    box.style.top = '';
    box.removeAttribute('tabindex');
  }
  const slot = document.getElementById('watch-player-slot');
  if (slot) slot.style.height = '';

  if (typeof showPlayerUI === 'function') showPlayerUI();
  if (typeof refreshPlayerUI === 'function') refreshPlayerUI();
}

function dismissWatchToMini() {
  if (typeof playerOpen === 'function' && !playerOpen()) return false;
  if (isMinimizedPlayer()) return true;
  if (enterMiniPlayer()) return true;
  if (typeof closePlayer === 'function') closePlayer();
  return false;
}

function initMiniWatchObserver() {
  destroyMiniWatchObserver();
  if (typeof isShortsMode === 'function' && isShortsMode()) return;
  const slot = document.getElementById('watch-player-slot');
  const sc = document.getElementById('watch-scroll');
  if (!slot || !sc || typeof IntersectionObserver === 'undefined') return;

  floatDismissedForScroll = false;
  watchFloatObserver = new IntersectionObserver((entries) => {
    const entry = entries[0];
    if (!entry) return;
    if (!isMiniPlayerEnabled()) {
      if (miniState === 'floating') exitFloatingPlayer(false);
      return;
    }
    if (!document.body.classList.contains('watching') || document.body.classList.contains('mini-mode')) return;
    if (document.fullscreenElement || isMiniBlockedByPiP()) {
      if (miniState === 'floating') exitFloatingPlayer(false);
      return;
    }

    if (entry.intersectionRatio > 0.5) {
      floatDismissedForScroll = false;
      if (miniState === 'floating') exitFloatingPlayer(false);
    } else if (entry.intersectionRatio < 0.3 && miniState === 'none' && !floatDismissedForScroll) {
      enterFloatingPlayer();
    }
  }, { root: sc, threshold: [0, 0.25, 0.3, 0.5, 0.75, 1] });

  watchFloatObserver.observe(slot);
}

function destroyMiniWatchObserver() {
  if (watchFloatObserver) {
    watchFloatObserver.disconnect();
    watchFloatObserver = null;
  }
  floatDismissedForScroll = false;
  const slot = document.getElementById('watch-player-slot');
  if (slot) slot.style.height = '';
}

function resetMiniPlayerState() {
  destroyMiniWatchObserver();
  miniState = 'none';
  miniDragState = null;
  miniSuppressNextClick = false;
  clearMiniStateOverlay();
  document.body.classList.remove('mini-mode');
  const box = document.getElementById('iframe-container');
  if (box) {
    box.classList.remove('mini-player', 'floating-player', 'mini-snapping', 'mini-dragging');
    box.style.width = '';
    box.style.left = '';
    box.style.top = '';
    box.removeAttribute('tabindex');
  }
}

function syncMinimizeButtonVisibility() {
  const btn = document.getElementById('pui-minimize');
  if (!btn) return;
  const hidden = !isMiniPlayerEnabled() || isMiniBlockedByPiP();
  btn.hidden = hidden;
}

function bindMiniGlobalListeners() {
  if (miniGlobalEventsBound) return;
  miniGlobalEventsBound = true;

  const box = document.getElementById('iframe-container');
  if (box) {
    box.addEventListener('pointerdown', (e) => {
      if (!box.classList.contains('mini-player') || e.button !== 0) return;
      box.focus({ preventScroll: true });
      if (e.target.closest('button, .mini-progress, .mini-state')) return;
      const r = box.getBoundingClientRect();
      miniDragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origLeft: r.left,
        origTop: r.top,
        width: r.width,
        height: r.height,
        moved: false,
      };
    });

    box.addEventListener('keydown', (e) => {
      if (!box.classList.contains('mini-player')) return;
      if (e.key === 'Enter' && e.target === box) {
        e.preventDefault();
        e.stopPropagation();
        expandMiniPlayer();
      }
    });
  }

  window.addEventListener('pointermove', (e) => {
    if (!miniDragState || e.pointerId !== miniDragState.pointerId) return;
    const dx = e.clientX - miniDragState.startX;
    const dy = e.clientY - miniDragState.startY;
    if (!miniDragState.moved && Math.hypot(dx, dy) < 6) return;
    const boxEl = document.getElementById('iframe-container');
    if (!boxEl || !boxEl.classList.contains('mini-player')) return;

    if (!miniDragState.moved) {
      miniDragState.moved = true;
      boxEl.classList.add('mini-dragging');
      boxEl.classList.remove('mini-snapping');
    }
    const g = getMiniGeometry(miniCorner);
    const nx = Math.min(g.maxX, Math.max(g.minX, miniDragState.origLeft + dx));
    const ny = Math.min(g.maxY, Math.max(g.minY, miniDragState.origTop + dy));
    boxEl.style.left = `${nx}px`;
    boxEl.style.top = `${ny}px`;
  });

  const endDrag = (e) => {
    if (!miniDragState || e.pointerId !== miniDragState.pointerId) return;
    const state = miniDragState;
    miniDragState = null;
    const boxEl = document.getElementById('iframe-container');
    if (!boxEl) return;
    boxEl.classList.remove('mini-dragging');
    if (state.moved) {
      miniSuppressNextClick = true;
      setTimeout(() => { miniSuppressNextClick = false; }, 120);
      const r = boxEl.getBoundingClientRect();
      const nearest = findNearestCorner(r.left, r.top, r.width, r.height);
      saveMiniCorner(nearest);
      applyMiniPosition(nearest, true);
    }
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  window.addEventListener('resize', () => {
    if (isMiniOrFloating()) {
      applyMiniPosition(miniCorner, false);
    }
  });

  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement && miniState === 'floating') {
      exitFloatingPlayer(false);
    }
  });

  window.addEventListener('mytube-settings-changed', (e) => {
    if (e.detail?.key !== 'miniPlayerEnabled') return;
    syncMinimizeButtonVisibility();
    if (e.detail.value === false) {
      if (miniState === 'floating') exitFloatingPlayer(false);
      else if (miniState === 'minimized') expandMiniPlayer();
    }
  });
}

function attachMiniVideoHooks(videoEl) {
  bindMiniGlobalListeners();
  if (!videoEl) return;
  videoEl.addEventListener('play', updateMiniPlayVisual);
  videoEl.addEventListener('pause', updateMiniPlayVisual);
  videoEl.addEventListener('playing', () => {
    clearMiniStateOverlay();
    updateMiniPlayVisual();
  });
  videoEl.addEventListener('timeupdate', updateMiniProgressVisual);
  videoEl.addEventListener('durationchange', updateMiniProgressVisual);
}

function consumeMiniDragClick() {
  if (!miniSuppressNextClick) return false;
  miniSuppressNextClick = false;
  return true;
}

document.addEventListener('DOMContentLoaded', bindMiniGlobalListeners);
