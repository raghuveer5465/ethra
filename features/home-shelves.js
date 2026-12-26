const HOME_SHELVES = [
  { id: 'continue-watching', title: 'Continue watching', source: 'history-continue', limit: 20 },
  { id: 'previously-watched', title: 'Previously watched', source: 'history-recent', limit: 20 },
  { id: 'subscriptions', title: 'New from your subscriptions', source: 'subs-cache', limit: 20 },
  { id: 'popular-week', title: 'Popular this week', source: 'ipc', shelfId: 'popular-week' },
  { id: 'gaming', title: 'Gaming', source: 'ipc', shelfId: 'gaming' },
  { id: 'music', title: 'Music', source: 'ipc', shelfId: 'music' },
  { id: 'podcasts', title: 'Podcasts', source: 'ipc', shelfId: 'podcasts' },
  { id: 'popular-month', title: 'Most popular this month', source: 'ipc', shelfId: 'popular-month' },
];

const HOME_SHELF_TTL_MS = 10 * 60 * 1000;
const HOME_SHELF_MAX_CONCURRENT = 2;
const HOME_SHELF_ROOT_MARGIN = '300px';

const homeShelfMemCache = new Map();
let homeShelvesToken = 0;
let homeShelvesObserver = null;
let homeShelvesLeaveObserver = null;
let homeShelvesResizeCleanups = [];
let homeShelfActiveCount = 0;
const homeShelfQueue = [];

function cleanupHomeShelves() {
  homeShelvesToken++;
  if (homeShelvesObserver) {
    homeShelvesObserver.disconnect();
    homeShelvesObserver = null;
  }
  if (homeShelvesLeaveObserver) {
    homeShelvesLeaveObserver.disconnect();
    homeShelvesLeaveObserver = null;
  }
  while (homeShelvesResizeCleanups.length) {
    const fn = homeShelvesResizeCleanups.pop();
    try { fn(); } catch {}
  }
  homeShelfQueue.length = 0;
  homeShelfActiveCount = 0;
}

function watchHomeShelvesLeave(rootEl) {
  if (homeShelvesLeaveObserver) {
    homeShelvesLeaveObserver.disconnect();
    homeShelvesLeaveObserver = null;
  }
  const grid = document.getElementById('video-grid');
  if (!grid || !rootEl) return;
  homeShelvesLeaveObserver = new MutationObserver(() => {
    if (!rootEl.isConnected) {
      cleanupHomeShelves();
    }
  });
  homeShelvesLeaveObserver.observe(grid, { childList: true });
}

function historyEntryToVideoCard(entry, subById) {
  const id = String(entry?.id || '').trim();
  if (!id) return null;
  const sub = entry.channelId ? subById.get(entry.channelId) : null;
  const channel = entry.channelName || sub?.name || '';
  const avatar = sub?.avatar || sub?.logo
    || `https://ui-avatars.com/api/?name=${encodeURIComponent(channel || 'Y')}&background=272727&color=fff`;
  const dur = Number(entry.duration) || 0;
  const publishedText = typeof formatRelativeTime === 'function' && entry.watchedAt
    ? formatRelativeTime(entry.watchedAt)
    : '';
  return {
    id,
    title: entry.title || 'Untitled video',
    channel,
    channelId: entry.channelId || '',
    channelLogo: avatar,
    thumbnail: entry.thumbnail || `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`,
    durationSeconds: dur,
    viewsText: '',
    publishedText,
    isLive: false,
  };
}

function getLocalHistoryShelfItems(mode, limit = 20) {
  if (typeof getHistory !== 'function') return { continueItems: [], recentItems: [] };
  const history = getHistory();
  const subs = typeof getSubscriptions === 'function' ? getSubscriptions() : [];
  const subById = new Map(subs.filter((s) => s?.id).map((s) => [s.id, s]));

  const isUnfinished = (entry) => {
    const pos = Number(entry?.position) || 0;
    const dur = Number(entry?.duration) || 0;
    if (pos <= 10 || dur <= 0) return false;
    return pos < dur - 15 && pos < dur * 0.95;
  };

  const continueEntries = [];
  const continueIds = new Set();
  for (const item of history) {
    if (!item?.id || !isUnfinished(item)) continue;
    continueIds.add(item.id);
    if (continueEntries.length < limit) {
      const card = historyEntryToVideoCard(item, subById);
      if (card) continueEntries.push(card);
    }
  }

  if (mode === 'history-continue') return { continueItems: continueEntries, recentItems: [] };

  const recentEntries = [];
  for (const item of history) {
    if (!item?.id || continueIds.has(item.id)) continue;
    const card = historyEntryToVideoCard(item, subById);
    if (card) recentEntries.push(card);
    if (recentEntries.length >= limit) break;
  }
  return { continueItems: continueEntries, recentItems: recentEntries };
}

