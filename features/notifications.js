const NOTIF_LIST_KEY = 'mytube_notifications';
const NOTIF_SEEN_KEY = 'mytube_notif_seen';
const NOTIF_SETTINGS_KEY = 'mytube_notif_settings';
const FEED_CACHE_KEY = 'mytube_feed_cache';
const FEED_CACHE_TTL_MS = 10 * 60 * 1000;
const NOTIF_MAX_ITEMS = 200;
const NOTIF_CHUNK = 30;
const NOTIF_STARTUP_DELAY_MS = 5000;
const NOTIF_INTERVAL_MS = 15 * 60 * 1000;
const NOTIF_MIN_GAP_MS = 5 * 60 * 1000;
const NOTIF_CHANNEL_ID_RE = /^UC[\w-]{22}$/;
const NOTIF_VIDEO_ID_RE = /^[\w-]{11}$/;

let notifLastCheckAt = 0;
let notifLastAutoCheckAt = 0;
let notifCheckInFlight = null;
let feedMemoryCache = null;
let feedFetchAllInFlight = null;
const notifPendingBaselineIds = new Set();
let notifPanelOpen = false;
let notifSettingsOpen = false;
let notifObserver = null;
let notifRenderedCount = 0;
let notifIntervalTimer = null;

function getNotifCheckIntervalMs() {
  const mins = typeof getSetting === 'function' ? Number(getSetting('notifIntervalMinutes')) : 15;
  const valid = [5, 15, 30, 60].includes(mins) ? mins : 15;
  return valid * 60 * 1000;
}

function scheduleNotifInterval() {
  if (notifIntervalTimer) {
    clearInterval(notifIntervalTimer);
    notifIntervalTimer = null;
  }
  notifIntervalTimer = setInterval(() => { checkForNewVideos(); }, getNotifCheckIntervalMs());
}

function readNotifObject(key, fallback) {
  try {
    const raw = JSON.parse(localStorage.getItem(key));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { ...fallback };
  } catch (e) {
    console.warn(`readNotifObject(${key}) failed:`, e);
    return { ...fallback };
  }
}

function writeNotifObject(key, obj) {
  try {
    localStorage.setItem(key, JSON.stringify(obj));
    return true;
  } catch (e) {
    console.warn(`writeNotifObject(${key}) failed:`, e);
    return false;
  }
}

function getNotifications() {
  return readStoredArray(NOTIF_LIST_KEY);
}

function saveNotifications(list) {
  return writeStoredArray(NOTIF_LIST_KEY, list.slice(0, NOTIF_MAX_ITEMS));
}

function getNotifSeenMap() {
  return readNotifObject(NOTIF_SEEN_KEY, {});
}

function saveNotifSeenMap(map) {
  return writeNotifObject(NOTIF_SEEN_KEY, map);
}

function getNotifSettings() {
  const obj = readNotifObject(NOTIF_SETTINGS_KEY, { desktop: true });
  return { desktop: obj.desktop !== false };
}

function saveNotifSettings(settings) {
  return writeNotifObject(NOTIF_SETTINGS_KEY, { desktop: settings?.desktop !== false });
}

