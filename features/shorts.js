const SHORTS_MUTED_KEY = 'mytube_shorts_muted';
const SHORTS_END_MODE_KEY = 'mytube_shorts_end_mode';
const SHORTS_PREFETCH_BATCH = 4;
const SHORTS_REFILL_AT = 1;
const SHORTS_PREFETCH_MAX_ENTRIES = 8;
const SHORTS_PREFETCH_TTL_MS = 5 * 60 * 1000;
const SHORTS_PREFETCH_GAP_MS = 300;
const SHORTS_THUMB_PRELOAD_COUNT = 4;
const SHORTS_LIST_REFILL_AT = 3;
const SHORTS_TIMING_LOGS = true;
const SHORTS_PREFETCH_LOGS = true;

let shortsSession = null;
let channelShortsState = null;
let shortsMetaToken = 0;
let shortsFeedReqToken = 0;
let shortsCurrentDetails = null;
let shortsCommentsOpen = false;
let shortsCommentsLoading = false;
let shortsCommentsHasMore = false;
let shortsMoreOpen = false;
let shortsLastWheelAt = 0;
let shortsTouchStart = null;
let shortsGlobalBound = false;

const shortsStreamCache = new Map();
const shortsFetchedIds = new Set();
const shortsThumbPool = new Map();
let shortsPosterSpinnerTimer = null;
let shortsPosterSafetyTimer = null;
let shortsPosterFadeTimer = null;
let shortsPrefetchTimer = null;
let shortsPrefetchTimerResolve = null;
let shortsPrefetchRunning = false;
let shortsPrefetchStopRequested = false;
let shortsPrefetchEpoch = 0;
let shortsInitialBatchStarted = false;
let shortsMaxVisitedIndex = 0;
let shortsLastNavDelta = 0;
let shortsCurrentWasVisited = false;
let shortsUserPaused = false;
let shortsTimingRun = null;

function logShortPrefetch(videoId, kind, detail = '') {
  if (!SHORTS_PREFETCH_LOGS) return;
  const suffix = detail ? ` (${detail})` : '';
  console.log(`[Shorts prefetch] getStream(${videoId}) -> ${kind}${suffix}`);
}

function startShortTiming(videoId) {
  if (!videoId) return;
  shortsTimingRun = { id: videoId, startedAt: performance.now(), posterLogged: false };
}

function logShortTiming(stage, detail = '', videoId = null) {
  if (!SHORTS_TIMING_LOGS || !shortsTimingRun) return;
  if (videoId && shortsTimingRun.id !== videoId) return;
  const elapsed = Math.round(performance.now() - shortsTimingRun.startedAt);
  const suffix = detail ? ` (${detail})` : '';
  console.log(`[Shorts timing] ${shortsTimingRun.id} | ${stage}: ${elapsed} ms${suffix}`);
}

function shEsc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function isShortsMode() {
  return document.body.classList.contains('shorts-mode');
}

function getShortsMuted() {
  try {
    return localStorage.getItem(SHORTS_MUTED_KEY) === 'true';
  } catch (e) {
    console.warn('getShortsMuted failed:', e);
    return false;
  }
}

function setShortsMuted(muted) {
  try {
    localStorage.setItem(SHORTS_MUTED_KEY, muted ? 'true' : 'false');
  } catch (e) {
    console.warn('setShortsMuted failed:', e);
  }
}

function getShortsEndMode() {
  if (typeof getSetting === 'function') {
    const val = getSetting('shortsEndMode');
    if (val === 'loop' || val === 'auto-next') return val;
  }
  try {
    const raw = localStorage.getItem(SHORTS_END_MODE_KEY);
    return raw === 'auto-next' ? 'auto-next' : 'loop';
  } catch (e) {
    console.warn('getShortsEndMode failed:', e);
    return 'loop';
  }
}

function setShortsEndMode(mode) {
  const clean = mode === 'auto-next' ? 'auto-next' : 'loop';
  if (typeof setSetting === 'function') {
    setSetting('shortsEndMode', clean);
  }
  try {
    localStorage.setItem(SHORTS_END_MODE_KEY, clean);
  } catch (e) {
    console.warn('setShortsEndMode failed:', e);
  }
}

function renderShortsSkeletons(grid, count = 8) {
  for (let i = 0; i < count; i++) {
    const sk = document.createElement('div');
    sk.className = 'short-skeleton-card';
    sk.innerHTML = '<div class="short-skel-thumb skeleton-shimmer"></div><div class="short-skel-line skeleton-shimmer"></div><div class="short-skel-line short skeleton-shimmer"></div>';
    grid.appendChild(sk);
  }
}

function appendChannelShortsCards(grid, items, startIndexOffset = 0) {
  items.forEach((it, idx) => {
    if (displayVideo.has(it.id)) return;
    displayVideo.add(it.id);
    const card = document.createElement('div');
    card.className = 'short-card';
    card.tabIndex = 0;
    card.dataset.videoId = it.id;
    card.innerHTML = `
      <div class="short-card-thumb">
        <img loading="lazy" src="${shEsc(it.thumbnail)}" alt="" draggable="false">
      </div>
      <div class="short-card-meta">
        <h3 class="short-card-title">${shEsc(it.title || 'Short')}</h3>
        ${it.viewsText ? `<div class="short-card-views">${shEsc(it.viewsText)}</div>` : ''}
      </div>`;
    const openAt = () => {
      if (!channelShortsState) return;
      const list = channelShortsState.items;
      const targetIdx = list.findIndex((x) => x.id === it.id);
      openShortsSession({
        items: list.slice(),
        index: targetIdx >= 0 ? targetIdx : startIndexOffset + idx,
        channelFeedId: channelShortsState.feedId,
        hasMore: channelShortsState.hasMore,
      });
    };
    card.addEventListener('click', openAt);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openAt();
      }
    });
    grid.appendChild(card);
  });
}

async function loadChannelShortsTab(channelId, expectedToken) {
  const grid = document.createElement('div');
  grid.id = 'channel-shorts-grid';
  grid.className = 'shorts-grid';
  renderShortsSkeletons(grid, 10);
  gridCards.appendChild(grid);

  try {
    const res = await window.api.channelShorts(channelId);
    if (expectedToken !== channelToken) return;
    grid.innerHTML = '';
    const items = Array.isArray(res?.items) ? res.items : [];
    channelShortsState = {
      channelId,
      feedId: res?.feedId || null,
      items,
      hasMore: Boolean(res?.hasMore),
    };
    channelMode = 'shorts';
    feedExhausted = !channelShortsState.hasMore;
    if (items.length === 0) {
      grid.remove();
      addChannelNote('No Shorts on this channel yet.');
      return;
    }
    appendChannelShortsCards(grid, items, 0);
  } catch (err) {
    if (expectedToken !== channelToken) return;
    console.error('Channel shorts load failed:', err);
    grid.remove();
    feedExhausted = true;
    addChannelNote('Could not load Shorts.');
  }
}