function flattenSubsFeedToCards(byChannel, limit = 20) {
  const subs = typeof getSubscriptions === 'function' ? getSubscriptions() : [];
  const subById = new Map(subs.filter((s) => s?.id).map((s) => [s.id, s]));
  if (subById.size === 0 || !byChannel || typeof byChannel !== 'object') return [];

  const merged = [];
  const seen = new Set();
  for (const [channelId, list] of Object.entries(byChannel)) {
    if (!subById.has(channelId) || !Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry?.videoId || seen.has(entry.videoId)) continue;
      seen.add(entry.videoId);
      merged.push(entry);
    }
  }
  merged.sort((a, b) => (b.publishedMs || 0) - (a.publishedMs || 0));

  return merged.slice(0, limit).map((entry) => {
    if (typeof buildSubsCardPayload === 'function') {
      return buildSubsCardPayload(entry, subById);
    }
    const sub = subById.get(entry.channelId);
    const chanName = entry.channelName || sub?.name || '';
    const avatar = sub?.avatar || sub?.logo
      || `https://ui-avatars.com/api/?name=${encodeURIComponent(chanName || 'C')}&background=272727&color=fff`;
    return {
      id: entry.videoId,
      title: entry.title || 'Untitled video',
      channel: chanName,
      channelId: entry.channelId,
      channelLogo: avatar,
      thumbnail: entry.thumbnail || `https://i.ytimg.com/vi/${encodeURIComponent(entry.videoId)}/hqdefault.jpg`,
      durationSeconds: 0,
      viewsText: '',
      publishedText: typeof formatRelativeTime === 'function' ? formatRelativeTime(entry.publishedMs) : '',
      isLive: false,
    };
  });
}

function buildShelfCardRow(title, items, { hideDuration = false } = {}) {
  if (!window.MyTubeUI?.renderShelf) return null;
  const shelf = window.MyTubeUI.renderShelf({
    title,
    type: 'videos',
    items,
    cleanupList: homeShelvesResizeCleanups,
    renderItem(video, _idx, track) {
      if (typeof CreateCard === 'function') {
        CreateCard(video, { container: track, hideDuration });
      }
      return null;
    },
  });
  return shelf.el;
}

function buildSkeletonShelf(title) {
  const sec = document.createElement('section');
  sec.className = 'ch-shelf-section';
  const h = document.createElement('h3');
  h.className = 'ch-shelf-title';
  h.textContent = title;
  const row = document.createElement('div');
  row.className = 'home-shelf-skel-row';
  row.setAttribute('aria-hidden', 'true');
  row.innerHTML = [0, 1, 2, 3, 4].map(() => `
    <div class="home-shelf-skel-card">
      <div class="home-shelf-skel-thumb skeleton-shimmer"></div>
      <div class="home-shelf-skel-meta">
        <div class="home-shelf-skel-av skeleton-shimmer"></div>
        <div class="home-shelf-skel-lines">
          <div class="home-shelf-skel-line skeleton-shimmer"></div>
          <div class="home-shelf-skel-line short skeleton-shimmer"></div>
        </div>
      </div>
    </div>`).join('');
  sec.append(h, row);
  return sec;
}

function renderShelfErrorInto(slot, title, message, onRetry) {
  slot.innerHTML = '';
  const h = document.createElement('h3');
  h.className = 'ch-shelf-title';
  h.textContent = title;
  const box = document.createElement('div');
  box.className = 'home-shelf-error';
  const span = document.createElement('span');
  span.textContent = message || 'Could not load shelf.';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'home-shelf-retry-btn';
  btn.textContent = 'Retry';
  btn.addEventListener('click', onRetry);
  box.append(span, btn);
  slot.append(h, box);
}

function enqueueHomeShelfRequest(taskFn) {
  homeShelfQueue.push(taskFn);
  drainHomeShelfQueue();
}

function drainHomeShelfQueue() {
  const runToken = homeShelvesToken;
  while (homeShelfActiveCount < HOME_SHELF_MAX_CONCURRENT && homeShelfQueue.length > 0) {
    const fn = homeShelfQueue.shift();
    homeShelfActiveCount++;
    Promise.resolve()
      .then(fn)
      .catch(() => {})
      .finally(() => {
        if (runToken === homeShelvesToken) {
          homeShelfActiveCount = Math.max(0, homeShelfActiveCount - 1);
          drainHomeShelfQueue();
        }
      });
  }
}