function normalizeYtThumbnail(url, videoId) {
  const clean = typeof url === 'string'
    ? url.trim().replace(/^https:\/\/i\d+\.ytimg\.com\//i, 'https://i.ytimg.com/')
    : '';
  if (clean) return clean;
  return videoId ? `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg` : '';
}

function getFirstTagText(parent, localName, qualifiedName) {
  if (!parent) return '';
  const nsMatch = parent.getElementsByTagNameNS('*', localName)[0];
  if (nsMatch?.textContent) return nsMatch.textContent.trim();
  const qMatch = qualifiedName ? parent.getElementsByTagName(qualifiedName)[0] : null;
  if (qMatch?.textContent) return qMatch.textContent.trim();
  const plainMatch = parent.getElementsByTagName(localName)[0];
  return plainMatch?.textContent ? plainMatch.textContent.trim() : '';
}

function parseChannelFeedXml(xml, channelId, fallbackChannelName = '') {
  if (typeof xml !== 'string' || !xml.trim()) return [];
  try {
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    if (doc.querySelector('parsererror')) {
      console.warn(`[Notifications] invalid RSS XML for ${channelId}`);
      return [];
    }
    const entries = [...doc.getElementsByTagName('entry')];
    const items = [];
    for (const entry of entries) {
      const videoId = getFirstTagText(entry, 'videoId', 'yt:videoId');
      if (!NOTIF_VIDEO_ID_RE.test(videoId)) continue;

      const title = getFirstTagText(entry, 'title', 'title');
      const published = getFirstTagText(entry, 'published', 'published');
      const publishedMs = Date.parse(published);
      if (!Number.isFinite(publishedMs)) continue;

      const authorEl = entry.getElementsByTagName('author')[0];
      const channelName = getFirstTagText(authorEl, 'name', 'name') || fallbackChannelName;

      const groupEl = entry.getElementsByTagNameNS('*', 'group')[0]
        || entry.getElementsByTagName('media:group')[0]
        || entry;
      const thumbEl = groupEl.getElementsByTagNameNS('*', 'thumbnail')[0]
        || groupEl.getElementsByTagName('media:thumbnail')[0];
      const thumbnail = normalizeYtThumbnail(thumbEl?.getAttribute('url'), videoId);

      const statsEl = groupEl.getElementsByTagNameNS('*', 'statistics')[0]
        || groupEl.getElementsByTagName('media:statistics')[0];
      const rawViews = statsEl?.getAttribute('views');
      const viewsNum = rawViews !== null && rawViews !== '' && Number.isFinite(Number(rawViews))
        ? Number(rawViews)
        : null;

      items.push({
        videoId,
        title,
        channelId,
        channelName,
        thumbnail,
        views: viewsNum,
        published,
        publishedMs,
      });
    }
    return items;
  } catch (e) {
    console.warn(`[Notifications] parseChannelFeedXml failed for ${channelId}:`, e);
    return [];
  }
}

function readSharedFeedCache() {
  if (feedMemoryCache && typeof feedMemoryCache === 'object' && feedMemoryCache.byChannel) {
    return feedMemoryCache;
  }
  try {
    const raw = JSON.parse(localStorage.getItem(FEED_CACHE_KEY));
    if (raw && typeof raw === 'object' && raw.byChannel && typeof raw.byChannel === 'object') {
      feedMemoryCache = raw;
      return raw;
    }
  } catch (e) {
    console.warn('readSharedFeedCache failed:', e);
  }
  return null;
}

function writeSharedFeedCache(cacheObj) {
  feedMemoryCache = cacheObj;
  try {
    localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(cacheObj));
    return true;
  } catch (e) {
    console.warn('writeSharedFeedCache failed:', e);
    return false;
  }
}

function isFeedCacheFresh(cache, maxAgeMs = FEED_CACHE_TTL_MS) {
  return Boolean(
    cache &&
    Number.isFinite(cache.timestamp) &&
    cache.timestamp > 0 &&
    (Date.now() - cache.timestamp) < maxAgeMs
  );
}