async function loadMoreChannelShorts(expectedToken) {
  if (!channelShortsState?.feedId || !channelShortsState.hasMore) {
    feedExhausted = true;
    return;
  }
  const grid = document.getElementById('channel-shorts-grid');
  if (!grid) return;
  renderShortsSkeletons(grid, 6);
  try {
    const res = await window.api.channelShortsMore(channelShortsState.feedId);
    grid.querySelectorAll('.short-skeleton-card').forEach((el) => el.remove());
    if (expectedToken !== channelToken) return;
    const more = Array.isArray(res?.items) ? res.items : [];
    const offset = channelShortsState.items.length;
    channelShortsState.items.push(...more);
    channelShortsState.hasMore = Boolean(res?.hasMore);
    feedExhausted = !channelShortsState.hasMore || more.length === 0;
    appendChannelShortsCards(grid, more, offset);
  } catch (err) {
    grid.querySelectorAll('.short-skeleton-card').forEach((el) => el.remove());
    console.error('Channel shorts continuation failed:', err);
    feedExhausted = true;
  }
}

function openShortsSession({ items, index = 0, channelFeedId = null, feedId = null, feedType = 'channel', hasMore = false } = {}) {
  if (!Array.isArray(items) || items.length === 0) return;
  const seenIds = new Set();
  const deduped = [];
  for (const x of items) {
    if (!x?.id || seenIds.has(x.id)) continue;
    seenIds.add(x.id);
    deduped.push({ ...x, isShort: true });
  }
  if (!deduped.length) return;
  const safeIdx = Math.max(0, Math.min(index, deduped.length - 1));
  if (typeof resetMiniPlayerState === 'function') resetMiniPlayerState();
  shortsInitialBatchStarted = false;
  shortsMaxVisitedIndex = safeIdx;
  shortsLastNavDelta = 0;
  shortsCurrentWasVisited = false;
  shortsFetchedIds.clear();
  shortsSession = {
    items: deduped,
    index: safeIdx,
    channelFeedId,
    feedId,
    feedType,
    hasMore: Boolean(hasMore),
    loadingMore: false,
    loadingPromise: null,
    seenIds,
  };
  document.getElementById('shorts-feed-state')?.remove();
  playCurrentShort();
}

function getShortPosterCandidates(videoData) {
  const urls = [];
  const push = (u) => {
    if (u && typeof u === 'string' && !urls.includes(u)) urls.push(u);
  };
  push(videoData?.thumbnail);
  if (videoData?.id) {
    push(`https://i.ytimg.com/vi/${videoData.id}/frame0.jpg`);
    push(`https://i.ytimg.com/vi/${videoData.id}/hqdefault.jpg`);
  }
  return urls;
}

function clearShortsPosterSpinner() {
  if (shortsPosterSpinnerTimer) {
    clearTimeout(shortsPosterSpinnerTimer);
    shortsPosterSpinnerTimer = null;
  }
  document.getElementById('shorts-poster-spinner')?.classList.remove('visible');
}

function clearShortsPosterTimers() {
  clearShortsPosterSpinner();
  if (shortsPosterSafetyTimer) {
    clearTimeout(shortsPosterSafetyTimer);
    shortsPosterSafetyTimer = null;
  }
  if (shortsPosterFadeTimer) {
    clearTimeout(shortsPosterFadeTimer);
    shortsPosterFadeTimer = null;
  }
}

function updateShortsAmbientBg(url) {
  const modal = document.getElementById('video-player-modal');
  if (!modal || !isShortsMode()) return;
  let bg = document.getElementById('shorts-ambient-bg');
  if (!bg) {
    bg = document.createElement('div');
    bg.id = 'shorts-ambient-bg';
    modal.prepend(bg);
  }
  bg.style.backgroundImage = url ? `url("${url.replace(/"/g, '\\"')}")` : 'none';
}

function showShortsPoster(videoData) {
  const box = document.getElementById('iframe-container');
  if (!box || !videoData) return;
  clearShortsPosterTimers();

  const candidates = getShortPosterCandidates(videoData);
  let candIndex = 0;
  const primaryUrl = candidates[0] || '';
  updateShortsAmbientBg(primaryUrl);

  box.classList.add('shorts-waiting');
  document.getElementById('shorts-poster')?.remove();

  const poster = document.createElement('div');
  poster.id = 'shorts-poster';
  poster.className = 'shorts-poster';

  const img = document.createElement('img');
  img.className = 'shorts-poster-img';
  img.alt = '';
  if (primaryUrl) img.src = primaryUrl;
  img.addEventListener('error', () => {
    candIndex++;
    if (candIndex < candidates.length) {
      img.src = candidates[candIndex];
      updateShortsAmbientBg(candidates[candIndex]);
    }
  });

  const spinner = document.createElement('div');
  spinner.id = 'shorts-poster-spinner';
  spinner.className = 'shorts-poster-spinner';

  poster.appendChild(img);
  poster.appendChild(spinner);
  box.appendChild(poster);

  if (shortsTimingRun && !shortsTimingRun.posterLogged && (!videoData.id || shortsTimingRun.id === videoData.id)) {
    shortsTimingRun.posterLogged = true;
    logShortTiming('poster shown', '', videoData.id);
  }

  shortsPosterSpinnerTimer = setTimeout(() => {
    shortsPosterSpinnerTimer = null;
    if (poster.isConnected && !box.querySelector('.player-error')) {
      spinner.classList.add('visible');
    }
  }, 600);

  shortsPosterSafetyTimer = setTimeout(() => {
    shortsPosterSafetyTimer = null;
    hideShortsPoster(false);
  }, 8000);
}

function hideShortsPoster(immediate = false) {
  clearShortsPosterTimers();
  const box = document.getElementById('iframe-container');
  box?.classList.remove('shorts-waiting');
  const poster = document.getElementById('shorts-poster');
  if (!poster) return;
  const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  if (immediate || reduced) {
    poster.remove();
    return;
  }
  poster.classList.add('fading');
  shortsPosterFadeTimer = setTimeout(() => {
    shortsPosterFadeTimer = null;
    if (poster.classList.contains('fading')) poster.remove();
  }, 170);
}

