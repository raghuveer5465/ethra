let channelHomeCache = null;
let channelHomeObserver = null;
let channelHomeLeaveObserver = null;
let channelHomeMoreBusy = false;
let channelHomeResizeCleanups = [];

function chEsc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function cleanupChannelHomeObservers() {
  if (channelHomeObserver) {
    channelHomeObserver.disconnect();
    channelHomeObserver = null;
  }
  while (channelHomeResizeCleanups.length) {
    const fn = channelHomeResizeCleanups.pop();
    try { fn(); } catch {}
  }
  channelHomeMoreBusy = false;
}

function clearChannelHomeCache() {
  cleanupChannelHomeObservers();
  if (channelHomeLeaveObserver) {
    channelHomeLeaveObserver.disconnect();
    channelHomeLeaveObserver = null;
  }
  channelHomeCache = null;
}

function watchChannelPageLeave() {
  if (channelHomeLeaveObserver) {
    channelHomeLeaveObserver.disconnect();
    channelHomeLeaveObserver = null;
  }
  const grid = document.getElementById('video-grid');
  if (!grid || !channelPageEl) return;
  const pageRef = channelPageEl;
  channelHomeLeaveObserver = new MutationObserver(() => {
    if (!pageRef.isConnected) clearChannelHomeCache();
  });
  channelHomeLeaveObserver.observe(grid, { childList: true });
}

function renderChannelHomeSkeleton(root) {
  root.innerHTML = `
    <div class="ch-home-skel-featured" aria-hidden="true">
      <div class="ch-home-skel-feat-thumb skeleton-shimmer"></div>
      <div class="ch-home-skel-feat-lines">
        <div class="ch-home-skel-line wide skeleton-shimmer"></div>
        <div class="ch-home-skel-line short skeleton-shimmer"></div>
        <div class="ch-home-skel-line skeleton-shimmer"></div>
      </div>
    </div>
    ${[0, 1].map(() => `
      <div class="ch-home-skel-shelf" aria-hidden="true">
        <div class="ch-home-skel-line short skeleton-shimmer"></div>
        <div class="ch-home-skel-row">
          ${[0, 1, 2, 3].map(() => `
            <div class="ch-home-skel-card">
              <div class="ch-home-skel-card-thumb skeleton-shimmer"></div>
              <div class="ch-home-skel-line skeleton-shimmer"></div>
              <div class="ch-home-skel-line short skeleton-shimmer"></div>
            </div>`).join('')}
        </div>
      </div>`).join('')}`;
}

function renderChannelRetryState(container, message, onRetry) {
  if (!container) return;
  const wrap = document.createElement('div');
  wrap.className = 'ch-home-status';
  const msg = document.createElement('p');
  msg.textContent = message || 'Could not load this section.';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ch-home-retry-btn';
  btn.textContent = 'Retry';
  btn.addEventListener('click', () => {
    if (typeof onRetry === 'function') onRetry();
  });
  wrap.append(msg, btn);
  container.appendChild(wrap);
}

