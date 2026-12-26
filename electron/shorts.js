import crypto from 'node:crypto';

const CHANNEL_ID_RE = /^UC[\w-]{22}$/;
const VIDEO_ID_RE = /^[\w-]{11}$/;
const FEED_ID_RE = /^[a-f0-9-]{8,64}$/i;
const MAX_CHANNEL_FEEDS = 16;
const MAX_SHORTS_FEEDS = 10;
const PREFETCH_TTL_MS = 2 * 60 * 1000;
const MAX_PREFETCH_ENTRIES = 12;

const SHORTS_SEED_TOPICS = [
  'gaming', 'funny', 'music', 'tech', 'science',
  'comedy', 'minecraft', 'cooking', 'coding', 'sports',
];

const channelShortsFeeds = new Map();
const shortsFeedStore = new Map();
const streamPrefetchCache = new Map();

function fixThumbUrl(url) {
  if (typeof url !== 'string') return '';
  return url.startsWith('//') ? `https:${url}` : url;
}

function saveChannelFeed(feedId, entry) {
  if (channelShortsFeeds.size >= MAX_CHANNEL_FEEDS) {
    const oldest = channelShortsFeeds.keys().next().value;
    channelShortsFeeds.delete(oldest);
  }
  channelShortsFeeds.set(feedId, entry);
}

function saveShortsFeed(feedId, entry) {
  if (shortsFeedStore.size >= MAX_SHORTS_FEEDS) {
    const oldest = shortsFeedStore.keys().next().value;
    shortsFeedStore.delete(oldest);
  }
  shortsFeedStore.set(feedId, entry);
}

function prunePrefetchCache() {
  const now = Date.now();
  for (const [k, v] of streamPrefetchCache.entries()) {
    if (v.expiresAt && v.expiresAt <= now) streamPrefetchCache.delete(k);
  }
  while (streamPrefetchCache.size > MAX_PREFETCH_ENTRIES) {
    const oldest = streamPrefetchCache.keys().next().value;
    streamPrefetchCache.delete(oldest);
  }
}

export async function consumePrefetchedShortStream(videoId) {
  const id = String(videoId || '').trim();
  if (!VIDEO_ID_RE.test(id)) return null;
  const entry = streamPrefetchCache.get(id);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    streamPrefetchCache.delete(id);
    return null;
  }
  if (entry.data) {
    streamPrefetchCache.delete(id);
    return entry.data;
  }
  if (entry.promise) {
    try {
      const data = await entry.promise;
      streamPrefetchCache.delete(id);
      return data || null;
    } catch {
      streamPrefetchCache.delete(id);
      return null;
    }
  }
  return null;
}

export function normalizeShortLockup(item, channelInfo = null) {
  if (!item) return null;
  let id = item.on_tap_endpoint?.payload?.videoId || item.id || '';
  if (!id && typeof item.entity_id === 'string' && item.entity_id.startsWith('shorts-shelf-item-')) {
    id = item.entity_id.slice('shorts-shelf-item-'.length);
  }
  if (!VIDEO_ID_RE.test(String(id))) return null;

  const title = (item.overlay_metadata?.primary_text?.text || item.title?.text || '').trim() || 'Short';

  let viewsText = (item.overlay_metadata?.secondary_text?.text || item.views?.text || '').trim();
  if (!viewsText && typeof item.accessibility_text === 'string') {
    const m = item.accessibility_text.match(/,\s*([^,]+?\bviews?)\s*(?:-|•|$)/i)
      || item.accessibility_text.match(/\b([\d.,]+(?:\s*(?:thousand|million|billion|[KMB]))?\s+views?)\b/i);
    if (m) viewsText = m[1].trim();
  }

  const rawThumb = item.thumbnail_view_model?.image?.[0]?.url
    || item.on_tap_endpoint?.payload?.thumbnail?.thumbnails?.[0]?.url
    || item.thumbnail?.[0]?.url
    || item.thumbnails?.[0]?.url
    || '';
  const thumbnail = fixThumbUrl(rawThumb) || `https://i.ytimg.com/vi/${id}/frame0.jpg`;

  return {
    id,
    title,
    viewsText,
    thumbnail,
    channel: channelInfo?.name || '',
    channelId: channelInfo?.id || '',
    channelLogo: channelInfo?.logo || '',
    isShort: true,
  };
}

