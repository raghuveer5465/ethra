const HISTORY_KEY = 'mytube_history';
const HISTORY_PAUSED_KEY = 'mytube_history_paused';
const HISTORY_LIMIT = 500;
const LIST_CHUNK = 30;

let listObserver = null;
let listFiltered = [];
let listRenderedCount = 0;
let listLastDay = null;
let listCurrentEl = null;
let historyMapCache = null;
let resumeToastTimer = null;

function invalidateHistoryMapCache() {
  historyMapCache = null;
}

function getHistoryMap() {
  if (!historyMapCache) {
    historyMapCache = new Map();
    for (const item of getHistory()) {
      if (item?.id && !historyMapCache.has(item.id)) {
        historyMapCache.set(item.id, item);
      }
    }
  }
  return historyMapCache;
}

function getHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY));
    return Array.isArray(raw) ? raw : [];
  } catch (e) {
    console.error('getHistory failed:', e);
    return [];
  }
}

function saveHistory(items) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, HISTORY_LIMIT)));
    invalidateHistoryMapCache();
  } catch (e) {
    console.error('saveHistory failed:', e);
  }
}

function isHistoryPaused() {
  try {
    return localStorage.getItem(HISTORY_PAUSED_KEY) === 'true';
  } catch (e) {
    console.error('isHistoryPaused failed:', e);
    return false;
  }
}

function setHistoryPaused(paused) {
  try {
    localStorage.setItem(HISTORY_PAUSED_KEY, paused ? 'true' : 'false');
  } catch (e) {
    console.error('setHistoryPaused failed:', e);
  }
}

function recordWatchHistory(videoData, videoEl) {
  if (isHistoryPaused() || !videoData?.id) return;
  const list = getHistory();
  const prev = list.find((item) => item.id === videoData.id);
  const elDur = Number.isFinite(videoEl?.duration) && videoEl.duration > 0 ? Math.floor(videoEl.duration) : 0;
  const duration = elDur || Number(videoData.durationSeconds) || prev?.duration || 0;
  const position = Number.isFinite(videoEl?.currentTime) ? Math.max(0, Math.floor(videoEl.currentTime)) : 0;
  const entry = {
    id: videoData.id,
    title: videoData.title || prev?.title || '',
    channelName: videoData.channel || prev?.channelName || '',
    channelId: videoData.channelId || prev?.channelId || '',
    thumbnail: videoData.thumbnail || prev?.thumbnail || `https://i.ytimg.com/vi/${encodeURIComponent(videoData.id)}/hqdefault.jpg`,
    duration,
    watchedAt: Date.now(),
    position,
    ...(videoData.isShort ? { isShort: true } : {}),
  };
  const next = [entry, ...list.filter((item) => item.id !== videoData.id)].slice(0, HISTORY_LIMIT);
  saveHistory(next);
  refreshCardProgressBars(videoData.id);
}

function updateHistoryPosition(videoId, currentTime, videoDuration) {
  if (isHistoryPaused() || !videoId || !Number.isFinite(currentTime)) return;
  const list = getHistory();
  const idx = list.findIndex((item) => item.id === videoId);
  if (idx === -1) return;
  list[idx].position = Math.max(0, Math.floor(currentTime));
  if (Number.isFinite(videoDuration) && videoDuration > 0 && !list[idx].duration) {
    list[idx].duration = Math.floor(videoDuration);
  }
  saveHistory(list);
  refreshCardProgressBars(videoId);
}

function clearHistoryPosition(videoId) {
  if (!videoId) return;
  const list = getHistory();
  const idx = list.findIndex((item) => item.id === videoId);
  if (idx === -1) return;
  list[idx].position = 0;
  saveHistory(list);
  refreshCardProgressBars(videoId);
}

function getResumePosition(videoId, fallbackDuration = 0) {
  if (typeof getSetting === 'function' && getSetting('resumePlayback') === false) return 0;
  if (isHistoryPaused() || !videoId) return 0;
  const entry = getHistoryMap().get(videoId);
  if (!entry) return 0;
  const pos = Number(entry.position) || 0;
  const dur = Number(entry.duration) || Number(fallbackDuration) || 0;
  if (pos <= 10 || dur <= 0) return 0;
  if (pos >= dur - 15 || pos >= dur * 0.95) return 0;
  return Math.floor(pos);
}

function getHistoryProgressPercent(videoId, fallbackDuration = 0) {
  if (!videoId) return 0;
  const entry = getHistoryMap().get(videoId);
  if (!entry) return 0;
  const pos = Number(entry.position) || 0;
  const dur = Number(entry.duration) || Number(fallbackDuration) || 0;
  if (pos <= 0 || dur <= 0) return 0;
  if (pos >= dur - 15 || pos >= dur * 0.95) return 100;
  return Math.min(100, Math.max(2, Math.round((pos / dur) * 100)));
}