function buildFeaturedVideoCard(item) {
  const card = document.createElement('article');
  card.className = 'ch-featured-card';
  card.tabIndex = 0;

  const vid = encodeURIComponent(item.id);
  const thumbChain = [
    `https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`,
    `https://i.ytimg.com/vi/${vid}/hq720.jpg`,
    item.thumbnail,
    `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
  ].filter(Boolean);

  const metaLine = [item.viewsText, item.publishedText].filter(Boolean).join(' • ');
  card.innerHTML = `
    <div class="ch-featured-thumb-wrap">
      <img class="ch-featured-thumb" src="${chEsc(thumbChain[0])}" alt="" draggable="false">
    </div>
    <div class="ch-featured-body">
      <h2 class="ch-featured-title">${chEsc(item.title)}</h2>
      ${metaLine ? `<div class="ch-featured-meta">${chEsc(metaLine)}</div>` : ''}
      ${item.description ? `<p class="ch-featured-desc">${chEsc(item.description)}</p>` : ''}
      <button type="button" class="ch-featured-play-btn">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
        <span>Play</span>
      </button>
    </div>`;

  const img = card.querySelector('.ch-featured-thumb');
  let step = 0;
  img?.addEventListener('error', () => {
    step++;
    if (step < thumbChain.length) img.src = thumbChain[step];
  });

  if (typeof applyThumbnailProgressBar === 'function') {
    applyThumbnailProgressBar(card.querySelector('.ch-featured-thumb-wrap'), item.id, item.durationSeconds || 0);
  }

  const start = () => {
    if (typeof playVideo === 'function') playVideo(item);
  };
  card.querySelector('.ch-featured-play-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    start();
  });
  card.addEventListener('click', start);
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      start();
    }
  });
  return card;
}

function buildHomeShortCard(shortItem, shelfItems, index) {
  const card = document.createElement('div');
  card.className = 'ch-home-short-card';
  card.tabIndex = 0;
  card.innerHTML = `
    <div class="ch-home-short-thumb">
      <img loading="lazy" src="${chEsc(shortItem.thumbnail)}" alt="" draggable="false">
    </div>
    <h4 class="ch-home-short-title">${chEsc(shortItem.title || 'Short')}</h4>
    ${shortItem.viewsText ? `<div class="ch-home-short-views">${chEsc(shortItem.viewsText)}</div>` : ''}`;

  const open = () => {
    if (typeof openShortsSession === 'function') {
      openShortsSession({
        items: shelfItems.slice(),
        index,
        feedType: 'channel',
        hasMore: false,
      });
    } else if (typeof playVideo === 'function') {
      playVideo({ ...shortItem, isShort: true }, { isShort: true });
    }
  };
  card.addEventListener('click', open);
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  });
  return card;
}

function buildHomePlaylistCard(pl) {
  const card = document.createElement('div');
  card.className = 'ch-home-playlist-card';
  card.tabIndex = 0;
  card.innerHTML = `
    <div class="ch-home-playlist-thumb">
      <img loading="lazy" src="${chEsc(pl.thumbnail)}" alt="" draggable="false">
      <span class="duration-badge">${chEsc(pl.count || 'Playlist')}</span>
    </div>
    <h4 class="ch-home-playlist-title">${chEsc(pl.title || 'Playlist')}</h4>
    <div class="ch-home-playlist-sub">Playlist</div>`;

  const open = () => {
    if (typeof openPlaylist === 'function') openPlaylist(pl);
  };
  card.addEventListener('click', open);
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  });
  return card;
}

function buildHomeChannelCard(ch) {
  const card = document.createElement('div');
  card.className = 'ch-home-channel-card';
  card.tabIndex = 0;
  const fallback = `https://ui-avatars.com/api/?name=${encodeURIComponent(ch.name || 'C')}&background=272727&color=fff`;
  card.innerHTML = `
    <img class="ch-home-channel-av" loading="lazy" src="${chEsc(ch.avatar || fallback)}" alt="" draggable="false">
    <h4 class="ch-home-channel-name">${chEsc(ch.name)}</h4>
    ${(ch.subsText || ch.videosText) ? `<div class="ch-home-channel-subs">${chEsc(ch.subsText || ch.videosText)}</div>` : ''}`;

  const img = card.querySelector('.ch-home-channel-av');
  img?.addEventListener('error', () => {
    if (img.src !== fallback) img.src = fallback;
  });

  const open = () => {
    if (typeof openChannel === 'function') {
      openChannel({ id: ch.id, name: ch.name, logo: ch.avatar || '' });
    }
  };
  card.addEventListener('click', open);
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  });
  return card;
}