function revealShortsPosterOnFirstFrame(videoEl, expectedToken, videoId = null) {
  if (!videoEl || !isShortsMode()) return;
  let revealed = false;
  const reveal = () => {
    if (revealed || !isShortsMode()) return;
    if (expectedToken != null && typeof playToken !== 'undefined' && expectedToken !== playToken) return;
    revealed = true;
    logShortTiming('first frame drawn', '', videoId);
    hideShortsPoster(false);
  };

  if (typeof videoEl.requestVideoFrameCallback === 'function') {
    videoEl.requestVideoFrameCallback(() => reveal());
    return;
  }

  const scheduleFallback = () => {
    setTimeout(reveal, 100);
  };
  if (!videoEl.paused && videoEl.readyState >= 2) {
    scheduleFallback();
  } else {
    videoEl.addEventListener('playing', scheduleFallback, { once: true });
  }
}

function preloadUpcomingShortThumbs() {
  if (!isShortsMode() || !shortsSession) return;
  const keepIds = new Set();
  const start = shortsSession.index + 1;
  const end = Math.min(shortsSession.items.length - 1, shortsSession.index + SHORTS_THUMB_PRELOAD_COUNT);
  for (let i = start; i <= end; i++) {
    const item = shortsSession.items[i];
    if (item?.id) keepIds.add(item.id);
  }
  for (const id of [...shortsThumbPool.keys()]) {
    if (!keepIds.has(id)) shortsThumbPool.delete(id);
  }
  for (let i = start; i <= end; i++) {
    const item = shortsSession.items[i];
    if (!item?.id || shortsThumbPool.has(item.id)) continue;
    const candidates = getShortPosterCandidates(item);
    if (!candidates[0]) continue;
    const img = new Image();
    img.src = candidates[0];
    shortsThumbPool.set(item.id, img);
  }
}

function pruneShortsStreamCache() {
  const now = Date.now();
  for (const [id, entry] of shortsStreamCache.entries()) {
    if (!entry || now - entry.time > SHORTS_PREFETCH_TTL_MS) {
      shortsStreamCache.delete(id);
    }
  }
  if (shortsStreamCache.size <= SHORTS_PREFETCH_MAX_ENTRIES) return;

  const aheadIds = new Set();
  if (shortsSession) {
    for (let i = shortsSession.index + 1; i < shortsSession.items.length; i++) {
      const id = shortsSession.items[i]?.id;
      if (id) aheadIds.add(id);
    }
  }

  for (const id of shortsStreamCache.keys()) {
    if (shortsStreamCache.size <= SHORTS_PREFETCH_MAX_ENTRIES) break;
    if (!aheadIds.has(id)) shortsStreamCache.delete(id);
  }
  for (const id of shortsStreamCache.keys()) {
    if (shortsStreamCache.size <= SHORTS_PREFETCH_MAX_ENTRIES) break;
    shortsStreamCache.delete(id);
  }
}

function takeShortStream(videoId, { bypassCache = false } = {}) {
  if (!videoId || typeof window.api?.getStream !== 'function') {
    return { promise: Promise.reject(new Error('Stream API unavailable')), fromCache: false };
  }
  pruneShortsStreamCache();
  if (bypassCache) {
    shortsStreamCache.delete(videoId);
    logShortPrefetch(videoId, 'normal load', 'reload');
    return { promise: window.api.getStream(videoId), fromCache: false };
  }
  const entry = shortsStreamCache.get(videoId);
  if (entry) {
    shortsStreamCache.delete(videoId);
    if (entry.data) return { promise: Promise.resolve(entry.data), fromCache: true };
    if (entry.promise) return { promise: entry.promise, fromCache: true };
  }
  shortsFetchedIds.add(videoId);
  logShortPrefetch(videoId, 'normal load');
  return { promise: window.api.getStream(videoId), fromCache: false };
}

function stopShortsStreamPrefetch() {
  shortsPrefetchStopRequested = true;
  shortsPrefetchEpoch++;
  if (shortsPrefetchTimer) {
    clearTimeout(shortsPrefetchTimer);
    shortsPrefetchTimer = null;
  }
  if (shortsPrefetchTimerResolve) {
    const done = shortsPrefetchTimerResolve;
    shortsPrefetchTimerResolve = null;
    done();
  }
}

function getPrefetchStateAhead() {
  if (!shortsSession) return { readyAhead: 0, lastPrefetchedIndex: -1 };
  pruneShortsStreamCache();
  let readyAhead = 0;
  let lastPrefetchedIndex = shortsSession.index;
  for (let i = shortsSession.index + 1; i < shortsSession.items.length; i++) {
    const id = shortsSession.items[i]?.id;
    if (id && shortsStreamCache.has(id)) {
      readyAhead++;
      lastPrefetchedIndex = i;
    }
  }
  return { readyAhead, lastPrefetchedIndex };
}

function collectBatchTargets(startAfterIndex) {
  if (!shortsSession) return [];
  const targets = [];
  const start = Math.max(shortsSession.index + 1, startAfterIndex + 1);
  for (let i = start; i < shortsSession.items.length && targets.length < SHORTS_PREFETCH_BATCH; i++) {
    const id = shortsSession.items[i]?.id;
    if (!id || shortsFetchedIds.has(id)) continue;
    targets.push(id);
  }
  return targets;
}

function maybeStartShortsPrefetchBatch() {
  if (!isShortsMode() || !shortsSession) return;
  if (shortsLastNavDelta < 0 || shortsCurrentWasVisited) return;
  if (shortsPrefetchRunning) return;
  const v = document.getElementById('main-video');
  if (v && (v.paused || v.ended)) return;

  const { readyAhead, lastPrefetchedIndex } = getPrefetchStateAhead();
  if (readyAhead > SHORTS_REFILL_AT) return;

  const targets = collectBatchTargets(lastPrefetchedIndex);
  if (targets.length === 0) return;

  const batchKind = shortsInitialBatchStarted ? 'refill' : 'first batch';
  shortsInitialBatchStarted = true;
  shortsPrefetchStopRequested = false;
  const myEpoch = ++shortsPrefetchEpoch;
  runShortsPrefetchBatch(myEpoch, targets, batchKind);
}