async function fetchAllFeeds(opts = {}) {
  const forceRefresh = Boolean(opts.forceRefresh);
  const maxAgeMs = Number.isFinite(opts.maxAgeMs) ? opts.maxAgeMs : FEED_CACHE_TTL_MS;
  const subsetIds = Array.isArray(opts.channelIds) ? opts.channelIds : null;

  if (feedFetchAllInFlight && !forceRefresh) {
    try { await feedFetchAllInFlight; } catch {}
  }

  const subs = getSubscriptions().filter((s) => s?.id && NOTIF_CHANNEL_ID_RE.test(s.id));
  const subById = new Map(subs.map((s) => [s.id, s]));
  const targetIds = subsetIds
    ? subsetIds.filter((id) => subById.has(id))
    : subs.map((s) => s.id);

  if (targetIds.length === 0) {
    return { fetchedAt: Date.now(), fromCache: true, allFailed: false, noSubs: true, byChannel: {} };
  }

  const cached = readSharedFeedCache();
  const fresh = isFeedCacheFresh(cached, maxAgeMs);
  const cachedByChannel = cached?.byChannel || {};
  const missingIds = forceRefresh
    ? targetIds
    : targetIds.filter((id) => !fresh || !Object.prototype.hasOwnProperty.call(cachedByChannel, id));

  if (missingIds.length === 0) {
    return { fetchedAt: cached.timestamp, fromCache: true, allFailed: false, noSubs: false, byChannel: cachedByChannel };
  }

  if (typeof window.api?.fetchChannelFeeds !== 'function') {
    return { fetchedAt: cached?.timestamp || 0, fromCache: Boolean(cached), allFailed: true, noSubs: false, byChannel: cachedByChannel };
  }

  const task = (async () => {
    const rawFeeds = await window.api.fetchChannelFeeds(missingIds);
    const liveSubs = getSubscriptions().filter((s) => s?.id && NOTIF_CHANNEL_ID_RE.test(s.id));
    const liveSubById = new Map(liveSubs.map((s) => [s.id, s]));

    const nextByChannel = {};
    for (const id of liveSubById.keys()) {
      if (Object.prototype.hasOwnProperty.call(cachedByChannel, id)) {
        nextByChannel[id] = cachedByChannel[id];
      }
    }

    let okCount = 0;
    if (Array.isArray(rawFeeds)) {
      for (const feed of rawFeeds) {
        if (!feed || !feed.xml || !liveSubById.has(feed.channelId)) continue;
        okCount++;
        const sub = liveSubById.get(feed.channelId);
        nextByChannel[feed.channelId] = parseChannelFeedXml(feed.xml, feed.channelId, sub?.name || '');
      }
    }

    const allFailed = okCount === 0 && missingIds.length > 0;
    if (okCount > 0) {
      const updatedCache = { timestamp: Date.now(), byChannel: nextByChannel };
      writeSharedFeedCache(updatedCache);
      return { fetchedAt: updatedCache.timestamp, fromCache: false, allFailed: false, noSubs: false, byChannel: nextByChannel };
    }

    return { fetchedAt: cached?.timestamp || 0, fromCache: Boolean(cached), allFailed, noSubs: false, byChannel: nextByChannel };
  })();

  feedFetchAllInFlight = task;
  try {
    return await task;
  } finally {
    if (feedFetchAllInFlight === task) feedFetchAllInFlight = null;
  }
}

function updateNotifBadge() {
  const badge = document.getElementById('notif-badge');
  if (!badge) return;
  const unread = getNotifications().reduce((count, n) => count + (n.read ? 0 : 1), 0);
  if (unread <= 0) {
    badge.hidden = true;
    badge.textContent = '';
    return;
  }
  badge.hidden = false;
  badge.textContent = unread > 9 ? '9+' : String(unread);
}

function setCheckingIndicator(isChecking) {
  const btn = document.getElementById('notif-check-now');
  if (btn) {
    btn.disabled = isChecking;
    btn.textContent = isChecking ? 'Checking...' : 'Check now';
  }
  const lastEl = document.getElementById('notif-last-checked');
  if (lastEl && !isChecking) {
    lastEl.textContent = notifLastCheckAt
      ? `Last checked: ${formatRelativeTime(notifLastCheckAt)}`
      : 'Last checked: Never';
  }
}

function markNotificationRead(videoId) {
  if (!videoId) return;
  const list = getNotifications();
  let changed = false;
  const next = list.map((item) => {
    if (item.videoId === videoId && !item.read) {
      changed = true;
      return { ...item, read: true };
    }
    return item;
  });
  if (changed) {
    saveNotifications(next);
    updateNotifBadge();
    if (notifPanelOpen) renderNotificationsList();
  }
}

function markAllNotificationsRead() {
  const list = getNotifications();
  if (!list.some((n) => !n.read)) return;
  const next = list.map((n) => (n.read ? n : { ...n, read: true }));
  saveNotifications(next);
  updateNotifBadge();
  if (notifPanelOpen) renderNotificationsList();
}

function dismissNotification(videoId) {
  if (!videoId) return;
  const next = getNotifications().filter((n) => n.videoId !== videoId);
  saveNotifications(next);
  updateNotifBadge();
  if (notifPanelOpen) renderNotificationsList();
}