function extractWatchNextItems(watchNextFeed, seen) {
  const out = [];
  for (const ep of watchNextFeed || []) {
    const urlMatch = typeof ep?.metadata?.url === 'string'
      ? ep.metadata.url.match(/\/shorts\/([\w-]{11})/)
      : null;
    const id = String(ep?.payload?.videoId || urlMatch?.[1] || '').trim();
    if (!VIDEO_ID_RE.test(id) || seen.has(id)) continue;
    seen.add(id);

    const vd = ep?.payload?.unserializedPrefetchData?.playerResponse?.videoDetails;
    const rawThumb = ep?.payload?.thumbnail?.thumbnails?.[0]?.url || '';
    out.push({
      id,
      title: String(vd?.title || '').trim(),
      channel: String(vd?.author || '').trim(),
      channelId: String(vd?.channelId || '').trim(),
      channelLogo: '',
      thumbnail: fixThumbUrl(rawThumb) || `https://i.ytimg.com/vi/${id}/frame0.jpg`,
      isShort: true,
    });
  }
  return out;
}

async function findSeedShort(yt, withRetry, seen = new Set()) {
  const startIdx = Math.floor(Math.random() * SHORTS_SEED_TOPICS.length);
  for (let offset = 0; offset < 3; offset++) {
    const topic = SHORTS_SEED_TOPICS[(startIdx + offset) % SHORTS_SEED_TOPICS.length];
    try {
      const sr = await withRetry(() => yt.search(topic, { type: 'shorts' }));
      for (const raw of sr?.videos || []) {
        const card = normalizeShortLockup(raw);
        if (card && !seen.has(card.id)) return card;
      }
    } catch (e) {
      console.warn(`[Shorts] seed search(${topic}) failed:`, e?.message || e);
    }
  }
  return null;
}

function collectChannelShorts(feed, info, seen) {
  const list = [];
  for (const item of feed?.videos || []) {
    const card = normalizeShortLockup(item, info);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id);
    list.push(card);
  }
  return list;
}