async function runShortsPrefetchBatch(myEpoch, targets, batchKind) {
  shortsPrefetchRunning = true;
  try {
    for (let i = 0; i < targets.length; i++) {
      const targetId = targets[i];
      if (shortsPrefetchStopRequested || shortsUserPaused || myEpoch !== shortsPrefetchEpoch || !isShortsMode() || !shortsSession) break;

      await new Promise((resolve) => {
        shortsPrefetchTimerResolve = resolve;
        shortsPrefetchTimer = setTimeout(() => {
          shortsPrefetchTimer = null;
          shortsPrefetchTimerResolve = null;
          resolve();
        }, SHORTS_PREFETCH_GAP_MS);
      });

      if (shortsPrefetchStopRequested || shortsUserPaused || myEpoch !== shortsPrefetchEpoch || !isShortsMode() || !shortsSession) break;
      if (shortsFetchedIds.has(targetId) || typeof window.api?.getStream !== 'function') continue;

      shortsFetchedIds.add(targetId);
      logShortPrefetch(targetId, batchKind, `${i + 1}/${targets.length}`);
      const reqPromise = window.api.getStream(targetId);
      shortsStreamCache.set(targetId, { promise: reqPromise, time: Date.now() });
      pruneShortsStreamCache();

      try {
        const data = await reqPromise;
        if (!isShortsMode() || !shortsSession) {
          shortsStreamCache.delete(targetId);
          break;
        }
        if (shortsStreamCache.has(targetId)) {
          shortsStreamCache.set(targetId, { data, time: Date.now() });
          pruneShortsStreamCache();
        }
      } catch (err) {
        shortsStreamCache.delete(targetId);
        console.warn('[Shorts prefetch] Failed for', targetId, err?.message || err);
      }
    }
  } finally {
    shortsPrefetchRunning = false;
  }
}

function playCurrentShort() {
  if (!shortsSession || !shortsSession.items[shortsSession.index]) return;
  const item = shortsSession.items[shortsSession.index];
  shortsUserPaused = false;
  pruneShortsStreamCache();
  if (!shortsStreamCache.has(item.id)) {
    stopShortsStreamPrefetch();
  }
  startShortTiming(item.id);
  if (typeof playVideo === 'function') {
    playVideo({ ...item, isShort: true }, { isShort: true });
  }
  preloadUpcomingShortThumbs();
  maybeLoadMoreShorts();
}

function maybeLoadMoreShorts() {
  if (!shortsSession || !shortsSession.hasMore) return Promise.resolve();
  if (shortsSession.loadingPromise) return shortsSession.loadingPromise;
  if (shortsSession.items.length - 1 - shortsSession.index > SHORTS_LIST_REFILL_AT) return Promise.resolve();

  const sessionRef = shortsSession;
  const isFeed = sessionRef.feedType === 'feed' && sessionRef.feedId;
  const isChannel = sessionRef.channelFeedId;
  if (!isFeed && !isChannel) {
    sessionRef.hasMore = false;
    return Promise.resolve();
  }

  sessionRef.loadingMore = true;
  sessionRef.loadingPromise = (async () => {
    try {
      const res = isFeed
        ? await window.api.getShortsMore(sessionRef.feedId)
        : await window.api.channelShortsMore(sessionRef.channelFeedId);
      if (shortsSession !== sessionRef) return;
      const fresh = (res?.items || []).filter((x) => x?.id && !sessionRef.seenIds.has(x.id));
      fresh.forEach((x) => sessionRef.seenIds.add(x.id));
      sessionRef.items.push(...fresh);
      sessionRef.hasMore = Boolean(res?.hasMore) && fresh.length > 0;
      if (!isFeed && channelShortsState && channelShortsState.feedId === sessionRef.channelFeedId) {
        channelShortsState.items.push(...fresh);
        channelShortsState.hasMore = sessionRef.hasMore;
        const grid = document.getElementById('channel-shorts-grid');
        if (grid && fresh.length) appendChannelShortsCards(grid, fresh, channelShortsState.items.length - fresh.length);
      }
      preloadUpcomingShortThumbs();
      const activeVideo = document.getElementById('main-video');
      if (activeVideo && !activeVideo.paused && !activeVideo.ended) {
        maybeStartShortsPrefetchBatch();
      }
      syncShortsNavButtons();
    } catch (err) {
      console.warn('Shorts continuation failed:', err);
    } finally {
      if (shortsSession === sessionRef) {
        sessionRef.loadingMore = false;
        sessionRef.loadingPromise = null;
      }
    }
  })();

  return sessionRef.loadingPromise;
}

function showShortsFeedState({ loading = false, error = '' } = {}) {
  bindShortsGlobalListeners();
  document.body.classList.remove('mini-mode', 'rail-open', 'watching');
  document.body.classList.add('shorts-mode');
  const modal = document.getElementById('video-player-modal');
  const box = document.getElementById('iframe-container');
  if (!modal) return;
  modal.style.display = 'flex';
  if (box) box.classList.add('shorts-player');

  document.getElementById('shorts-feed-state')?.remove();
  const state = document.createElement('div');
  state.id = 'shorts-feed-state';
  state.className = 'shorts-feed-state';
  state.innerHTML = `
    <button type="button" id="shorts-feed-back" class="shorts-back-btn" title="Back (Esc)" aria-label="Close Shorts">←</button>
    <div class="shorts-feed-box">
      ${loading
        ? '<div class="shorts-feed-spinner" aria-label="Loading Shorts"></div><p>Loading Shorts...</p>'
        : `<p>${shEsc(error || 'Could not load Shorts feed.')}</p><button type="button" id="shorts-retry-btn" class="shorts-retry-btn">Retry</button>`}
    </div>`;
  modal.appendChild(state);

  state.querySelector('#shorts-feed-back')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (typeof closePlayer === 'function') closePlayer();
  });
  state.querySelector('#shorts-retry-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    openShortsFeed();
  });
}

async function openShortsFeed() {
  if (typeof playerOpen === 'function' && playerOpen()) {
    if (typeof closePlayer === 'function') closePlayer();
  }
  document.querySelector('.brack')?.classList.remove('active');
  document.body.classList.remove('rail-open');
  const reqToken = ++shortsFeedReqToken;
  showShortsFeedState({ loading: true });

  try {
    const res = await window.api.getShortsFeed();
    if (reqToken !== shortsFeedReqToken || !isShortsMode()) return;
    const items = Array.isArray(res?.items) ? res.items : [];
    if (items.length === 0) {
      showShortsFeedState({ error: 'No Shorts available right now.' });
      return;
    }
    openShortsSession({
      items,
      index: 0,
      feedId: res.feedId || null,
      feedType: 'feed',
      hasMore: Boolean(res.hasMore),
    });
  } catch (err) {
    console.error('Shorts feed load failed:', err);
    if (reqToken !== shortsFeedReqToken || !isShortsMode()) return;
    showShortsFeedState({ error: 'Could not load Shorts feed. Check your connection and try again.' });
  }
}