function removeChannelNotifications(channelId) {
  if (!channelId) return;
  const seen = getNotifSeenMap();
  if (Object.prototype.hasOwnProperty.call(seen, channelId)) {
    delete seen[channelId];
    saveNotifSeenMap(seen);
  }
  const cache = readSharedFeedCache();
  if (cache?.byChannel && Object.prototype.hasOwnProperty.call(cache.byChannel, channelId)) {
    delete cache.byChannel[channelId];
    writeSharedFeedCache(cache);
  }
  const list = getNotifications();
  const next = list.filter((n) => n.channelId !== channelId);
  if (next.length !== list.length) {
    saveNotifications(next);
    updateNotifBadge();
    if (notifPanelOpen) renderNotificationsList();
  }
}

function playNotificationVideo(item) {
  if (!item?.videoId || typeof playVideo !== 'function') return;
  markNotificationRead(item.videoId);
  closeNotificationsPanel();
  playVideo({
    id: item.videoId,
    title: item.title || 'YouTube Video',
    channel: item.channelName || '',
    channelId: item.channelId || '',
    channelLogo: '',
    thumbnail: normalizeYtThumbnail(item.thumbnail, item.videoId),
    durationSeconds: 0,
    isLive: false,
  });
}

function sendDesktopAlertsForNewVideos(addedItems) {
  if (!addedItems || addedItems.length === 0) return;
  if (!getNotifSettings().desktop) return;
  if (typeof window.api?.showDesktopNotification !== 'function') return;

  if (addedItems.length <= 3) {
    for (const item of addedItems) {
      window.api.showDesktopNotification({
        title: item.channelName || 'New upload',
        body: item.title || 'New video available',
        videoId: item.videoId,
      }).catch((e) => console.warn('showDesktopNotification failed:', e));
    }
    return;
  }

  window.api.showDesktopNotification({
    title: 'Ethra',
    body: `${addedItems.length} new videos from your subscriptions`,
    videoId: null,
  }).catch((e) => console.warn('showDesktopNotification failed:', e));
}