/** Reusable horizontal shelf builder with scroll-snap track, hover arrows (~80% scroll), and cleanup support. */
function renderShelf({ title = '', type = 'videos', className = '', items = [], renderItem = null, cleanupList = null } = {}) {
  const wrapEl = document.createElement('section');
  wrapEl.className = ['ch-shelf-section', `ch-shelf-${type}`, className].filter(Boolean).join(' ');

  const heading = document.createElement('h3');
  heading.className = 'ch-shelf-title';
  heading.textContent = title;
  if (title) wrapEl.appendChild(heading);

  const carousel = document.createElement('div');
  carousel.className = 'ch-shelf-wrap';

  const track = document.createElement('div');
  track.className = 'ch-shelf-track';

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'ch-shelf-arrow prev';
  prevBtn.setAttribute('aria-label', 'Scroll left');
  prevBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>';

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'ch-shelf-arrow next';
  nextBtn.setAttribute('aria-label', 'Scroll right');
  nextBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8.59 16.59 13.17 12 8.59 7.41 10 6l6 6-6 6z"/></svg>';

  const syncArrows = () => {
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    prevBtn.disabled = track.scrollLeft <= 2;
    nextBtn.disabled = track.scrollLeft >= maxScroll - 2 || maxScroll <= 2;
  };

  const scrollByPage = (dir) => {
    const amount = Math.max(220, Math.round(track.clientWidth * 0.8));
    const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    track.scrollBy({ left: dir * amount, behavior: reduced ? 'auto' : 'smooth' });
  };

  prevBtn.addEventListener('click', (e) => { e.stopPropagation(); scrollByPage(-1); });
  nextBtn.addEventListener('click', (e) => { e.stopPropagation(); scrollByPage(1); });
  track.addEventListener('scroll', syncArrows, { passive: true });
  window.addEventListener('resize', syncArrows);
  if (Array.isArray(cleanupList)) {
    cleanupList.push(() => {
      track.removeEventListener('scroll', syncArrows);
      window.removeEventListener('resize', syncArrows);
    });
  }

  if (typeof renderItem === 'function') {
    (items || []).forEach((it, idx) => {
      const node = renderItem(it, idx, track);
      if (node) track.appendChild(node);
    });
  }

  carousel.append(prevBtn, track, nextBtn);
  wrapEl.appendChild(carousel);
  requestAnimationFrame(syncArrows);
  return { el: wrapEl, heading, track, syncArrows };
}

window.MyTubeUI = { ...(window.MyTubeUI || {}), renderShelf };

function buildShelfSection(section) {
  const items = Array.isArray(section.items) ? section.items : [];
  const shelf = renderShelf({
    title: section.title || '',
    type: section.type,
    items,
    cleanupList: channelHomeResizeCleanups,
    renderItem(it, idx, track) {
      if (section.type === 'videos') {
        if (typeof CreateCard === 'function') CreateCard(it, { container: track });
        return null;
      }
      if (section.type === 'shorts') return buildHomeShortCard(it, items, idx);
      if (section.type === 'playlists') return buildHomePlaylistCard(it);
      if (section.type === 'channels') return buildHomeChannelCard(it);
      return null;
    },
  });
  return shelf.el;
}

function appendHomeSections(root, sections) {
  for (const sec of sections || []) {
    if (!sec || !Array.isArray(sec.items) || sec.items.length === 0) continue;
    if (sec.type === 'featured') {
      root.appendChild(buildFeaturedVideoCard(sec.items[0]));
    } else if (['videos', 'shorts', 'playlists', 'channels'].includes(sec.type)) {
      root.appendChild(buildShelfSection(sec));
    }
  }
}