function applyThumbnailProgressBar(thumbContainer, videoId, fallbackDuration = 0) {
  if (!thumbContainer || !videoId) return;
  thumbContainer.dataset.progressVid = videoId;
  if (fallbackDuration > 0) thumbContainer.dataset.progressDur = String(fallbackDuration);
  thumbContainer.querySelector('.history-progress')?.remove();
  const pct = getHistoryProgressPercent(videoId, fallbackDuration);
  if (pct <= 0) return;
  const bar = document.createElement('div');
  bar.className = 'history-progress';
  const fill = document.createElement('div');
  fill.className = 'history-progress-fill';
  fill.style.width = `${pct}%`;
  bar.appendChild(fill);
  thumbContainer.appendChild(bar);
}

function refreshCardProgressBars(videoId = null) {
  const nodes = document.querySelectorAll('[data-progress-vid]');
  for (const el of nodes) {
    if (videoId && el.dataset.progressVid !== videoId) continue;
    const dur = Number(el.dataset.progressDur) || 0;
    applyThumbnailProgressBar(el, el.dataset.progressVid, dur);
  }
}

function clearResumeNotice() {
  if (resumeToastTimer) {
    clearTimeout(resumeToastTimer);
    resumeToastTimer = null;
  }
  document.getElementById('iframe-container')?.querySelector('.resume-toast')?.remove();
}

function showResumeNotice(seconds, videoId) {
  const box = document.getElementById('iframe-container');
  if (!box || !Number.isFinite(seconds) || seconds <= 10) return;
  clearResumeNotice();

  const wrap = document.createElement('div');
  wrap.className = 'resume-toast';

  const label = document.createElement('span');
  label.textContent = `Resuming from ${formatDuration(Math.floor(seconds))}`;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'resume-start-over';
  btn.textContent = 'Start over';
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    clearResumeNotice();
    clearHistoryPosition(videoId);
    const v = document.getElementById('main-video');
    if (v) {
      v.currentTime = 0;
      v.play().catch(() => {});
    }
  });

  wrap.append(label, btn);
  box.appendChild(wrap);
  resumeToastTimer = setTimeout(clearResumeNotice, 5000);
}

function removeHistoryItem(videoId) {
  const next = getHistory().filter((item) => item.id !== videoId);
  saveHistory(next);
  refreshCardProgressBars(videoId);
}

function clearAllHistory() {
  saveHistory([]);
  refreshCardProgressBars();
}

function formatHistoryDay(ts) {
  const d = new Date(ts);
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 86400000;
  if (dayStart === todayStart) return 'Today';
  if (dayStart === yesterdayStart) return 'Yesterday';
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString('en-GB', sameYear
    ? { day: 'numeric', month: 'long' }
    : { day: 'numeric', month: 'long', year: 'numeric' });
}

