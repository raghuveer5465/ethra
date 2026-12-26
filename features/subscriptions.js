const SUBS_FEED_OPENED_KEY = 'mytube_subs_feed_opened';
const SUBS_FEED_MAX_ITEMS = 150;
const SUBS_FEED_CHUNK = 30;

let subsFeedObserver = null;
let subsFeedItems = [];
let subsFeedRenderedCount = 0;
let subsFeedFilterChannelId = null;
let subsFeedNewCutoff = Infinity;
let subsFeedToken = 0;

function readLastSubsFeedOpened() {
  try {
    const raw = Number(localStorage.getItem(SUBS_FEED_OPENED_KEY));
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch (e) {
    console.warn('readLastSubsFeedOpened failed:', e);
    return 0;
  }
}

function writeLastSubsFeedOpened(ts) {
  try {
    localStorage.setItem(SUBS_FEED_OPENED_KEY, String(ts));
  } catch (e) {
    console.warn('writeLastSubsFeedOpened failed:', e);
  }
}

function showSubsSkeletons(gridEl, count = 12) {
  gridEl.innerHTML = '';
  for (let i = 0; i < count; i++) {
    const sk = document.createElement('div');
    sk.className = 'skeleton-card';
    sk.innerHTML = `
      <div class="skeleton-thumbnail"></div>
      <div class="skeleton-info">
        <div class="skeleton-avatar"></div>
        <div class="skeleton-details">
          <div class="skeleton-line"></div>
          <div class="skeleton-line short"></div>
        </div>
      </div>`;
    gridEl.appendChild(sk);
  }
}

function buildSubsCardPayload(entry, subById) {
  const sub = subById.get(entry.channelId);
  const chanName = entry.channelName || sub?.name || '';
  const avatar = sub?.avatar || sub?.logo
    || `https://ui-avatars.com/api/?name=${encodeURIComponent(chanName || 'C')}&background=random&color=fff`;
  const viewsText = entry.views !== null && entry.views !== undefined
    ? `${ViewsConverter(entry.views)} ${entry.views === 1 ? 'view' : 'views'}`
    : '';
  return {
    id: entry.videoId,
    title: entry.title || 'Untitled video',
    channel: chanName,
    channelId: entry.channelId,
    channelLogo: avatar,
    thumbnail: entry.thumbnail || `https://i.ytimg.com/vi/${encodeURIComponent(entry.videoId)}/hqdefault.jpg`,
    durationSeconds: 0,
    viewsText,
    publishedText: formatRelativeTime(entry.publishedMs),
    isLive: false,
  };
}

function renderSubsFeedChunk(feedGrid, subById) {
  if (!feedGrid.isConnected) return;
  const filtered = subsFeedFilterChannelId
    ? subsFeedItems.filter((it) => it.channelId === subsFeedFilterChannelId)
    : subsFeedItems;

  const end = Math.min(filtered.length, subsFeedRenderedCount + SUBS_FEED_CHUNK);
  for (let i = subsFeedRenderedCount; i < end; i++) {
    const entry = filtered[i];
    const isNew = subsFeedNewCutoff > 0 && entry.publishedMs > subsFeedNewCutoff;
    CreateCard(buildSubsCardPayload(entry, subById), {
      container: feedGrid,
      hideDuration: true,
      isNew,
    });
  }
  subsFeedRenderedCount = end;
}

function renderFilteredSubsGrid(page) {
  const feedGrid = page.querySelector('#subs-feed-grid');
  if (!feedGrid) return;

  if (subsFeedObserver) {
    subsFeedObserver.disconnect();
    subsFeedObserver = null;
  }

  feedGrid.innerHTML = '';
  subsFeedRenderedCount = 0;

  const subs = getSubscriptions();
  const subById = new Map(subs.map((s) => [s.id, s]));
  const filtered = subsFeedFilterChannelId
    ? subsFeedItems.filter((it) => it.channelId === subsFeedFilterChannelId)
    : subsFeedItems;

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'subs-empty';
    empty.textContent = subs.length === 0
      ? 'Subscribe to channels to see their latest videos here'
      : 'No recent videos from this channel.';
    feedGrid.appendChild(empty);
    return;
  }

  renderSubsFeedChunk(feedGrid, subById);

  if (subsFeedRenderedCount < filtered.length) {
    const sentinel = document.createElement('div');
    sentinel.id = 'subs-sentinel';
    page.appendChild(sentinel);
    subsFeedObserver = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      if (!page.isConnected) {
        subsFeedObserver?.disconnect();
        return;
      }
      sentinel.remove();
      renderSubsFeedChunk(feedGrid, subById);
      if (subsFeedRenderedCount < filtered.length) {
        page.appendChild(sentinel);
      } else {
        subsFeedObserver?.disconnect();
        subsFeedObserver = null;
      }
    }, { root: gridCards, rootMargin: '300px' });
    subsFeedObserver.observe(sentinel);
  }
}

function renderChannelFilterChips(page, subs) {
  const wrap = page.querySelector('#subs-chips');
  if (!wrap) return;
  wrap.innerHTML = '';

  const allChip = document.createElement('button');
  allChip.type = 'button';
  allChip.className = 'subs-chip' + (subsFeedFilterChannelId === null ? ' active' : '');
  allChip.textContent = 'All';
  allChip.addEventListener('click', () => {
    subsFeedFilterChannelId = null;
    wrap.querySelectorAll('.subs-chip').forEach((c, idx) => c.classList.toggle('active', idx === 0));
    renderFilteredSubsGrid(page);
  });
  wrap.appendChild(allChip);

  subs.forEach((sub) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'subs-chip' + (subsFeedFilterChannelId === sub.id ? ' active' : '');
    chip.dataset.channelId = sub.id;
    const avSrc = sub.avatar || sub.logo
      || `https://ui-avatars.com/api/?name=${encodeURIComponent(sub.name || 'C')}&background=random&color=fff`;
    const img = document.createElement('img');
    img.className = 'subs-chip-av';
    img.src = avSrc;
    img.alt = '';
    const label = document.createElement('span');
    label.textContent = sub.name || 'Channel';
    chip.append(img, label);
    chip.addEventListener('click', () => {
      subsFeedFilterChannelId = sub.id;
      wrap.querySelectorAll('.subs-chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderFilteredSubsGrid(page);
    });
    wrap.appendChild(chip);
  });
}