function setupHomeSentinel(root, expectedToken) {
  document.getElementById('channel-home-sentinel')?.remove();
  if (channelHomeObserver) {
    channelHomeObserver.disconnect();
    channelHomeObserver = null;
  }
  if (!channelHomeCache?.hasMore || !channelHomeCache?.feedId) return;

  const sentinel = document.createElement('div');
  sentinel.id = 'channel-home-sentinel';
  root.appendChild(sentinel);

  const scrollRoot = document.getElementById('video-grid');
  channelHomeObserver = new IntersectionObserver(async (entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    if (channelHomeMoreBusy || !channelHomeCache?.hasMore || !channelHomeCache?.feedId) return;
    if (expectedToken !== channelToken || channelMode !== 'home') {
      cleanupChannelHomeObservers();
      return;
    }

    channelHomeMoreBusy = true;
    try {
      const res = await fetchChannelHomeMoreData(channelHomeCache.feedId);
      if (expectedToken !== channelToken || !root.isConnected || channelMode !== 'home') return;
      const moreSections = Array.isArray(res?.sections) ? res.sections : [];
      if (moreSections.length) {
        channelHomeCache.sections.push(...moreSections);
        sentinel.remove();
        appendHomeSections(root, moreSections);
      }
      channelHomeCache.hasMore = Boolean(res?.hasMore);
      if (channelHomeCache.hasMore && moreSections.length > 0) {
        root.appendChild(sentinel);
      } else {
        channelHomeCache.hasMore = false;
        cleanupChannelHomeObservers();
        sentinel.remove();
      }
    } catch (err) {
      console.warn('Channel Home load-more failed:', err);
      channelHomeCache.hasMore = false;
      cleanupChannelHomeObservers();
      sentinel.remove();
    } finally {
      channelHomeMoreBusy = false;
    }
  }, { root: scrollRoot || null, rootMargin: '240px' });

  channelHomeObserver.observe(sentinel);
}

async function fetchChannelHomeData(channelId) {
  return window.api.getChannelHome(channelId);
}

async function fetchChannelHomeMoreData(feedId) {
  return window.api.getChannelHomeMore(feedId);
}

async function loadChannelHomeTab(channelId, expectedToken, { forceReload = false } = {}) {
  cleanupChannelHomeObservers();
  watchChannelPageLeave();
  document.getElementById('channel-home-root')?.remove();
  const root = document.createElement('div');
  root.id = 'channel-home-root';
  gridCards.appendChild(root);
  channelMode = 'home';
  feedExhausted = true;

  if (!forceReload && channelHomeCache && channelHomeCache.channelId === channelId && !channelHomeCache.error) {
    if (channelHomeCache.sections.length === 0) {
      root.innerHTML = '<div class="ch-home-status"><p>This channel has no Home content yet.</p></div>';
    } else {
      appendHomeSections(root, channelHomeCache.sections);
      setupHomeSentinel(root, expectedToken);
    }
    return;
  }

  renderChannelHomeSkeleton(root);

  try {
    const res = await fetchChannelHomeData(channelId);
    if (expectedToken !== channelToken || !root.isConnected) return;
    root.innerHTML = '';

    if (res?.error) {
      channelHomeCache = { channelId, sections: [], feedId: null, hasMore: false, error: res.error };
      renderChannelRetryState(root, res.error, () => {
        if (root.isConnected) {
          root.remove();
          loadChannelHomeTab(channelId, expectedToken, { forceReload: true });
        }
      });
      return;
    }

    const sections = Array.isArray(res?.sections) ? res.sections : [];
    channelHomeCache = {
      channelId,
      sections: sections.slice(),
      feedId: res?.feedId || null,
      hasMore: Boolean(res?.hasMore),
      error: null,
    };

    if (sections.length === 0) {
      root.innerHTML = '<div class="ch-home-status"><p>This channel has no Home content yet.</p></div>';
      return;
    }

    appendHomeSections(root, sections);
    setupHomeSentinel(root, expectedToken);
  } catch (err) {
    if (expectedToken !== channelToken || !root.isConnected) return;
    console.warn('Channel Home tab failed:', err);
    root.innerHTML = '';
    channelHomeCache = { channelId, sections: [], feedId: null, hasMore: false, error: 'Could not load Home tab.' };
    renderChannelRetryState(root, 'Could not load Home tab. Check your connection and try again.', () => {
      if (root.isConnected) {
        root.remove();
        loadChannelHomeTab(channelId, expectedToken, { forceReload: true });
      }
    });
  }
}