async function fetchHomeShelfData(shelfId) {
  return window.api.getHomeShelf(shelfId);
}

function loadRemoteHomeShelf(cfg, slot, expectedToken, { forceRefresh = false } = {}) {
  const shelfKey = cfg.shelfId || cfg.id;
  if (!forceRefresh) {
    const cached = homeShelfMemCache.get(shelfKey);
    if (cached && (Date.now() - cached.time) < HOME_SHELF_TTL_MS) {
      if (!cached.items || cached.items.length === 0) {
        slot.remove();
        return;
      }
      const built = buildShelfCardRow(cfg.title, cached.items);
      if (built) slot.replaceWith(built);
      return;
    }
  }

  enqueueHomeShelfRequest(async () => {
    if (expectedToken !== homeShelvesToken || !slot.isConnected) return;
    try {
      const res = await fetchHomeShelfData(shelfKey);
      if (expectedToken !== homeShelvesToken || !slot.isConnected) return;
      if (res?.error) {
        renderShelfErrorInto(slot, cfg.title, res.error, () => {
          const freshSkel = buildSkeletonShelf(cfg.title);
          slot.replaceWith(freshSkel);
          loadRemoteHomeShelf(cfg, freshSkel, expectedToken, { forceRefresh: true });
        });
        return;
      }
      const items = Array.isArray(res?.items) ? res.items : [];
      homeShelfMemCache.set(shelfKey, { items, time: Date.now() });
      if (items.length === 0) {
        slot.remove();
        return;
      }
      const built = buildShelfCardRow(cfg.title, items);
      if (built) slot.replaceWith(built);
    } catch (err) {
      if (expectedToken !== homeShelvesToken || !slot.isConnected) return;
      console.warn(`[HomeShelf] "${shelfKey}" request failed:`, err);
      renderShelfErrorInto(slot, cfg.title, 'Could not load shelf. Check your connection and try again.', () => {
        const freshSkel = buildSkeletonShelf(cfg.title);
        slot.replaceWith(freshSkel);
        loadRemoteHomeShelf(cfg, freshSkel, expectedToken, { forceRefresh: true });
      });
    }
  });
}

function hydrateSubsShelfSlot(cfg, slot, expectedToken, { forceRefresh = false } = {}) {
  const subs = typeof getSubscriptions === 'function' ? getSubscriptions() : [];
  if (subs.length === 0) {
    slot.remove();
    return;
  }

  const cached = typeof readSharedFeedCache === 'function' ? readSharedFeedCache() : null;
  const hasAll = Boolean(
    cached?.byChannel &&
    subs.every((s) => s?.id && Object.prototype.hasOwnProperty.call(cached.byChannel, s.id))
  );
  const fresh = hasAll && typeof isFeedCacheFresh === 'function' && isFeedCacheFresh(cached);

  if (!forceRefresh && fresh) {
    const items = flattenSubsFeedToCards(cached.byChannel, cfg.limit || 20);
    if (items.length === 0) {
      slot.remove();
      return;
    }
    const built = buildShelfCardRow(cfg.title, items, { hideDuration: true });
    if (built) slot.replaceWith(built);
    return;
  }

  if (typeof fetchAllFeeds !== 'function') {
    slot.remove();
    return;
  }

  enqueueHomeShelfRequest(async () => {
    if (expectedToken !== homeShelvesToken || !slot.isConnected) return;
    try {
      const res = await fetchAllFeeds({ forceRefresh });
      if (expectedToken !== homeShelvesToken || !slot.isConnected) return;
      const items = flattenSubsFeedToCards(res?.byChannel, cfg.limit || 20);
      if (items.length === 0) {
        if (res?.allFailed) {
          renderShelfErrorInto(slot, cfg.title, 'Could not load subscription videos.', () => {
            const freshSkel = buildSkeletonShelf(cfg.title);
            slot.replaceWith(freshSkel);
            hydrateSubsShelfSlot(cfg, freshSkel, expectedToken, { forceRefresh: true });
          });
        } else {
          slot.remove();
        }
        return;
      }
      const built = buildShelfCardRow(cfg.title, items, { hideDuration: true });
      if (built) slot.replaceWith(built);
    } catch (err) {
      if (expectedToken !== homeShelvesToken || !slot.isConnected) return;
      console.warn('[HomeShelf] Subscriptions shelf failed:', err);
      renderShelfErrorInto(slot, cfg.title, 'Could not load subscription videos.', () => {
        const freshSkel = buildSkeletonShelf(cfg.title);
        slot.replaceWith(freshSkel);
        hydrateSubsShelfSlot(cfg, freshSkel, expectedToken, { forceRefresh: true });
      });
    }
  });
}