async function checkForNewVideos(opts = {}) {
  const force = Boolean(opts.force);
  const baselineOnlyIds = Array.isArray(opts.baselineOnlyIds) ? opts.baselineOnlyIds : null;
  const isBaselineRun = Boolean(baselineOnlyIds && baselineOnlyIds.length > 0);

  if (notifCheckInFlight) {
    if (isBaselineRun) {
      baselineOnlyIds.forEach((id) => {
        if (NOTIF_CHANNEL_ID_RE.test(id)) notifPendingBaselineIds.add(id);
      });
    }
    return notifCheckInFlight;
  }

  if (!force && !isBaselineRun && notifLastAutoCheckAt) {
    const minGap = Math.min(NOTIF_MIN_GAP_MS, Math.max(60000, getNotifCheckIntervalMs() - 15000));
    if (Date.now() - notifLastAutoCheckAt < minGap) return;
  }

  const run = (async () => {
    const subs = getSubscriptions();
    const validSubs = subs.filter((s) => s?.id && NOTIF_CHANNEL_ID_RE.test(s.id));
    let targetIds = isBaselineRun
      ? baselineOnlyIds.filter((id) => validSubs.some((s) => s.id === id))
      : validSubs.map((s) => s.id);

    if (targetIds.length === 0 || typeof window.api?.fetchChannelFeeds !== 'function') {
      if (!isBaselineRun) {
        notifLastCheckAt = Date.now();
        setCheckingIndicator(false);
      }
      return;
    }

    if (!isBaselineRun) notifLastAutoCheckAt = Date.now();
    setCheckingIndicator(true);

    try {
      const intervalMaxAge = Math.max(60000, getNotifCheckIntervalMs() - 15000);
      const feedRes = await fetchAllFeeds({
        forceRefresh: force,
        maxAgeMs: Math.min(FEED_CACHE_TTL_MS, intervalMaxAge),
        channelIds: isBaselineRun ? targetIds : null,
      });
      if (!feedRes || feedRes.allFailed) return;

      const currentSubs = getSubscriptions();
      const subById = new Map(currentSubs.map((s) => [s.id, s]));
      const seen = getNotifSeenMap();
      const existingList = getNotifications();
      const knownVideoIds = new Set(existingList.map((n) => n.videoId));
      const newlyAdded = [];
      let seenChanged = false;
      const now = Date.now();

      for (const channelId of targetIds) {
        if (!subById.has(channelId)) continue;
        if (!Object.prototype.hasOwnProperty.call(feedRes.byChannel, channelId)) continue;
        const sub = subById.get(channelId);
        const entries = feedRes.byChannel[channelId] || [];
        const newestPubMs = entries.length > 0
          ? entries.reduce((max, e) => Math.max(max, e.publishedMs), 0)
          : now;

        const prevBaseline = seen[channelId];
        const hasBaseline = typeof prevBaseline === 'number' && Number.isFinite(prevBaseline);

        if (!hasBaseline || isBaselineRun) {
          if (!hasBaseline) {
            seen[channelId] = newestPubMs;
            seenChanged = true;
          }
          continue;
        }

        let maxPub = prevBaseline;
        for (const entry of entries) {
          if (entry.publishedMs > prevBaseline && !knownVideoIds.has(entry.videoId)) {
            knownVideoIds.add(entry.videoId);
            newlyAdded.push({
              videoId: entry.videoId,
              title: entry.title,
              channelId: entry.channelId,
              channelName: entry.channelName || sub?.name || '',
              thumbnail: entry.thumbnail,
              published: entry.published,
              detectedAt: now,
              read: false,
            });
          }
          if (entry.publishedMs > maxPub) maxPub = entry.publishedMs;
        }
        if (maxPub > prevBaseline) {
          seen[channelId] = maxPub;
          seenChanged = true;
        }
      }

      if (seenChanged) saveNotifSeenMap(seen);

      if (newlyAdded.length > 0) {
        const merged = [...newlyAdded, ...existingList].sort((a, b) => {
          const ta = Date.parse(a.published) || a.detectedAt || 0;
          const tb = Date.parse(b.published) || b.detectedAt || 0;
          return tb - ta;
        });
        saveNotifications(merged);
        updateNotifBadge();
        sendDesktopAlertsForNewVideos(newlyAdded);
      }

      notifLastCheckAt = Date.now();
    } catch (e) {
      console.warn('checkForNewVideos failed:', e);
    } finally {
      notifCheckInFlight = null;
      setCheckingIndicator(false);
      if (notifPanelOpen) renderNotificationsList();

      if (notifPendingBaselineIds.size > 0) {
        const queued = [...notifPendingBaselineIds];
        notifPendingBaselineIds.clear();
        checkForNewVideos({ baselineOnlyIds: queued });
      }
    }
  })();

  notifCheckInFlight = run;
  return run;
}

function buildNotifRow(item, subAvatarMap) {
  const row = document.createElement('div');
  row.className = 'notif-row' + (item.read ? ' read' : '');
  row.dataset.videoId = item.videoId;
  row.tabIndex = 0;

  const dot = document.createElement('span');
  dot.className = 'notif-dot';
  dot.setAttribute('aria-hidden', 'true');

  const fallbackThumb = normalizeYtThumbnail(item.thumbnail, item.videoId);
  const subAv = subAvatarMap.get(item.channelId);
  const av = document.createElement('img');
  av.className = 'notif-avatar';
  av.loading = 'lazy';
  av.alt = '';
  av.src = subAv || fallbackThumb;
  av.addEventListener('error', () => {
    if (fallbackThumb && av.src !== fallbackThumb) av.src = fallbackThumb;
  });

  const body = document.createElement('div');
  body.className = 'notif-body';
  const msg = document.createElement('div');
  msg.className = 'notif-msg';
  const chanLabel = item.channelName || 'Channel';
  msg.textContent = `${chanLabel} uploaded: ${item.title || 'New video'}`;

  const time = document.createElement('div');
  time.className = 'notif-time';
  const pubTs = Date.parse(item.published) || item.detectedAt || 0;
  time.textContent = formatRelativeTime(pubTs);
  body.append(msg, time);

  const thumb = document.createElement('img');
  thumb.className = 'notif-thumb';
  thumb.loading = 'lazy';
  thumb.alt = '';
  thumb.src = fallbackThumb;
  const stdFallback = `https://i.ytimg.com/vi/${encodeURIComponent(item.videoId)}/hqdefault.jpg`;
  thumb.addEventListener('error', () => {
    if (thumb.src !== stdFallback) thumb.src = stdFallback;
  });

  const dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'notif-dismiss';
  dismissBtn.title = 'Dismiss notification';
  dismissBtn.setAttribute('aria-label', 'Dismiss notification');
  dismissBtn.textContent = '✕';
  dismissBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dismissNotification(item.videoId);
  });

  row.addEventListener('click', () => playNotificationVideo(item));
  row.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      playNotificationVideo(item);
    }
  });

  row.append(dot, av, body, thumb, dismissBtn);
  return row;
}