async function loadSubscriptionsFeedData(page, forceRefresh = false) {
  const myToken = ++subsFeedToken;
  const feedGrid = page.querySelector('#subs-feed-grid');
  const updatedEl = page.querySelector('#subs-updated');
  const refreshBtn = page.querySelector('#subs-refresh-btn');
  const chipsEl = page.querySelector('#subs-chips');
  if (!feedGrid) return;

  const subs = getSubscriptions().filter((s) => s?.id && /^UC[\w-]{22}$/.test(s.id));
  renderChannelFilterChips(page, subs);

  if (subs.length === 0) {
    if (chipsEl) chipsEl.hidden = true;
    if (updatedEl) updatedEl.textContent = '';
    subsFeedItems = [];
    feedGrid.innerHTML = '<div class="subs-empty">Subscribe to channels to see their latest videos here</div>';
    return;
  }

  if (chipsEl) chipsEl.hidden = false;
  if (refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.textContent = 'Refreshing...';
  }

  const cached = typeof readSharedFeedCache === 'function' ? readSharedFeedCache() : null;
  const fresh = typeof isFeedCacheFresh === 'function' ? isFeedCacheFresh(cached) : false;
  const missingAny = !fresh || subs.some((s) => !cached?.byChannel || !Object.prototype.hasOwnProperty.call(cached.byChannel, s.id));
  if (forceRefresh || missingAny) {
    showSubsSkeletons(feedGrid, 12);
  }

  try {
    const res = typeof fetchAllFeeds === 'function'
      ? await fetchAllFeeds({ forceRefresh })
      : { fetchedAt: 0, allFailed: true, byChannel: {} };

    if (myToken !== subsFeedToken || !page.isConnected) return;

    const merged = [];
    for (const sub of subs) {
      const list = res.byChannel?.[sub.id];
      if (Array.isArray(list)) merged.push(...list);
    }

    if (merged.length === 0 && res.allFailed) {
      subsFeedItems = [];
      feedGrid.innerHTML = '<div class="subs-empty">Could not load subscription feeds. Check your connection and try refreshing.</div>';
      if (updatedEl) updatedEl.textContent = res.fetchedAt ? `Updated ${formatRelativeTime(res.fetchedAt)}` : '';
      return;
    }

    merged.sort((a, b) => (b.publishedMs || 0) - (a.publishedMs || 0));
    subsFeedItems = merged.slice(0, SUBS_FEED_MAX_ITEMS);

    if (updatedEl && res.fetchedAt) {
      updatedEl.textContent = `Updated ${formatRelativeTime(res.fetchedAt)}`;
    }
    renderFilteredSubsGrid(page);
  } catch (e) {
    console.warn('loadSubscriptionsFeedData failed:', e);
    if (myToken === subsFeedToken && page.isConnected) {
      feedGrid.innerHTML = '<div class="subs-empty">Could not load subscription feeds. Check your connection and try refreshing.</div>';
    }
  } finally {
    if (myToken === subsFeedToken && refreshBtn && refreshBtn.isConnected) {
      refreshBtn.disabled = false;
      refreshBtn.textContent = 'Refresh';
    }
  }
}

function openSubscriptionsFeed() {
  if (typeof dismissWatchToMini === 'function') dismissWatchToMini();
  else if (playerOpen()) closePlayer();
  isSearchActive = true;
  limitPopupShown = false;
  feedExhausted = true;
  channelMode = null;
  channelPageEl = null;

  document.querySelector('.search-form')?.classList.remove('highlight-active');
  document.querySelector('.mobile-search-trigger')?.classList.remove('highlight-active');
  document.querySelector('.brack')?.classList.remove('active');
  topNav?.classList.remove('nav-hidden');
  bottomNav?.classList.remove('nav-hidden');

  if (subsFeedObserver) {
    subsFeedObserver.disconnect();
    subsFeedObserver = null;
  }

  subsFeedFilterChannelId = null;
  const now = Date.now();
  const prevOpened = readLastSubsFeedOpened();
  subsFeedNewCutoff = prevOpened > 0 ? prevOpened : now;
  writeLastSubsFeedOpened(now);

  gridCards.scrollTop = 0;
  gridCards.innerHTML = '';
  displayVideo.clear();

  const page = document.createElement('section');
  page.className = 'subs-page';
  page.id = 'subscriptions-page';
  page.innerHTML = `
    <div class="subs-header">
      <h1 class="subs-title">Subscriptions</h1>
      <div class="subs-header-right">
        <span class="subs-updated" id="subs-updated"></span>
        <button type="button" class="subs-refresh-btn" id="subs-refresh-btn">Refresh</button>
      </div>
    </div>
    <div class="subs-chips" id="subs-chips"></div>
    <div class="subs-grid" id="subs-feed-grid"></div>`;

  page.querySelector('#subs-refresh-btn').addEventListener('click', () => {
    loadSubscriptionsFeedData(page, true);
  });

  gridCards.appendChild(page);
  loadSubscriptionsFeedData(page, false);
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('mobile-subs-btn')?.addEventListener('click', openSubscriptionsFeed);
});
