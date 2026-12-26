import crypto from 'node:crypto';
import { normalizeShortLockup } from './shorts.js';
import { toCard } from './toCard.js';

const CHANNEL_ID_RE = /^UC[\w-]{22}$/;
const VIDEO_ID_RE = /^[\w-]{11}$/;
const PLAYLIST_ID_RE = /^[\w-]{10,64}$/;
const FEED_ID_RE = /^[a-f0-9-]{8,64}$/i;
const MAX_HOME_FEEDS = 16;
const HOME_FEED_TTL_MS = 10 * 60 * 1000;

const channelHomeFeeds = new Map();

function txt(v) {
  return v == null ? '' : String(v).trim();
}

function safeHttpsUrl(raw) {
  if (typeof raw !== 'string') return '';
  let s = raw.trim();
  if (!s) return '';
  if (s.startsWith('//')) s = `https:${s}`;
  if (!s.startsWith('https://')) return '';
  try {
    const parsed = new URL(s);
    return parsed.protocol === 'https:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function bestHttpsImage(thumbs) {
  if (!Array.isArray(thumbs) || thumbs.length === 0) return '';
  const best = thumbs.reduce((a, b) => ((b?.width ?? 0) > (a?.width ?? 0) ? b : a));
  return safeHttpsUrl(best?.url ?? '');
}

function pruneHomeFeeds() {
  const now = Date.now();
  for (const [k, entry] of channelHomeFeeds.entries()) {
    if (!entry || entry.expiresAt <= now) channelHomeFeeds.delete(k);
  }
  while (channelHomeFeeds.size > MAX_HOME_FEEDS) {
    const oldest = channelHomeFeeds.keys().next().value;
    channelHomeFeeds.delete(oldest);
  }
}

function saveHomeFeed(feedId, entry) {
  pruneHomeFeeds();
  channelHomeFeeds.set(feedId, { ...entry, expiresAt: Date.now() + HOME_FEED_TTL_MS });
  pruneHomeFeeds();
}

function mapVideoLockup(node, info, lockupToCard) {
  if (!node) return null;
  if (node.type === 'LockupView') {
    const card = lockupToCard?.(node, info);
    if (!card || !VIDEO_ID_RE.test(String(card.id || ''))) return null;
    const rawThumb = bestHttpsImage(node.content_image?.image)
      || bestHttpsImage(node.content_image?.primary_thumbnail?.image)
      || safeHttpsUrl(card.thumbnail);
    return {
      ...card,
      thumbnail: rawThumb || `https://i.ytimg.com/vi/${card.id}/hq720.jpg`,
      channelLogo: safeHttpsUrl(card.channelLogo),
    };
  }
  if (node.video_id || node.type === 'Video' || node.type === 'GridVideo') {
    const card = toCard(node);
    if (!card?.id || !VIDEO_ID_RE.test(String(card.id))) return null;
    return {
      ...card,
      channel: card.channel || info.name,
      channelId: card.channelId || info.id,
      channelLogo: safeHttpsUrl(card.channelLogo || info.logo),
      thumbnail: safeHttpsUrl(card.thumbnail) || `https://i.ytimg.com/vi/${card.id}/hq720.jpg`,
    };
  }
  return null;
}

function mapPlaylistNode(node, playlistToCard) {
  if (!node) return null;
  if (node.type === 'LockupView' && node.content_type === 'PLAYLIST') {
    const id = String(node.content_id || '').trim();
    if (!PLAYLIST_ID_RE.test(id)) return null;
    let count = '';
    const overlays = [
      ...(node.content_image?.overlays ?? []),
      ...(node.content_image?.primary_thumbnail?.overlays ?? []),
    ];
    for (const ov of overlays) {
      for (const b of ov?.badges ?? []) {
        if (b?.text) { count = txt(b.text); break; }
      }
      if (count) break;
    }
    return {
      id,
      title: txt(node.metadata?.title?.text) || 'Playlist',
      thumbnail: bestHttpsImage(node.content_image?.primary_thumbnail?.image)
        || bestHttpsImage(node.content_image?.image),
      count,
    };
  }
  if (node.type === 'GridPlaylist' || node.type === 'Playlist' || node.playlist_id) {
    const mapped = playlistToCard?.(node);
    const id = String(mapped?.id || node.id || '').trim();
    if (!PLAYLIST_ID_RE.test(id)) return null;
    return {
      id,
      title: txt(mapped?.title || node.title?.text) || 'Playlist',
      thumbnail: safeHttpsUrl(mapped?.thumbnail) || bestHttpsImage(node.thumbnails),
      count: txt(mapped?.count),
    };
  }
  return null;
}

function mapGridChannel(node) {
  const id = String(node?.id || node?.channel_id || '').trim();
  if (!CHANNEL_ID_RE.test(id)) return null;
  const name = txt(node.author?.name || node.title?.text || node.name);
  if (!name) return null;
  return {
    id,
    name,
    avatar: bestHttpsImage(node.author?.thumbnails || node.thumbnails),
    subsText: txt(node.subscribers),
    videosText: txt(node.video_count),
  };
}

function mapFeaturedVideo(node, info) {
  const id = String(node?.id || '').trim();
  if (!VIDEO_ID_RE.test(id)) return null;
  const title = txt(node.title);
  if (!title) return null;
  return {
    id,
    title,
    description: txt(node.description),
    viewsText: txt(node.view_count),
    publishedText: txt(node.published_time),
    thumbnail: `https://i.ytimg.com/vi/${id}/hq720.jpg`,
    channel: info.name,
    channelId: info.id,
    channelLogo: safeHttpsUrl(info.logo),
    durationSeconds: 0,
    isLive: false,
  };
}

function parseShelfNode(shelf, info, lockupToCard, playlistToCard) {
  const title = txt(shelf?.title);
  const rawItems = shelf?.content?.items || shelf?.items || [];
  if (!Array.isArray(rawItems) || rawItems.length === 0) return null;

  const firstKnown = rawItems.find((x) => x && x.type !== 'Post');
  if (!firstKnown) return null;

  if (firstKnown.type === 'GridChannel') {
    const items = rawItems.map(mapGridChannel).filter(Boolean);
    return items.length ? { type: 'channels', title: title || 'Featured channels', items } : null;
  }

  if (firstKnown.type === 'ShortsLockupView' || firstKnown.type === 'ReelItem') {
    const items = rawItems
      .map((s) => normalizeShortLockup(s, info))
      .filter((s) => s && (s.thumbnail = safeHttpsUrl(s.thumbnail) || `https://i.ytimg.com/vi/${s.id}/frame0.jpg`));
    return items.length ? { type: 'shorts', title: title || 'Shorts', items } : null;
  }

  if (firstKnown.type === 'GridPlaylist' || firstKnown.type === 'Playlist'
    || (firstKnown.type === 'LockupView' && firstKnown.content_type === 'PLAYLIST')) {
    const items = rawItems.map((p) => mapPlaylistNode(p, playlistToCard)).filter(Boolean);
    return items.length ? { type: 'playlists', title: title || 'Playlists', items } : null;
  }

  const videoItems = [];
  const playlistItems = [];
  for (const raw of rawItems) {
    if (!raw) continue;
    const pl = mapPlaylistNode(raw, playlistToCard);
    if (pl) { playlistItems.push(pl); continue; }
    const vid = mapVideoLockup(raw, info, lockupToCard);
    if (vid) videoItems.push(vid);
  }
  if (videoItems.length > 0) {
    return { type: 'videos', title: title || 'Videos', items: videoItems };
  }
  if (playlistItems.length > 0) {
    return { type: 'playlists', title: title || 'Playlists', items: playlistItems };
  }
  return null;
}

function parseHomeSections(nodes, info, lockupToCard, playlistToCard) {
  const sections = [];
  for (const top of nodes || []) {
    if (!top) continue;
    const children = top.type === 'ItemSection' && Array.isArray(top.contents) ? top.contents : [top];
    for (const node of children) {
      if (!node || node.type === 'ContinuationItem') continue;
      if (node.type === 'ChannelVideoPlayer') {
        const feat = mapFeaturedVideo(node, info);
        if (feat) sections.push({ type: 'featured', title: '', items: [feat] });
        continue;
      }
      if (node.type === 'ChannelFeaturedContent') {
        const parsed = parseShelfNode({ title: node.title, items: node.items }, info, lockupToCard, playlistToCard);
        if (parsed) sections.push(parsed);
        continue;
      }
      if (node.type === 'ReelShelf') {
        const items = (node.items || [])
          .map((s) => normalizeShortLockup(s, info))
          .filter((s) => s && (s.thumbnail = safeHttpsUrl(s.thumbnail) || `https://i.ytimg.com/vi/${s.id}/frame0.jpg`));
        if (items.length) sections.push({ type: 'shorts', title: txt(node.title) || 'Shorts', items });
        continue;
      }
      if (node.type === 'Shelf') {
        const parsed = parseShelfNode(node, info, lockupToCard, playlistToCard);
        if (parsed) sections.push(parsed);
      }
    }
  }
  return sections;
}

export function registerChannelTabHandlers({ ipcMain, getYT, withRetry, lockupToCard, playlistToCard, getOpenChannel }) {
  ipcMain.handle('get-channel-home', async (_e, channelId) => {
    const id = String(channelId || '').trim();
    if (!CHANNEL_ID_RE.test(id)) {
      return { hasHome: false, sections: [], feedId: null, hasMore: false, error: 'Invalid channel id' };
    }

    try {
      const yt = await getYT();
      const cachedCh = typeof getOpenChannel === 'function' ? getOpenChannel(id) : null;
      const channel = cachedCh || (await withRetry(() => yt.getChannel(id)));
      if (!channel?.has_home) {
        return { hasHome: false, sections: [], feedId: null, hasMore: false };
      }

      const name = txt(channel.header?.content?.title?.text || channel.header?.author?.name || channel.metadata?.title);
      const logo = bestHttpsImage(
        channel.header?.content?.image?.avatar?.image
        || channel.header?.author?.thumbnails
        || channel.metadata?.thumbnail
      );
      const info = { id, name, logo };

      const home = await withRetry(() => channel.getHome());
      const contentNodes = home.current_tab?.content?.contents || [];
      const sections = parseHomeSections(contentNodes, info, lockupToCard, playlistToCard);
      const hasMore = Boolean(home.has_continuation);
      let feedId = null;
      if (hasMore) {
        feedId = crypto.randomUUID();
        saveHomeFeed(feedId, { feed: home, info });
      }
      return { hasHome: true, sections, feedId, hasMore };
    } catch (err) {
      console.warn('[ChannelHome] Failed to load Home tab:', err?.message || err);
      return {
        hasHome: true,
        sections: [],
        feedId: null,
        hasMore: false,
        error: 'Could not load Home tab. Check your connection and try again.',
      };
    }
  });

  ipcMain.handle('get-channel-home-more', async (_e, feedId) => {
    const key = String(feedId || '').trim();
    if (!FEED_ID_RE.test(key)) return { sections: [], hasMore: false };
    pruneHomeFeeds();
    const entry = channelHomeFeeds.get(key);
    if (!entry || !entry.feed?.has_continuation) {
      channelHomeFeeds.delete(key);
      return { sections: [], hasMore: false };
    }

    try {
      const next = await withRetry(() => entry.feed.getContinuation());
      const rawNodes = next.contents?.contents || next.contents?.items || [];
      const sections = parseHomeSections(rawNodes, entry.info, lockupToCard, playlistToCard);
      const hasMore = Boolean(next.has_continuation);
      if (hasMore) {
        saveHomeFeed(key, { feed: next, info: entry.info });
      } else {
        channelHomeFeeds.delete(key);
      }
      return { sections, hasMore };
    } catch (err) {
      console.warn('[ChannelHome] Continuation failed:', err?.message || err);
      return { sections: [], hasMore: false, error: 'Could not load more sections.' };
    }
  });
}