function navigateShort(delta) {
  if (!isShortsMode() || !shortsSession) return;
  const nextIdx = shortsSession.index + delta;
  if (nextIdx < 0 || nextIdx >= shortsSession.items.length) return;
  shortsLastNavDelta = delta;
  shortsCurrentWasVisited = delta < 0 || nextIdx <= shortsMaxVisitedIndex;
  if (nextIdx > shortsMaxVisitedIndex) shortsMaxVisitedIndex = nextIdx;
  shortsSession.index = nextIdx;
  closeShortsCommentsDrawer();
  shortsMoreOpen = false;
  const morePop = document.getElementById('shorts-more-pop');
  if (morePop) morePop.hidden = true;
  playCurrentShort();
}

function syncShortsNavButtons() {
  const prev = document.getElementById('shorts-prev-btn');
  const next = document.getElementById('shorts-next-btn');
  if (!prev || !next || !shortsSession) return;
  prev.disabled = shortsSession.index <= 0;
  next.disabled = shortsSession.index >= shortsSession.items.length - 1 && !shortsSession.hasMore;
}

function setupShortsViewerUI(videoData) {
  bindShortsGlobalListeners();
  shortsCurrentDetails = null;
  shortsCommentsOpen = false;
  shortsMoreOpen = false;

  document.body.classList.remove('mini-mode', 'rail-open', 'watching');
  document.body.classList.add('shorts-mode');

  const box = document.getElementById('iframe-container');
  const modal = document.getElementById('video-player-modal');
  if (!box || !modal) return;
  box.classList.remove('mini-player', 'floating-player');
  box.classList.add('shorts-player');
  showShortsPoster(videoData);

  document.getElementById('shorts-chrome')?.remove();
  const chrome = document.createElement('div');
  chrome.id = 'shorts-chrome';
  chrome.className = 'shorts-chrome';
  chrome.innerHTML = `
    <button type="button" id="shorts-back-btn" class="shorts-back-btn" title="Back (Esc)" aria-label="Close Shorts">←</button>
    <div id="shorts-nav-btns" class="shorts-nav-btns">
      <button type="button" id="shorts-prev-btn" class="shorts-nav-btn" title="Previous Short (↑)" aria-label="Previous Short">
        <svg viewBox="0 0 24 24"><path d="M7.41 15.41 12 10.83l4.59 4.58L18 14l-6-6-6 6z"/></svg>
      </button>
      <button type="button" id="shorts-next-btn" class="shorts-nav-btn" title="Next Short (↓)" aria-label="Next Short">
        <svg viewBox="0 0 24 24"><path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg>
      </button>
    </div>
    <div id="shorts-comments-drawer" class="shorts-comments-drawer" hidden>
      <div class="shorts-cm-head">
        <span id="shorts-cm-title">Comments</span>
        <button type="button" id="shorts-cm-close" class="shorts-cm-close" aria-label="Close comments">×</button>
      </div>
      <div id="shorts-cm-list" class="shorts-cm-list"></div>
    </div>`;
  modal.appendChild(chrome);

  document.getElementById('shorts-actions-col')?.remove();
  const slot = document.getElementById('watch-player-slot');
  const actionsCol = document.createElement('div');
  actionsCol.id = 'shorts-actions-col';
  actionsCol.className = 'shorts-actions-col';
  actionsCol.innerHTML = `
    <button type="button" class="shorts-act-btn" id="shorts-like-btn" aria-label="Like" aria-pressed="false" title="Like">
      <span class="shorts-act-circle">
        <svg class="icon-outline" viewBox="0 0 24 24"><path d="M18.77 11h-4.23l1.52-4.94C16.38 5.03 15.54 4 14.38 4c-.58 0-1.14.24-1.52.65L7 11H3v10h4h1h9.43c1.06 0 1.98-.67 2.19-1.61l1.34-6C21.23 12.15 20.18 11 18.77 11zM7 20H4v-8h3v8zm12.98-6.83-1.34 6c-.1.48-.59.83-1.21.83H8v-8.61l5.6-6.06c.19-.21.48-.33.78-.33.54 0 .93.49.76 1.01l-1.52 4.94-.32 1.05h5.47c.72 0 1.29.66 1.21 1.17z"/></svg>
        <svg class="icon-fill" viewBox="0 0 24 24"><path d="M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z"/></svg>
      </span>
      <span class="shorts-act-lbl">Like</span>
    </button>
    <button type="button" class="shorts-act-btn" id="shorts-dislike-btn" aria-label="Dislike" aria-pressed="false" title="Dislike">
      <span class="shorts-act-circle">
        <svg class="icon-outline" viewBox="0 0 24 24"><path d="M17 4h-1H6.57C5.5 4 4.59 4.67 4.38 5.61l-1.34 6C2.77 12.85 3.82 14 5.23 14h4.23l-1.52 4.94C7.62 19.97 8.46 21 9.62 21c.58 0 1.14-.24 1.52-.65L17 14h4V4h-4zm-6.6 15.67c-.19.21-.48.33-.78.33-.54 0-.93-.49-.76-1.01l1.52-4.94.32-1.05H5.23c-.72 0-1.29-.66-1.21-1.17l1.34-6C5.46 5.35 5.95 5 6.57 5H16v8.61l-5.6 6.06zM20 13h-3V5h3v8z"/></svg>
        <svg class="icon-fill" viewBox="0 0 24 24"><path d="M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm4 0v12h4V3h-4z"/></svg>
      </span>
      <span class="shorts-act-lbl">Dislike</span>
    </button>
    <button type="button" class="shorts-act-btn" id="shorts-save-btn" aria-label="Save to playlist" title="Save">
      <span class="shorts-act-circle">
        <svg viewBox="0 0 24 24"><path d="M14 10H2v2h12v-2zm0-4H2v2h12V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM2 16h8v-2H2v2z"/></svg>
      </span>
      <span class="shorts-act-lbl" id="shorts-save-lbl">Save</span>
    </button>
    <button type="button" class="shorts-act-btn" id="shorts-cm-btn" aria-label="Comments" title="Comments">
      <span class="shorts-act-circle">
        <svg viewBox="0 0 24 24"><path d="M21 6h-2v9H6v2c0 .55.45 1 1 1h11l4 4V7c0-.55-.45-1-1-1zm-4 6V3c0-.55-.45-1-1-1H3c-.55 0-1 .45-1 1v14l4-4h10c.55 0 1-.45 1-1z"/></svg>
      </span>
      <span class="shorts-act-lbl">Comments</span>
    </button>
    <div class="shorts-more-wrap">
      <button type="button" class="shorts-act-btn" id="shorts-more-btn" aria-label="More options" title="More">
        <span class="shorts-act-circle">⋮</span>
        <span class="shorts-act-lbl">More</span>
      </button>
      <div id="shorts-more-pop" class="shorts-more-pop" hidden>
        <button type="button" id="shorts-more-endmode" class="shorts-more-row"></button>
        <button type="button" id="shorts-more-reload" class="shorts-more-row">Reload Short</button>
      </div>
    </div>`;
  if (slot) slot.appendChild(actionsCol);

  box.querySelector('.shorts-overlay')?.remove();
  const overlay = document.createElement('div');
  overlay.className = 'shorts-overlay';
  const chAv = videoData.channelLogo || '';
  overlay.innerHTML = `
    <div class="shorts-top-bar">
      <button type="button" id="shorts-mute-btn" class="shorts-pill-btn" title="Mute / Unmute (M)" aria-label="Mute or unmute"></button>
      <button type="button" id="shorts-end-mode-btn" class="shorts-pill-btn shorts-mode-pill" title="Toggle Loop / Auto-next"></button>
    </div>
    <div class="shorts-bottom-meta">
      <div class="shorts-chan-line">
        <img id="shorts-chan-av" class="shorts-chan-av" src="${shEsc(chAv)}" alt="" ${chAv ? '' : 'hidden'}>
        <span id="shorts-chan-name" class="shorts-chan-name">${shEsc(videoData.channel || '')}</span>
        <button type="button" id="shorts-sub-btn" class="shorts-sub-btn" hidden></button>
      </div>
      <div id="shorts-title" class="shorts-title">${shEsc(videoData.title || '')}</div>
      <div id="shorts-desc" class="shorts-desc"></div>
    </div>
    <div id="shorts-progress" class="shorts-progress" role="slider" aria-label="Seek Short">
      <div class="shorts-progress-track"><div id="shorts-progress-fill" class="shorts-progress-fill"></div></div>
    </div>`;
  box.appendChild(overlay);

  chrome.querySelector('#shorts-back-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    if (typeof closePlayer === 'function') closePlayer();
  });
  chrome.querySelector('#shorts-prev-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    navigateShort(-1);
  });
  chrome.querySelector('#shorts-next-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    navigateShort(1);
  });
  chrome.querySelector('#shorts-cm-close').addEventListener('click', (e) => {
    e.stopPropagation();
    closeShortsCommentsDrawer();
  });

  actionsCol.querySelector('#shorts-like-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    handleShortsVote('like', videoData);
  });
  actionsCol.querySelector('#shorts-dislike-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    handleShortsVote('dislike', videoData);
  });
  actionsCol.querySelector('#shorts-save-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    const saveBtn = actionsCol.querySelector('#shorts-save-btn');
    const videoEl = document.getElementById('main-video');
    const elDur = Number.isFinite(videoEl?.duration) && videoEl.duration > 0 ? Math.floor(videoEl.duration) : 0;
    const d = shortsCurrentDetails || {};
    if (typeof openSavePlaylistPopup === 'function') {
      openSavePlaylistPopup({
        id: videoData.id,
        title: d.title || videoData.title || '',
        channelName: d.channel || videoData.channel || '',
        channelId: d.channelId || videoData.channelId || '',
        thumbnail: videoData.thumbnail || '',
        duration: elDur || Number(videoData.durationSeconds) || 0,
      }, saveBtn);
    }
  });
  actionsCol.querySelector('#shorts-cm-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleShortsComments(videoData.id);
  });
  actionsCol.querySelector('#shorts-more-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    shortsMoreOpen = !shortsMoreOpen;
    const pop = document.getElementById('shorts-more-pop');
    if (pop) pop.hidden = !shortsMoreOpen;
  });
  actionsCol.querySelector('#shorts-more-endmode').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleShortsEndMode();
    shortsMoreOpen = false;
    document.getElementById('shorts-more-pop').hidden = true;
  });
  actionsCol.querySelector('#shorts-more-reload').addEventListener('click', (e) => {
    e.stopPropagation();
    shortsMoreOpen = false;
    document.getElementById('shorts-more-pop').hidden = true;
    if (typeof reloadCurrentVideo === 'function') reloadCurrentVideo(false);
  });

  overlay.querySelector('#shorts-mute-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleShortsMute();
  });
  overlay.querySelector('#shorts-end-mode-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleShortsEndMode();
  });

  const prog = overlay.querySelector('#shorts-progress');
  let dragging = false;
  const seekAt = (e) => {
    const v = document.getElementById('main-video');
    if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
    const r = prog.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    v.currentTime = frac * v.duration;
    syncShortsProgress();
  };
  prog.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    dragging = true;
    prog.setPointerCapture(e.pointerId);
    seekAt(e);
  });
  prog.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    e.stopPropagation();
    seekAt(e);
  });
  prog.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    e.stopPropagation();
    dragging = false;
  });

  const cmList = chrome.querySelector('#shorts-cm-list');
  cmList.addEventListener('scroll', () => {
    if (cmList.scrollTop + cmList.clientHeight >= cmList.scrollHeight - 120) {
      loadMoreShortsComments();
    }
  });

  syncShortsVoteUI(videoData.id);
  syncShortsSaveUI(videoData.id);
  syncShortsMuteUI();
  syncShortsEndModeUI();
  syncShortsNavButtons();
  loadShortsMetadata(videoData);
}