export function registerShortsHandlers({ ipcMain, getYT, withRetry, buildStream }) {
  ipcMain.handle('channel-shorts', async (_e, channelId) => {
    const id = String(channelId || '').trim();
    if (!CHANNEL_ID_RE.test(id)) throw new Error('Invalid channel id');

    const yt = await getYT();
    const channel = await withRetry(() => yt.getChannel(id));
    const metaName = channel.header?.author?.name
      || channel.header?.content?.title?.text
      || channel.metadata?.title
      || '';
    const rawAvatar = channel.header?.author?.thumbnails?.[0]?.url
      || channel.header?.content?.image?.avatar?.image?.[0]?.url
      || channel.metadata?.thumbnail?.[0]?.url
      || '';
    const info = { id, name: String(metaName || ''), logo: fixThumbUrl(rawAvatar) };

    if (!channel.has_shorts) {
      return { feedId: null, items: [], hasMore: false };
    }
    const shortsFeed = await withRetry(() => channel.getShorts());
    const feedId = crypto.randomUUID();
    const seen = new Set();
    const items = collectChannelShorts(shortsFeed, info, seen);

    saveChannelFeed(feedId, { feed: shortsFeed, info, seen });
    return { feedId, items, hasMore: Boolean(shortsFeed.has_continuation) };
  });

  ipcMain.handle('channel-shorts-more', async (_e, feedId) => {
    const key = String(feedId || '').trim();
    if (!FEED_ID_RE.test(key)) return { items: [], hasMore: false };
    const entry = channelShortsFeeds.get(key);
    if (!entry || !entry.feed?.has_continuation) {
      return { items: [], hasMore: false };
    }
    const next = await withRetry(() => entry.feed.getContinuation());
    entry.feed = next;
    const items = collectChannelShorts(next, entry.info, entry.seen);
    return { items, hasMore: Boolean(next.has_continuation) };
  });

  ipcMain.handle('get-shorts-feed', async () => {
    const yt = await getYT();
    const seed = await findSeedShort(yt, withRetry);
    if (!seed) throw new Error('Could not find a Short to start feed');

    const sInfo = await withRetry(() => yt.getShortsVideoInfo(seed.id));
    const seen = new Set([seed.id]);
    const seedEntry = {
      id: seed.id,
      title: String(sInfo.basic_info?.title || seed.title || '').trim(),
      channel: String(sInfo.basic_info?.author || seed.channel || '').trim(),
      channelId: String(sInfo.basic_info?.channel_id || '').trim(),
      channelLogo: '',
      thumbnail: fixThumbUrl(sInfo.basic_info?.thumbnail?.[0]?.url || seed.thumbnail) || `https://i.ytimg.com/vi/${seed.id}/frame0.jpg`,
      isShort: true,
    };

    const items = [seedEntry, ...extractWatchNextItems(sInfo.watch_next_feed, seen)];
    const feedId = crypto.randomUUID();
    saveShortsFeed(feedId, { sInfo, seen });
    return { feedId, items, hasMore: Boolean(sInfo.wn_has_continuation) };
  });

  ipcMain.handle('get-shorts-more', async (_e, feedId) => {
    const key = String(feedId || '').trim();
    if (!FEED_ID_RE.test(key)) return { items: [], hasMore: false };
    const entry = shortsFeedStore.get(key);
    if (!entry) return { items: [], hasMore: false };

    const items = [];
    const yt = await getYT();
    let tries = 0;
    while (items.length === 0 && tries < 3) {
      tries++;
      if (entry.sInfo?.wn_has_continuation) {
        const next = await withRetry(() => entry.sInfo.getWatchNextContinuation());
        entry.sInfo = next;
        items.push(...extractWatchNextItems(next.watch_next_feed, entry.seen));
      } else {
        const freshSeed = await findSeedShort(yt, withRetry, entry.seen);
        if (!freshSeed) break;
        const sInfo = await withRetry(() => yt.getShortsVideoInfo(freshSeed.id));
        entry.seen.add(freshSeed.id);
        entry.sInfo = sInfo;
        items.push(
          {
            id: freshSeed.id,
            title: String(sInfo.basic_info?.title || freshSeed.title || '').trim(),
            channel: String(sInfo.basic_info?.author || '').trim(),
            channelId: String(sInfo.basic_info?.channel_id || '').trim(),
            channelLogo: '',
            thumbnail: fixThumbUrl(sInfo.basic_info?.thumbnail?.[0]?.url || freshSeed.thumbnail),
            isShort: true,
          },
          ...extractWatchNextItems(sInfo.watch_next_feed, entry.seen),
        );
      }
    }

    return {
      items,
      hasMore: Boolean(entry.sInfo?.wn_has_continuation || items.length > 0),
    };
  });

  ipcMain.handle('prefetch-short-stream', async (_e, videoId) => {
    const id = String(videoId || '').trim();
    if (!VIDEO_ID_RE.test(id) || typeof buildStream !== 'function') return false;
    prunePrefetchCache();
    const existing = streamPrefetchCache.get(id);
    if (existing && existing.expiresAt > Date.now()) return true;

    const record = { expiresAt: Date.now() + PREFETCH_TTL_MS, data: null, promise: null };
    record.promise = buildStream(id, [])
      .then((data) => {
        record.data = data;
        record.expiresAt = Date.now() + PREFETCH_TTL_MS;
        return data;
      })
      .catch((err) => {
        console.warn(`[Shorts] prefetch failed for ${id}:`, err?.message || err);
        streamPrefetchCache.delete(id);
        return null;
      });
    streamPrefetchCache.set(id, record);
    return true;
  });
}