function renderHomeShelvesTop({ forceRefresh = false } = {}) {
  const grid = document.getElementById('video-grid');
  if (!grid) return;

  cleanupHomeShelves();
  document.getElementById('home-shelves-root')?.remove();
  grid.querySelector('.home-rec-heading')?.remove();

  const myToken = homeShelvesToken;
  const root = document.createElement('div');
  root.id = 'home-shelves-root';

  const topBar = document.createElement('div');
  topBar.className = 'home-shelves-topbar';
  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.id = 'home-refresh-btn';
  refreshBtn.className = 'home-refresh-btn';
  refreshBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg><span>Refresh</span>';
  refreshBtn.addEventListener('click', () => {
    homeShelfMemCache.clear();
    if (typeof loadMixedFeed === 'function') {
      loadMixedFeed({ forceRefresh: true });
    }
  });
  topBar.appendChild(refreshBtn);
  root.appendChild(topBar);

  if (forceRefresh) homeShelfMemCache.clear();

  const { continueItems, recentItems } = getLocalHistoryShelfItems('all', 20);
  const lazyTargets = [];

  for (const cfg of HOME_SHELVES) {
    if (cfg.source === 'history-continue') {
      const items = continueItems.slice(0, cfg.limit || 20);
      if (items.length > 0) {
        const el = buildShelfCardRow(cfg.title, items);
        if (el) root.appendChild(el);
      }
      continue;
    }

    if (cfg.source === 'history-recent') {
      const items = recentItems.slice(0, cfg.limit || 20);
      if (items.length > 0) {
        const el = buildShelfCardRow(cfg.title, items);
        if (el) root.appendChild(el);
      }
      continue;
    }

    if (cfg.source === 'subs-cache') {
      const subs = typeof getSubscriptions === 'function' ? getSubscriptions() : [];
      if (subs.length === 0) continue;
      const cached = typeof readSharedFeedCache === 'function' ? readSharedFeedCache() : null;
      const hasAll = Boolean(
        cached?.byChannel &&
        subs.every((s) => s?.id && Object.prototype.hasOwnProperty.call(cached.byChannel, s.id))
      );
      const fresh = hasAll && typeof isFeedCacheFresh === 'function' && isFeedCacheFresh(cached);
      if (!forceRefresh && fresh) {
        const items = flattenSubsFeedToCards(cached.byChannel, cfg.limit || 20);
        if (items.length > 0) {
          const el = buildShelfCardRow(cfg.title, items, { hideDuration: true });
          if (el) root.appendChild(el);
        }
      } else {
        const slot = buildSkeletonShelf(cfg.title);
        root.appendChild(slot);
        hydrateSubsShelfSlot(cfg, slot, myToken, { forceRefresh });
      }
      continue;
    }

    if (cfg.source === 'ipc') {
      const shelfKey = cfg.shelfId || cfg.id;
      const cached = !forceRefresh ? homeShelfMemCache.get(shelfKey) : null;
      if (cached && (Date.now() - cached.time) < HOME_SHELF_TTL_MS) {
        if (cached.items && cached.items.length > 0) {
          const el = buildShelfCardRow(cfg.title, cached.items);
          if (el) root.appendChild(el);
        }
        continue;
      }

      const slot = buildSkeletonShelf(cfg.title);
      root.appendChild(slot);
      lazyTargets.push({ cfg, slot });
    }
  }

  const recHeading = document.createElement('h2');
  recHeading.className = 'home-rec-heading';
  recHeading.textContent = 'Recommended for you';

  grid.prepend(recHeading);
  grid.prepend(root);
  watchHomeShelvesLeave(root);

  if (lazyTargets.length > 0) {
    homeShelvesObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const hit = lazyTargets.find((t) => t.slot === entry.target);
        if (!hit || hit.started) continue;
        hit.started = true;
        homeShelvesObserver?.unobserve(entry.target);
        loadRemoteHomeShelf(hit.cfg, hit.slot, myToken, { forceRefresh });
      }
    }, { root: grid, rootMargin: HOME_SHELF_ROOT_MARGIN });

    lazyTargets.forEach((t) => homeShelvesObserver.observe(t.slot));
  }
}

if (typeof isSearchActive !== 'undefined' && !isSearchActive && !channelMode && document.getElementById('video-grid') && !document.getElementById('home-shelves-root')) {
  renderHomeShelvesTop();
}