async function loadShortsMetadata(videoData) {
  const myToken = ++shortsMetaToken;
  try {
    const data = await window.api.watchInfo(videoData.id);
    if (myToken !== shortsMetaToken || !isShortsMode() || currentVideoData?.id !== videoData.id) return;
    if (!data?.details) return;
    const d = data.details;
    shortsCurrentDetails = d;
    if (d.channelId && videoData) videoData.channelId = d.channelId;
    if (d.channel && videoData) videoData.channel = d.channel;
    if (d.title && videoData) videoData.title = d.title;

    const avEl = document.getElementById('shorts-chan-av');
    const nameEl = document.getElementById('shorts-chan-name');
    const titleEl = document.getElementById('shorts-title');
    const descEl = document.getElementById('shorts-desc');
    const subBtn = document.getElementById('shorts-sub-btn');

    if (avEl && (d.avatar || videoData.channelLogo)) {
      avEl.src = d.avatar || videoData.channelLogo;
      avEl.hidden = false;
    }
    if (nameEl) nameEl.textContent = d.channel || videoData.channel || '';
    if (titleEl) titleEl.textContent = d.title || videoData.title || '';
    if (descEl) {
      const oneLine = String(d.description || '').replace(/\s+/g, ' ').trim();
      descEl.textContent = oneLine;
      descEl.hidden = !oneLine;
    }

    if (subBtn && d.channelId && typeof isSubscribed === 'function') {
      const ch = { id: d.channelId, name: d.channel || '', avatar: d.avatar || videoData.channelLogo || '' };
      const paint = () => {
        const on = isSubscribed(ch.id);
        subBtn.textContent = on ? 'Subscribed' : 'Subscribe';
        subBtn.classList.toggle('subscribed', on);
        subBtn.setAttribute('aria-pressed', String(on));
      };
      subBtn.hidden = false;
      paint();
      subBtn.onclick = (e) => {
        e.stopPropagation();
        if (typeof toggleSubscription === 'function') toggleSubscription(ch);
        paint();
      };
    }
  } catch (err) {
    console.warn('Shorts metadata load failed:', err);
  }
}