function ensureNotificationsPanel() {
  let panel = document.getElementById('notif-panel');
  if (panel) return panel;

  panel = document.createElement('section');
  panel.id = 'notif-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Notifications');
  panel.innerHTML = `
    <div class="notif-head">
      <h2 class="notif-title">Notifications</h2>
      <div class="notif-head-actions">
        <button type="button" class="notif-link-btn" id="notif-mark-all">Mark all as read</button>
        <button type="button" class="notif-gear-btn" id="notif-gear-btn" title="Notification settings" aria-label="Notification settings" aria-expanded="false">
          <i class="uil uil-setting"></i>
        </button>
      </div>
    </div>
    <div class="notif-settings" id="notif-settings" hidden>
      <label for="notif-desktop-toggle">Desktop notifications</label>
      <label class="notif-switch">
        <input type="checkbox" id="notif-desktop-toggle">
        <span class="notif-slider"></span>
      </label>
    </div>
    <div class="notif-list" id="notif-list"></div>
    <div class="notif-foot">
      <span class="notif-last-checked" id="notif-last-checked">Last checked: Never</span>
      <button type="button" class="notif-check-btn" id="notif-check-now">Check now</button>
    </div>`;

  panel.addEventListener('click', (e) => e.stopPropagation());

  panel.querySelector('#notif-mark-all').addEventListener('click', markAllNotificationsRead);

  const gearBtn = panel.querySelector('#notif-gear-btn');
  const settingsDrawer = panel.querySelector('#notif-settings');
  const desktopCb = panel.querySelector('#notif-desktop-toggle');

  gearBtn.addEventListener('click', () => {
    notifSettingsOpen = !notifSettingsOpen;
    settingsDrawer.hidden = !notifSettingsOpen;
    gearBtn.classList.toggle('active', notifSettingsOpen);
    gearBtn.setAttribute('aria-expanded', String(notifSettingsOpen));
    if (notifSettingsOpen) desktopCb.checked = getNotifSettings().desktop;
  });

  desktopCb.checked = getNotifSettings().desktop;
  desktopCb.addEventListener('change', () => {
    saveNotifSettings({ desktop: desktopCb.checked });
    window.dispatchEvent(new CustomEvent('mytube-settings-changed', {
      detail: { key: 'desktopNotifications', value: desktopCb.checked },
    }));
  });

  panel.querySelector('#notif-check-now').addEventListener('click', () => {
    checkForNewVideos({ force: true });
  });

  document.body.appendChild(panel);
  return panel;
}

function renderNotificationsList() {
  const panel = ensureNotificationsPanel();
  const listEl = panel.querySelector('#notif-list');
  const markAllBtn = panel.querySelector('#notif-mark-all');
  if (!listEl) return;

  if (notifObserver) {
    notifObserver.disconnect();
    notifObserver = null;
  }

  const items = getNotifications();
  const subs = getSubscriptions();
  const hasUnread = items.some((n) => !n.read);
  if (markAllBtn) markAllBtn.disabled = !hasUnread;

  panel.querySelector('#notif-desktop-toggle').checked = getNotifSettings().desktop;
  setCheckingIndicator(Boolean(notifCheckInFlight));

  listEl.innerHTML = '';
  notifRenderedCount = 0;

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'notif-empty';
    empty.textContent = subs.length === 0
      ? 'You have no subscriptions yet. Subscribe to channels and new videos will show up here.'
      : 'No notifications yet. Subscribe to channels and new videos will show up here.';
    listEl.appendChild(empty);
    return;
  }

  const subAvatarMap = new Map(subs.map((s) => [s.id, s.avatar || s.logo || '']));

  const appendChunk = () => {
    const end = Math.min(items.length, notifRenderedCount + NOTIF_CHUNK);
    for (let i = notifRenderedCount; i < end; i++) {
      listEl.appendChild(buildNotifRow(items[i], subAvatarMap));
    }
    notifRenderedCount = end;
  };

  appendChunk();

  if (notifRenderedCount < items.length) {
    const sentinel = document.createElement('div');
    sentinel.id = 'notif-sentinel';
    listEl.appendChild(sentinel);
    notifObserver = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      if (!panel.isConnected) {
        notifObserver?.disconnect();
        return;
      }
      sentinel.remove();
      appendChunk();
      if (notifRenderedCount < items.length) {
        listEl.appendChild(sentinel);
      } else {
        notifObserver?.disconnect();
        notifObserver = null;
      }
    }, { root: listEl, rootMargin: '150px' });
    notifObserver.observe(sentinel);
  }
}