function formatRelativeTime(ts) {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} ${mins === 1 ? 'minute' : 'minutes'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ${hrs === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`;
  return formatHistoryDay(ts);
}

function createVideoListCard(entry, config, onRemove) {
  const card = document.createElement('div');
  card.className = 'history-item-card';

  const vid = encodeURIComponent(entry.id);
  const fallbackThumb = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
  const durBadge = entry.duration > 0 ? `<span class="duration-badge">${formatDuration(entry.duration)}</span>` : '';
  const histPct = config.showProgress
    ? getHistoryProgressPercent(entry.id, entry.duration)
    : getHistoryProgressPercent(entry.id, entry.duration);
  const progressHtml = histPct > 0
    ? `<div class="history-progress"><div class="history-progress-fill" style="width:${histPct}%"></div></div>`
    : '';
  const rel = formatRelativeTime(entry[config.dateField]);
  const timeText = rel ? `• ${config.datePrefix || ''}${rel}` : '';
  const removeLabel = config.removeTitle || 'Remove';

  card.innerHTML = `
    <div class="thumbnail-container history-thumb-wrap" data-progress-vid="${escapeHTML(entry.id)}" data-progress-dur="${Number(entry.duration) || 0}">
      <img class="card-thumb" loading="lazy" src="${escapeHTML(entry.thumbnail || fallbackThumb)}" alt="Thumbnail" draggable="false">
      ${durBadge}
      ${progressHtml}
    </div>
    <div class="history-item-body">
      <div class="history-item-top">
        <h3 class="video-title">${escapeHTML(entry.title || 'Untitled video')}</h3>
        <button type="button" class="history-remove-btn" title="${escapeHTML(removeLabel)}" aria-label="${escapeHTML(removeLabel)}">✕</button>
      </div>
      <div class="history-meta">
        <p class="channel-name">${escapeHTML(entry.channelName || '')}</p>
        ${timeText ? `<span class="history-rel-time">${escapeHTML(timeText)}</span>` : ''}
      </div>
    </div>`;

  const img = card.querySelector('.card-thumb');
  img.addEventListener('error', () => {
    if (img.src !== fallbackThumb) img.src = fallbackThumb;
  });

  if (entry.channelId) {
    const chEl = card.querySelector('.channel-name');
    chEl.style.cursor = 'pointer';
    chEl.addEventListener('click', (e) => {
      e.stopPropagation();
      openChannel({ id: entry.channelId, name: entry.channelName, logo: '' });
    });
  }

  const removeBtn = card.querySelector('.history-remove-btn');
  removeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    onRemove(entry.id, card);
  });

  card.addEventListener('click', () => {
    playVideo({
      id: entry.id,
      title: entry.title,
      channel: entry.channelName,
      channelId: entry.channelId || '',
      channelLogo: '',
      thumbnail: entry.thumbnail || fallbackThumb,
      durationSeconds: entry.duration || 0,
      isLive: false,
    });
  });

  return card;
}

function appendVideoListChunk(container, config, onRemove) {
  if (!container.isConnected) return;
  const end = Math.min(listFiltered.length, listRenderedCount + LIST_CHUNK);
  for (let i = listRenderedCount; i < end; i++) {
    const entry = listFiltered[i];
    if (config.groupByDay) {
      const dayLabel = formatHistoryDay(entry[config.dateField]);
      if (dayLabel !== listLastDay || !listCurrentEl) {
        listLastDay = dayLabel;
        const h = document.createElement('h3');
        h.className = 'history-day-heading';
        h.textContent = dayLabel;
        const listEl = document.createElement('div');
        listEl.className = 'history-list';
        container.append(h, listEl);
        listCurrentEl = listEl;
      }
    } else if (!listCurrentEl) {
      const listEl = document.createElement('div');
      listEl.className = 'history-list';
      container.appendChild(listEl);
      listCurrentEl = listEl;
    }
    listCurrentEl.appendChild(createVideoListCard(entry, config, onRemove));
  }
  listRenderedCount = end;
}

function updateListCount(pageEl, config, total) {
  if (!config.showCount) return;
  const el = pageEl.querySelector('#list-count');
  if (el) el.textContent = `${total} ${total === 1 ? 'video' : 'videos'}`;
}

function renderVideoListItems(pageEl, config, query = '') {
  if (listObserver) {
    listObserver.disconnect();
    listObserver = null;
  }
  const itemsWrap = pageEl.querySelector('#history-items');
  itemsWrap.innerHTML = '';
  const all = config.getItems();
  updateListCount(pageEl, config, all.length);

  const q = query.trim().toLowerCase();
  listFiltered = q
    ? all.filter((item) =>
        (item.title || '').toLowerCase().includes(q) ||
        (item.channelName || '').toLowerCase().includes(q))
    : all;
  listRenderedCount = 0;
  listLastDay = null;
  listCurrentEl = null;

  if (listFiltered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = all.length === 0 ? config.emptyText : config.emptySearchText;
    itemsWrap.appendChild(empty);
    return;
  }

  const removeHandler = (id, cardEl) => {
    config.onRemoveItem(id);
    listFiltered = listFiltered.filter((x) => x.id !== id);
    updateListCount(pageEl, config, config.getItems().length);
    const parentList = cardEl.parentElement;
    cardEl.remove();
    if (parentList && parentList.children.length === 0) {
      const heading = parentList.previousElementSibling;
      if (heading?.classList.contains('history-day-heading')) heading.remove();
      parentList.remove();
      if (parentList === listCurrentEl) listCurrentEl = null;
    }
    listRenderedCount = Math.max(0, listRenderedCount - 1);
    if (itemsWrap.querySelectorAll('.history-item-card').length === 0) {
      renderVideoListItems(pageEl, config, pageEl.querySelector('#history-search').value);
    }
  };

  appendVideoListChunk(itemsWrap, config, removeHandler);

  if (listRenderedCount < listFiltered.length) {
    const sentinel = document.createElement('div');
    sentinel.id = 'history-sentinel';
    itemsWrap.appendChild(sentinel);
    listObserver = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      if (!pageEl.isConnected) {
        listObserver?.disconnect();
        return;
      }
      sentinel.remove();
      appendVideoListChunk(itemsWrap, config, removeHandler);
      if (listRenderedCount < listFiltered.length) {
        itemsWrap.appendChild(sentinel);
      } else {
        listObserver?.disconnect();
        listObserver = null;
      }
    }, { root: gridCards, rootMargin: '300px' });
    listObserver.observe(sentinel);
  }
}

function renderVideoListPage(config) {
  if (typeof dismissWatchToMini === 'function') dismissWatchToMini();
  else if (playerOpen()) closePlayer();
  isSearchActive = true;
  limitPopupShown = false;
  feedExhausted = true;
  channelMode = null;
  channelPageEl = null;

  document.querySelector('.search-form').classList.remove('highlight-active');
  document.querySelector('.mobile-search-trigger').classList.remove('highlight-active');
  document.querySelector('.brack').classList.remove('active');
  topNav.classList.remove('nav-hidden');
  bottomNav.classList.remove('nav-hidden');

  gridCards.scrollTop = 0;
  gridCards.innerHTML = '';
  displayVideo.clear();

  const page = document.createElement('section');
  page.className = 'history-page';
  page.id = config.pageId;
  page.innerHTML = `
    <div class="history-header">
      <h1 class="history-title">${escapeHTML(config.title)}</h1>
      ${config.showCount ? '<p class="history-count" id="list-count"></p>' : ''}
      <div class="history-toolbar">
        <div class="history-search-wrap">
          <i class="uil uil-search"></i>
          <input type="search" id="history-search" class="history-search" placeholder="${escapeHTML(config.searchPlaceholder)}" aria-label="${escapeHTML(config.searchPlaceholder)}">
        </div>
        ${config.allowPause ? '<button type="button" id="history-pause-btn" class="history-ctrl-btn"></button>' : ''}
        ${config.allowClear ? `
          <button type="button" id="history-clear-btn" class="history-ctrl-btn danger">Clear all watch history</button>
          <div id="history-clear-confirm" class="history-confirm" hidden>
            <span>Clear all?</span>
            <button type="button" class="history-confirm-yes" id="history-clear-yes">Confirm</button>
            <button type="button" class="history-confirm-no" id="history-clear-no">Cancel</button>
          </div>` : ''}
      </div>
    </div>
    <div id="history-items"></div>`;

  gridCards.appendChild(page);

  const searchEl = page.querySelector('#history-search');
  if (config.allowPause) {
    const pauseBtn = page.querySelector('#history-pause-btn');
    const paintPauseBtn = () => {
      const paused = isHistoryPaused();
      pauseBtn.classList.toggle('paused', paused);
      pauseBtn.textContent = paused ? 'Resume watch history' : 'Pause watch history';
      pauseBtn.setAttribute('aria-pressed', String(paused));
    };
    paintPauseBtn();
    pauseBtn.addEventListener('click', () => {
      setHistoryPaused(!isHistoryPaused());
      paintPauseBtn();
    });
  }

  if (config.allowClear) {
    const clearBtn = page.querySelector('#history-clear-btn');
    const confirmBox = page.querySelector('#history-clear-confirm');
    clearBtn.addEventListener('click', () => {
      confirmBox.hidden = false;
      clearBtn.hidden = true;
    });
    page.querySelector('#history-clear-no').addEventListener('click', () => {
      confirmBox.hidden = true;
      clearBtn.hidden = false;
    });
    page.querySelector('#history-clear-yes').addEventListener('click', () => {
      config.onClearAll();
      confirmBox.hidden = true;
      clearBtn.hidden = false;
      renderVideoListItems(page, config, searchEl.value);
    });
  }

  searchEl.addEventListener('input', () => {
    renderVideoListItems(page, config, searchEl.value);
  });

  renderVideoListItems(page, config, '');
}

function openHistory() {
  renderVideoListPage({
    pageId: 'history-page',
    title: 'Watch history',
    getItems: getHistory,
    onRemoveItem: removeHistoryItem,
    dateField: 'watchedAt',
    datePrefix: '',
    groupByDay: true,
    showCount: false,
    showProgress: true,
    searchPlaceholder: 'Search watch history',
    emptyText: 'Your watch history is empty. Videos you watch will appear here.',
    emptySearchText: 'No watch history entries match your search.',
    removeTitle: 'Remove from watch history',
    allowPause: true,
    allowClear: true,
    onClearAll: clearAllHistory,
  });
}

function openLikedVideos() {
  renderVideoListPage({
    pageId: 'liked-page',
    title: 'Liked videos',
    getItems: getLikedVideos,
    onRemoveItem: removeLikedVideo,
    dateField: 'likedAt',
    datePrefix: 'Liked ',
    groupByDay: false,
    showCount: true,
    showProgress: false,
    searchPlaceholder: 'Search liked videos',
    emptyText: 'Videos you like will show up here.',
    emptySearchText: 'No liked videos match your search.',
    removeTitle: 'Remove from liked videos',
    allowPause: false,
    allowClear: false,
  });
}

document.getElementById('sidebar-history-btn')?.addEventListener('click', openHistory);
document.getElementById('sidebar-liked-btn')?.addEventListener('click', openLikedVideos);