function handleShortsVote(kind, videoData) {
  if (!videoData?.id) return;
  const d = shortsCurrentDetails || {};
  const vEl = document.getElementById('main-video');
  const dur = Number.isFinite(vEl?.duration) && vEl.duration > 0 ? Math.floor(vEl.duration) : 0;
  if (kind === 'like' && typeof toggleLikeVideo === 'function') {
    toggleLikeVideo({
      id: videoData.id,
      title: d.title || videoData.title || '',
      channelName: d.channel || videoData.channel || '',
      channelId: d.channelId || videoData.channelId || '',
      thumbnail: videoData.thumbnail || '',
      duration: dur || Number(videoData.durationSeconds) || 0,
    });
  } else if (kind === 'dislike' && typeof toggleDislikeVideo === 'function') {
    toggleDislikeVideo(videoData.id);
  }
  syncShortsVoteUI(videoData.id);
}

function syncShortsVoteUI(videoId) {
  const likeBtn = document.getElementById('shorts-like-btn');
  const dislikeBtn = document.getElementById('shorts-dislike-btn');
  if (!likeBtn || !dislikeBtn) return;
  const liked = typeof isVideoLiked === 'function' ? isVideoLiked(videoId) : false;
  const disliked = typeof isVideoDisliked === 'function' ? isVideoDisliked(videoId) : false;
  likeBtn.classList.toggle('liked', liked);
  likeBtn.setAttribute('aria-pressed', String(liked));
  dislikeBtn.classList.toggle('disliked', disliked);
  dislikeBtn.setAttribute('aria-pressed', String(disliked));
}

function syncShortsSaveUI(videoId) {
  const lbl = document.getElementById('shorts-save-lbl');
  const btn = document.getElementById('shorts-save-btn');
  if (!lbl || !btn) return;
  const saved = typeof isVideoInAnyPlaylist === 'function' && isVideoInAnyPlaylist(videoId);
  lbl.textContent = saved ? 'Saved' : 'Save';
  btn.classList.toggle('saved', saved);
}

function toggleShortsMute() {
  const nextMuted = !getShortsMuted();
  setShortsMuted(nextMuted);
  const v = document.getElementById('main-video');
  if (v) v.muted = nextMuted;
  syncShortsMuteUI();
}

function syncShortsMuteUI() {
  const btn = document.getElementById('shorts-mute-btn');
  if (!btn) return;
  const muted = getShortsMuted();
  btn.innerHTML = muted
    ? '<svg viewBox="0 0 24 24"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>';
  btn.setAttribute('aria-pressed', String(muted));
}

function toggleShortsEndMode() {
  const next = getShortsEndMode() === 'loop' ? 'auto-next' : 'loop';
  setShortsEndMode(next);
  syncShortsEndModeUI();
}

function syncShortsEndModeUI() {
  const mode = getShortsEndMode();
  const label = mode === 'auto-next' ? 'Auto-next' : 'Loop';
  const pill = document.getElementById('shorts-end-mode-btn');
  if (pill) {
    pill.textContent = label;
    pill.classList.toggle('active', mode === 'auto-next');
  }
  const row = document.getElementById('shorts-more-endmode');
  if (row) row.textContent = `On end: ${label} (click to switch)`;
}

function syncShortsProgress() {
  const fill = document.getElementById('shorts-progress-fill');
  const v = document.getElementById('main-video');
  if (!fill || !v) return;
  const pct = Number.isFinite(v.duration) && v.duration > 0 ? Math.min(100, Math.max(0, (v.currentTime / v.duration) * 100)) : 0;
  fill.style.width = `${pct}%`;
}

function attachShortsVideoHooks(videoEl, expectedToken, videoId = null) {
  if (!videoEl || !isShortsMode()) return;
  videoEl.muted = getShortsMuted();
  syncShortsMuteUI();
  videoEl.addEventListener('timeupdate', syncShortsProgress);
  videoEl.addEventListener('durationchange', syncShortsProgress);
  videoEl.addEventListener('playing', () => {
    shortsUserPaused = false;
    maybeStartShortsPrefetchBatch();
  });
  videoEl.addEventListener('pause', () => {
    if (videoEl.isConnected && !videoEl.ended) {
      shortsUserPaused = true;
      stopShortsStreamPrefetch();
    }
  });
  revealShortsPosterOnFirstFrame(videoEl, expectedToken, videoId);
}

async function handleShortEnded(token) {
  if (!isShortsMode()) return;
  if (typeof playToken !== 'undefined' && token !== playToken) return;
  const v = document.getElementById('main-video');
  if (getShortsEndMode() === 'auto-next') {
    if (shortsSession) {
      if (shortsSession.index >= shortsSession.items.length - 1 && shortsSession.hasMore) {
        await maybeLoadMoreShorts();
      }
      if (isShortsMode() && shortsSession && shortsSession.index < shortsSession.items.length - 1) {
        navigateShort(1);
      }
    }
    return;
  }
  if (v) {
    v.currentTime = 0;
    v.play().catch(() => {});
  }
}