function openNotificationsPanel() {
  const panel = ensureNotificationsPanel();
  notifPanelOpen = true;
  renderNotificationsList();
  panel.classList.add('open');
}

function closeNotificationsPanel() {
  notifPanelOpen = false;
  notifSettingsOpen = false;
  const panel = document.getElementById('notif-panel');
  if (panel) {
    panel.classList.remove('open');
    const settingsDrawer = panel.querySelector('#notif-settings');
    const gearBtn = panel.querySelector('#notif-gear-btn');
    if (settingsDrawer) settingsDrawer.hidden = true;
    if (gearBtn) {
      gearBtn.classList.remove('active');
      gearBtn.setAttribute('aria-expanded', 'false');
    }
  }
  if (notifObserver) {
    notifObserver.disconnect();
    notifObserver = null;
  }
}

function toggleNotificationsPanel() {
  if (notifPanelOpen) closeNotificationsPanel();
  else openNotificationsPanel();
}

function initNotifications() {
  updateNotifBadge();

  if (typeof window.toggleSubscription === 'function') {
    const origToggleSub = window.toggleSubscription;
    window.toggleSubscription = function (channel) {
      const subscribed = origToggleSub.apply(this, arguments);
      if (channel?.id) {
        if (subscribed) checkForNewVideos({ baselineOnlyIds: [channel.id] });
        else removeChannelNotifications(channel.id);
      }
      return subscribed;
    };
  }

  const bellBtn = document.getElementById('notif-bell-btn');
  if (bellBtn) {
    bellBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof dismissWatchToMini === 'function' && typeof playerOpen === 'function' && playerOpen() && !(typeof isMinimizedPlayer === 'function' && isMinimizedPlayer())) {
        dismissWatchToMini();
      }
      toggleNotificationsPanel();
    });
  }

  document.addEventListener('click', (e) => {
    if (!notifPanelOpen) return;
    if (e.target.closest('#notif-panel') || e.target.closest('#notif-bell-btn')) return;
    closeNotificationsPanel();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && notifPanelOpen) {
      e.preventDefault();
      closeNotificationsPanel();
    }
  });

  if (typeof window.api?.onNotificationClick === 'function') {
    window.api.onNotificationClick((videoId) => {
      if (videoId) {
        const notif = getNotifications().find((n) => n.videoId === videoId);
        if (notif) {
          playNotificationVideo(notif);
        } else if (typeof playVideo === 'function') {
          playVideo({
            id: videoId,
            title: 'YouTube Video',
            channel: '',
            channelId: '',
            channelLogo: '',
            thumbnail: `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`,
            durationSeconds: 0,
            isLive: false,
          });
        }
      } else {
        openNotificationsPanel();
      }
    });
  }

  setTimeout(() => { checkForNewVideos(); }, NOTIF_STARTUP_DELAY_MS);
  scheduleNotifInterval();

  window.addEventListener('mytube-settings-changed', (e) => {
    if (e.detail?.key === 'notifIntervalMinutes') scheduleNotifInterval();
    if (e.detail?.key === 'desktopNotifications') {
      const toggle = document.getElementById('notif-desktop-toggle');
      if (toggle) toggle.checked = Boolean(e.detail.value);
    }
  });
}

initNotifications();