async function toggleShortsComments(videoId) {
  const drawer = document.getElementById('shorts-comments-drawer');
  if (!drawer) return;
  shortsCommentsOpen = !shortsCommentsOpen;
  drawer.hidden = !shortsCommentsOpen;
  if (!shortsCommentsOpen) return;

  const list = document.getElementById('shorts-cm-list');
  const titleEl = document.getElementById('shorts-cm-title');
  if (!list || list.dataset.loadedFor === videoId) return;

  list.dataset.loadedFor = videoId;
  list.innerHTML = '<p class="shorts-cm-status">Loading comments...</p>';
  shortsCommentsLoading = true;
  shortsCommentsHasMore = false;
  const myToken = shortsMetaToken;

  try {
    const com = await window.api.commentsOpen(videoId);
    if (myToken !== shortsMetaToken || !drawer.isConnected) return;
    if (!com || com.error) {
      list.innerHTML = '<p class="shorts-cm-status">Comments are unavailable.</p>';
      return;
    }
    if (titleEl) titleEl.textContent = com.total ? `${com.total} Comments` : 'Comments';
    shortsCommentsHasMore = Boolean(com.hasMore);
    const items = com.items || [];
    if (items.length === 0) {
      list.innerHTML = '<p class="shorts-cm-status">No comments yet.</p>';
      return;
    }
    list.innerHTML = items.map((c) => (typeof commentHTML === 'function' ? commentHTML(c) : `<div>${shEsc(c.text)}</div>`)).join('');
  } catch (err) {
    console.warn('Shorts comments open failed:', err);
    list.innerHTML = '<p class="shorts-cm-status">Could not load comments.</p>';
  } finally {
    shortsCommentsLoading = false;
  }
}

async function loadMoreShortsComments() {
  if (shortsCommentsLoading || !shortsCommentsHasMore) return;
  const list = document.getElementById('shorts-cm-list');
  if (!list) return;
  shortsCommentsLoading = true;
  const myToken = shortsMetaToken;
  try {
    const r = await window.api.commentsMore();
    if (myToken !== shortsMetaToken || !list.isConnected) return;
    shortsCommentsHasMore = Boolean(r?.hasMore);
    const html = (r?.items || []).map((c) => (typeof commentHTML === 'function' ? commentHTML(c) : `<div>${shEsc(c.text)}</div>`)).join('');
    if (html) list.insertAdjacentHTML('beforeend', html);
  } catch (err) {
    console.warn('Shorts comments more failed:', err);
    shortsCommentsHasMore = false;
  } finally {
    shortsCommentsLoading = false;
  }
}

function closeShortsCommentsDrawer() {
  shortsCommentsOpen = false;
  const drawer = document.getElementById('shorts-comments-drawer');
  if (drawer) drawer.hidden = true;
}

function cleanupShortsMode(keepSession = false) {
  shortsMetaToken++;
  shortsFeedReqToken++;
  stopShortsStreamPrefetch();
  clearShortsPosterTimers();
  shortsCurrentDetails = null;
  shortsCommentsOpen = false;
  shortsCommentsLoading = false;
  shortsCommentsHasMore = false;
  shortsMoreOpen = false;
  if (!keepSession) {
    shortsSession = null;
    shortsTimingRun = null;
    shortsInitialBatchStarted = false;
    shortsMaxVisitedIndex = 0;
    shortsLastNavDelta = 0;
    shortsCurrentWasVisited = false;
    shortsUserPaused = false;
    shortsStreamCache.clear();
    shortsFetchedIds.clear();
    shortsThumbPool.clear();
  }
  document.body.classList.remove('shorts-mode');
  const box = document.getElementById('iframe-container');
  box?.classList.remove('shorts-player', 'shorts-waiting');
  box?.querySelector('.shorts-overlay')?.remove();
  document.getElementById('shorts-poster')?.remove();
  document.getElementById('shorts-ambient-bg')?.remove();
  document.getElementById('shorts-chrome')?.remove();
  document.getElementById('shorts-actions-col')?.remove();
  document.getElementById('shorts-feed-state')?.remove();
}

function bindShortsGlobalListeners() {
  if (shortsGlobalBound) return;
  shortsGlobalBound = true;

  document.getElementById('sidebar-shorts-btn')?.addEventListener('click', openShortsFeed);
  document.getElementById('mobile-shorts-btn')?.addEventListener('click', openShortsFeed);

  document.addEventListener('keydown', (e) => {
    if (!isShortsMode()) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName)) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (shortsCommentsOpen) { closeShortsCommentsDrawer(); return; }
      if (shortsMoreOpen) {
        shortsMoreOpen = false;
        const pop = document.getElementById('shorts-more-pop');
        if (pop) pop.hidden = true;
        return;
      }
      if (typeof closePlayer === 'function') closePlayer();
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      navigateShort(-1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      navigateShort(1);
    } else if (e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      const v = document.getElementById('main-video');
      if (v && typeof togglePlayPause === 'function') {
        const wasPaused = v.paused;
        togglePlayPause(v);
        if (typeof flashPlayPause === 'function') flashPlayPause(!wasPaused);
      }
    } else if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      e.stopPropagation();
      toggleShortsMute();
    }
  }, true);

  const modal = document.getElementById('video-player-modal');
  if (modal) {
    modal.addEventListener('wheel', (e) => {
      if (!isShortsMode()) return;
      if (e.target.closest('#shorts-comments-drawer, #shorts-more-pop')) return;
      if (Math.abs(e.deltaY) < 15) return;
      const now = Date.now();
      if (now - shortsLastWheelAt < 600) return;
      shortsLastWheelAt = now;
      navigateShort(e.deltaY > 0 ? 1 : -1);
    }, { passive: true });

    modal.addEventListener('touchstart', (e) => {
      if (!isShortsMode() || e.touches.length !== 1) return;
      if (e.target.closest('#shorts-comments-drawer, #shorts-progress, button')) return;
      shortsTouchStart = { y: e.touches[0].clientY, x: e.touches[0].clientX };
    }, { passive: true });

    modal.addEventListener('touchend', (e) => {
      if (!isShortsMode() || !shortsTouchStart || e.changedTouches.length !== 1) return;
      const dy = e.changedTouches[0].clientY - shortsTouchStart.y;
      const dx = e.changedTouches[0].clientX - shortsTouchStart.x;
      shortsTouchStart = null;
      if (Math.abs(dy) >= 60 && Math.abs(dy) > Math.abs(dx)) {
        navigateShort(dy < 0 ? 1 : -1);
      }
    }, { passive: true });

    modal.addEventListener('click', (e) => {
      if (!isShortsMode()) return;
      if (shortsMoreOpen && !e.target.closest('.shorts-more-wrap')) {
        shortsMoreOpen = false;
        const pop = document.getElementById('shorts-more-pop');
        if (pop) pop.hidden = true;
      }
    });
  }
}

document.addEventListener('DOMContentLoaded', bindShortsGlobalListeners);
