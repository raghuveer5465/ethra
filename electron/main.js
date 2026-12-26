import { app, BrowserWindow, ipcMain, session, Notification, net } from 'electron';
import { getYT, getPlayerYT, getVideoInfoClass, getConstants } from './youtube.js';
import { buildSabrFormat } from 'googlevideo/utils';
import { toCard } from './toCard.js';
import { fileURLToPath } from 'node:url';
import { generatePoToken } from './poToken.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { registerShortsHandlers, consumePrefetchedShortStream } from './shorts.js';
import { registerChannelTabHandlers } from './channel-tabs.js';
import { registerHomeShelfHandlers } from './home-shelves.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let mainWindow = null;
function getWindowIconPath() {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const baseDir = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
  return path.join(baseDir, 'build', iconFile);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1920,
    height: 1080,
    show: false,
    backgroundColor: '#0f0f0f',
    icon: getWindowIconPath(),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), backgroundThrottling: false }
  });
  mainWindow = win;
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, '..', 'index.html'));
}

let searchState = null;

function collectVideos(state, list) {
  for (const v of list) {
    if (v.type !== 'Video') continue;
    const card = toCard(v);
    if (!card.id || state.seen.has(card.id)) continue;
    state.seen.add(card.id);
    state.pool.push(card);
  }
}

function fixProtoUrl(url) {
  if (typeof url !== 'string') return '';
  return url.startsWith('//') ? 'https:' + url : url;
}

function collectSearchEntries(state, results) {
  if (!results) return;
  if (state.type === 'channel') {
    for (const c of results.channels || []) {
      if (!c?.id || state.seen.has(c.id)) continue;
      state.seen.add(c.id);
      const rawThumb = c.author?.best_thumbnail?.url || c.author?.thumbnails?.[0]?.url || '';
      state.pool.push({
        id: c.id,
        resultType: 'channel',
        name: c.author?.name?.trim() || 'Channel',
        title: c.author?.name?.trim() || 'Channel',
        handle: c.subscriber_count?.text || '',
        subs: c.video_count?.text || '',
        avatar: fixProtoUrl(rawThumb),
        thumbnail: fixProtoUrl(rawThumb),
      });
    }
    return;
  }
  if (state.type === 'playlist') {
    for (const p of results.playlists || []) {
      const pid = p?.content_id || p?.id;
      if (!pid || state.seen.has(pid)) continue;
      state.seen.add(pid);
      const rawThumb = p.content_image?.image?.[0]?.url
        || p.content_image?.primary_thumbnail?.image?.[0]?.url
        || p.thumbnails?.[0]?.url
        || '';
      state.pool.push({
        id: pid,
        resultType: 'playlist',
        title: p.metadata?.title?.text?.trim() || p.title?.text?.trim() || 'Playlist',
        count: p.video_count?.text || 'Playlist',
        thumbnail: fixProtoUrl(rawThumb),
      });
    }
    return;
  }
  collectVideos(state, results.videos || []);
}

async function fillSearchPool(state, minCount) {
  let pages = 0;
  while (state.pool.length < minCount && state.results.has_continuation && pages < 3) {
    state.results = await state.results.getContinuation();
    collectSearchEntries(state, state.results);
    pages++;
  }
}

const UPLOAD_DATES = ['today', 'week', 'month', 'year'];
const SEARCH_TYPES = ['video', 'shorts', 'channel', 'playlist', 'movie'];
const DURATIONS = ['under_three_mins', 'three_to_twenty_mins', 'over_twenty_mins'];
const PRIORITIZE_OPTIONS = ['relevance', 'popularity'];
const SEARCH_FEATURES = ['hd', 'subtitles', 'creative_commons', '3d', 'live', 'purchased', '4k', '360', 'location', 'hdr', 'vr180'];

ipcMain.handle('search', async (event, q, filters = {}) => {
  const query = String(q || '').trim();
  if (!query) throw new Error('q is required');

  const f = {};
  if (UPLOAD_DATES.includes(filters?.upload_date)) f.upload_date = filters.upload_date;
  if (SEARCH_TYPES.includes(filters?.type)) f.type = filters.type;
  if (DURATIONS.includes(filters?.duration)) f.duration = filters.duration;
  if (filters?.prioritize === 'popularity') f.prioritize = 'popularity';
  if (Array.isArray(filters?.features)) {
    const cleanFeatures = [...new Set(filters.features.filter((feat) => SEARCH_FEATURES.includes(feat)))];
    if (cleanFeatures.length > 0) f.features = cleanFeatures;
  }

  const yt = await getYT();
  const results = await yt.search(query, f);

  const state = { results, pool: [], seen: new Set(), type: f.type || 'all' };
  collectSearchEntries(state, results);
  await fillSearchPool(state, 12);

  searchState = state;
  return state.pool.splice(0, 12);
});

ipcMain.handle('suggest', async (_e, q) => {
  const query = String(q ?? '').trim().slice(0, 100);
  if (!query) return [];
  try {
    const yt = await getYT();
    return (await yt.getSearchSuggestions(query)).slice(0, 8);
  } catch {
    return [];
  }
});

ipcMain.handle('search-more', async (event, count = 6) => {
  const state = searchState;
  if (!state) return [];
  await fillSearchPool(state, count);
  if (state !== searchState) return [];
  return state.pool.splice(0, count);
});

const FEED_TOPICS = ['gaming', 'machine learning', 'programming tutorial', 'comedy', 'tech news', 'Artificial Intelligence',
  'music', 'science', 'movie trailers', 'cooking', 'sports highlights', 'travel vlog', 'stand up comedy', 'Beast Boy Shub'];

let feedPool = [];
const feedSeen = new Set();
let topicIndex = 0;

async function refillFeedPool() {
  const yt = await getYT();

  const batchSize = feedPool.length === 0 && topicIndex === 0 ? 2 : 4;
  const batch = [];
  for (let i = 0; i < batchSize; i++) {
    batch.push(FEED_TOPICS[topicIndex % FEED_TOPICS.length]);
    topicIndex++;
  }

  const settled = await Promise.allSettled(batch.map(t => yt.search(t)));
  const fresh = [];
  for (const result of settled) {
    if (result.status !== 'fulfilled') continue;
    for (const v of result.value.videos) {
      if (v.type !== 'Video') continue;
      const card = toCard(v);
      if (!card.id || feedSeen.has(card.id)) continue;
      feedSeen.add(card.id);
      fresh.push(card);
    }
  }
  feedPool.push(...fresh.sort(() => Math.random() - 0.5));
}

ipcMain.handle('feed', async () => {
  feedPool = [];
  feedSeen.clear();
  topicIndex = 0;
  await refillFeedPool();
  if (feedPool.length === 0) throw new Error('Feed failed');
  return feedPool.splice(0, 21);
});

ipcMain.handle('feed-more', async (event, count = 9) => {
  if (feedPool.length < count) await refillFeedPool();
  return feedPool.splice(0, count);
});

function lockupToCard(v, ch = {}) {
  if (v.content_type !== 'VIDEO' || !v.content_id) return null;
  const id = v.content_id;

  let durationSeconds = 0;
  let isLive = false;
  const overlays = [
    ...(v.content_image?.overlays ?? []),
    ...(v.content_image?.primary_thumbnail?.overlays ?? [])
  ];
  for (const overlay of overlays) {
    for (const badge of overlay.badges ?? []) {
      if (badge.badge_style === 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE') {
        isLive = true;
      } else if (/^[\d:,]+$/.test(badge.text ?? '')) {
        durationSeconds = badge.text.replace(/,/g, '').split(':').reduce((t, n) => t * 60 + Number(n), 0);
      }
    }
  }

  let viewsText = '';
  let publishedText = '';
  for (const row of v.metadata?.metadata?.metadata_rows ?? []) {
    for (const part of row.metadata_parts ?? []) {
      const text = part.text?.text ?? '';
      if (/\b(views?|watching)\b/i.test(text)) viewsText = text;
      else if (/\bago\b/i.test(text)) publishedText = text;
    }
  }

  return {
    id,
    title: v.metadata?.title?.text ?? '',
    channel: ch.name ?? '',
    channelId: ch.id ?? '', 
    channelLogo: ch.logo ?? '',
    thumbnail: `https://i.ytimg.com/vi/${id}/hq720.jpg`,
    viewsText, publishedText, durationSeconds, isLive
  };
}

ipcMain.handle('channel', async (event, channelId, channelName = '', channelLogo = '') => {
  const yt = await getYT();
  const channel = await yt.getChannel(String(channelId));
  const tab = await channel.getVideos();
  const info = { id: String(channelId), name: channelName, logo: channelLogo };
  const cards = tab.videos.map(v => lockupToCard(v, info)).filter(Boolean);
  console.log('channel cards:', cards.length);
  return cards;
});

// ---------- Channel page ----------
const txt = (t) => (t == null ? '' : String(t));

const bestImage = (thumbs) => {
  if (!Array.isArray(thumbs) || thumbs.length === 0) return '';
  const t = thumbs.reduce((a, b) => ((b.width ?? 0) > (a.width ?? 0) ? b : a));
  const url = t.url ?? '';
  return url.startsWith('//') ? 'https:' + url : url;
};

function channelHeader(channel) {
  const h = channel.header;
  const meta = channel.metadata ?? {};
  let out = { name: '', handle: '', subs: '', videos: '', avatar: '', banner: '', description: '' };

  if (h?.content) {
    const c = h.content;
    const parts = (c.metadata?.metadata_rows ?? [])
      .flatMap((r) => r.metadata_parts ?? [])
      .map((p) => txt(p.text))
      .filter(Boolean);
    out = {
      name: txt(c.title?.text),
      handle: parts.find((p) => p.startsWith('@')) ?? '',
      subs: parts.find((p) => /subscribers?$/i.test(p)) ?? '',
      videos: parts.find((p) => /^[\d.,KMB]+\s+videos?$/i.test(p)) ?? '',
      avatar: bestImage(c.image?.avatar?.image),
      banner: bestImage(c.banner?.image),
      description: txt(c.description?.description),
    };
  } else if (h) {
    out = {
      name: txt(h.author?.name),
      handle: txt(h.channel_handle),
      subs: txt(h.subscribers),
      videos: txt(h.videos_count),
      avatar: bestImage(h.author?.thumbnails),
      banner: bestImage(h.banner),
      description: '',
    };
  }
  out.name ||= meta.title ?? '';
  out.avatar ||= bestImage(meta.thumbnail);
  out.description ||= meta.description ?? '';
  return out;
}

function playlistToCard(p) {
  const id = p.id ?? p.content_id;
  if (!id) return null;
  return {
    id,
    title: txt(p.title) || txt(p.metadata?.title),
    thumbnail: bestImage(p.thumbnails) || bestImage(p.content_image?.primary_thumbnail?.image),
    count: txt(p.video_count_short) || txt(p.video_count),
  };
}

function playlistVideoToCard(v, logo) {
  const id = v.id ?? v.content_id;
  if (!id) return null;
  return {
    id,
    title: txt(v.title) || txt(v.metadata?.title),
    thumbnail: bestImage(v.thumbnails) || bestImage(v.content_image?.primary_thumbnail?.image),
    channel: txt(v.author?.name),
    channelId: v.author?.id ?? '',
    channelLogo: logo,
    viewsText: '',
    publishedText: '',
    isLive: false,
    durationSeconds: v.duration?.seconds ?? 0,
  };
}

const CHANNEL_ID = /^UC[\w-]{22}$/;
const CHANNEL_TABS = { videos: 'getVideos', live: 'getLiveStreams', playlists: 'getPlaylists' };
let channelCtx = { channel: null, feed: null, kind: 'videos', info: null };

const feedItems = (feed, kind, info) => {
  if (kind === 'playlists') return feed.playlists.map(playlistToCard).filter(Boolean);
  if (kind === 'playlistVideos') return feed.items.map((v) => playlistVideoToCard(v, info?.logo ?? '')).filter(Boolean);
  return feed.videos.map((v) => lockupToCard(v, info)).filter(Boolean);
};

ipcMain.handle('channel-open', async (_e, channelId) => {
  const id = String(channelId);
  if (!CHANNEL_ID.test(id)) throw new Error('bad channel id');
  const yt = await getYT();
  const channel = await withRetry(() => yt.getChannel(id));
  const header = channelHeader(channel);
  const info = { id, name: header.name, logo: header.avatar };
  const tabs = {
    home: Boolean(channel.has_home),
    videos: channel.has_videos,
    shorts: channel.has_shorts,
    live: channel.has_live_streams,
    playlists: channel.has_playlists,
    about: channel.has_about,
  };
  const feed = (!tabs.home && tabs.videos) ? await withRetry(() => channel.getVideos()) : channel;
  channelCtx = { channel, feed: tabs.home ? null : feed, kind: 'videos', info };
  return {
    header,
    tabs,
    items: tabs.home ? [] : feedItems(feed, 'videos', info),
    hasMore: tabs.home ? false : Boolean(feed.has_continuation),
  };
});

ipcMain.handle('channel-tab', async (_e, tab) => {
  const { channel, info } = channelCtx;
  if (!channel) throw new Error('no channel open');
  if (tab === 'about') {
    const about = await withRetry(() => channel.getAbout());
    const m = about.metadata ?? about;
    return {
      about: {
        description: txt(m.description),
        joined: txt(m.joined_date ?? m.joined_channel_date),
        views: txt(m.view_count),
        country: txt(m.country),
      },
    };
  }
  const method = CHANNEL_TABS[tab];
  if (!method) throw new Error('bad tab');
  const feed = await withRetry(() => channel[method]());
  channelCtx.feed = feed;
  channelCtx.kind = tab === 'playlists' ? 'playlists' : 'videos';
  return { items: feedItems(feed, channelCtx.kind, info), hasMore: feed.has_continuation };
});

ipcMain.handle('channel-more', async () => {
  const { feed, kind, info } = channelCtx;
  if (!feed?.has_continuation) return { items: [], hasMore: false };
  const next = await withRetry(() => feed.getContinuation());
  channelCtx.feed = next;
  return { items: feedItems(next, kind, info), hasMore: next.has_continuation };
});

ipcMain.handle('playlist', async (_e, playlistId) => {
  const id = String(playlistId);
  if (!/^[\w-]{10,64}$/.test(id)) throw new Error('bad playlist id');
  const yt = await getYT();
  const pl = await withRetry(() => yt.getPlaylist(id));
  channelCtx.feed = pl;
  channelCtx.kind = 'playlistVideos';
  return { items: feedItems(pl, 'playlistVideos', channelCtx.info), hasMore: pl.has_continuation };
});

let watchInfoObj = null, watchComments = null;
const wstr = (v) => (v == null ? '' : String(v));

function relatedToCard(n) {
  if (n.type === 'CompactVideo' && n.video_id) {
    return {
      id: n.video_id, title: wstr(n.title?.text), channel: wstr(n.author?.name),
      channelId: n.author?.id || '', thumbnail: `https://i.ytimg.com/vi/${n.video_id}/mqdefault.jpg`,
      viewsText: wstr(n.short_view_count?.text), publishedText: wstr(n.published?.text),
      durationSeconds: n.duration?.seconds || 0, isLive: !!n.is_live,
    };
  }
   if (n.type === 'LockupView' && n.content_type === 'VIDEO') {
    const firstRow = n.metadata?.metadata?.metadata_rows?.[0];
    const channelName = wstr(firstRow?.metadata_parts?.[0]?.text?.text);
    const c = lockupToCard(n, { name: channelName });
    if (c) c.thumbnail = `https://i.ytimg.com/vi/${c.id}/mqdefault.jpg`;
    return c;
  }
  return null;
}

const safeRelated = (list) => (list || []).map((n) => {
  try { return relatedToCard(n); }
  catch (e) { console.error('related item skipped:', e); return null; }
}).filter(Boolean);

ipcMain.handle('watch-info', async (_e, id) => {
  if (!/^[\w-]{11}$/.test(id)) return null;
  try {
    const yt = await getYT();
    const VideoInfo = await getVideoInfoClass();
    const nextRes = await withRetry(() => yt.actions.execute('/next', {
      videoId: id, racyCheckOk: true, contentCheckOk: true,
    }));
    const info = new VideoInfo([{ data: { playabilityStatus: { status: 'OK' } } }, nextRes], yt.actions, 'watchpage');
    watchInfoObj = info;
    const p = info.primary_info, s = info.secondary_info;
    const markers = info.player_overlays?.decorated_player_bar?.player_bar?.markers_map || [];
    const chapterMarker = markers.find((m) => m?.marker_key === 'DESCRIPTION_CHAPTERS' && Array.isArray(m?.value?.chapters) && m.value.chapters.length > 0)
      || markers.find((m) => m?.marker_key === 'AUTO_CHAPTERS' && Array.isArray(m?.value?.chapters) && m.value.chapters.length > 0);
    const nextChapters = chapterMarker
      ? chapterMarker.value.chapters
          .map((c) => ({
            title: wstr(c?.title?.text).trim(),
            start: Math.max(0, Math.floor((Number(c?.time_range_start_millis) || 0) / 1000)),
          }))
          .filter((c) => c.title.length > 0)
      : [];
    return {
      details: {
        title: wstr(p?.title?.text || info.basic_info?.title),
        channel: wstr(s?.owner?.author?.name), channelId: s?.owner?.author?.id || '',
        avatar: s?.owner?.author?.best_thumbnail?.url || '',
        subs: wstr(s?.owner?.subscriber_count?.text),
        views: wstr(p?.view_count?.short_view_count?.text || p?.view_count?.view_count?.text),
        published: wstr(p?.relative_date?.text || p?.published?.text),
        likes: info.basic_info?.like_count || 0,
        description: wstr(s?.description?.text || info.basic_info?.short_description),
        chapters: nextChapters,
      },
        related: { items: safeRelated(info.watch_next_feed), hasMore: !!info.wn_has_continuation }, };
  } catch (e) { console.error('watch-info failed', e); return null; }
});

ipcMain.handle('watch-related-more', async () => {
  const info = watchInfoObj;
  if (!info) return { items: [], hasMore: false };
  try {
    await info.getWatchNextContinuation();
    if (info !== watchInfoObj) return { items: [], hasMore: false };
    return { items: safeRelated(info.watch_next_feed), hasMore: !!info.wn_has_continuation };
  } catch (e) { console.error('related-more failed', e); return { items: [], hasMore: false }; }
});

function commentCards(list) {
  return list.map((t) => {
    const c = t.comment; if (!c) return null;
    return {
      author: wstr(c.author?.name), avatar: c.author?.best_thumbnail?.url || c.creator_thumbnail_url || '',
      text: wstr(c.content?.text), likes: wstr(c.like_count), published: wstr(c.published_time),
      replies: wstr(c.reply_count), pinned: !!c.is_pinned, isOwner: !!c.author_is_channel_owner,
    };
  }).filter(Boolean);
}

ipcMain.handle('comments-open', async (_e, id) => {
  if (!/^[\w-]{11}$/.test(id)) return { items: [], hasMore: false, error: true };
  try {
    const yt = await getYT();
    watchComments = await yt.getComments(id, 'TOP_COMMENTS');
    return { total: wstr(watchComments.header?.comments_count?.text), items: commentCards(watchComments.contents || []), hasMore: !!watchComments.has_continuation };
  } catch (e) { console.error('comments-open failed', e); watchComments = null; return { items: [], hasMore: false, error: true }; }
});

ipcMain.handle('comments-more', async () => {
  const cur = watchComments;
  if (!cur) return { items: [], hasMore: false };
  try {
    const next = await cur.getContinuation();
    if (cur !== watchComments) return { items: [], hasMore: false };
    watchComments = next;
    return { items: commentCards(next.contents || []), hasMore: !!next.has_continuation };
  } catch (e) { console.error('comments-more failed', e); return { items: [], hasMore: false }; }
});

async function withRetry(fn, tries = 3) {
  let lastError;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      lastError = e;
      const code = e.cause?.code ?? e.code;
      const transient = ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'UND_ERR_SOCKET'].includes(code) || /fetch failed/i.test(e.message);
      if (!transient || i === tries - 1) break;
      await new Promise((r) => setTimeout(r, 700 * (i + 1)));
    }
  }
  throw lastError;
}

const cleanUA = () => session.defaultSession.getUserAgent()
  .replace(/\s+(?!Mozilla|AppleWebKit|Chrome|Safari)[\w.-]+\/[\d.]+/g, '');

const STREAM_CLIENTS = ['WEB', 'MWEB', 'IOS'];
const SABR_CLIENTS = ['WEB', 'MWEB'];

function buildClientInfo(yt, Constants, client) {
  const base = yt.session.context.client;
  if (client === 'MWEB') {
    return {
      osName: base.osName,
      osVersion: base.osVersion,
      clientName: parseInt(Constants.CLIENT_NAME_IDS.MWEB, 10),
      clientVersion: Constants.CLIENTS.MWEB.VERSION
    };
  }
  return {
    osName: base.osName,
    osVersion: base.osVersion,
    clientName: parseInt(Constants.CLIENT_NAME_IDS.WEB, 10),
    clientVersion: base.clientVersion || Constants.CLIENTS.WEB.VERSION
  };
}

function fixCaptionUrls(info, client, poToken) {
  for (const track of info.captions?.caption_tracks ?? []) {
    if (!track.base_url) continue;
    const url = new URL(track.base_url, 'https://www.youtube.com');
    if (poToken) {
      url.searchParams.set('potc', '1');
      url.searchParams.set('pot', poToken);
    }
    url.searchParams.set('c', client);
    url.searchParams.delete('xosf');
    track.base_url = url.toString();
  }
}

async function buildStream(id, avoid = []) {
  const [yt, Constants] = await Promise.all([getPlayerYT(), getConstants()]);

  const order = [
    ...STREAM_CLIENTS.filter((c) => !avoid.includes(c)),
    ...STREAM_CLIENTS.filter((c) => avoid.includes(c)),
  ];

  let poToken;
  let poAttempted = false;

  let lastError;
  let unplayableReason = null;
  let sawTechError = false;
  for (const client of order) {
    try {
      if (!poAttempted) {
        poAttempted = true;
        try {
          poToken = await withRetry(() => generatePoToken(id));
        } catch (e) {
          console.warn('poToken failed:', e.message, e.cause ?? '');
        }
      }
      const usePot = poToken;
      yt.session.player.po_token = usePot;
      const info = await withRetry(() => yt.getBasicInfo(id, { client, ...(usePot ? { po_token: usePot } : {}) }));
      if (info.playability_status?.status !== 'OK' || !info.streaming_data) {
        const reason = info.playability_status?.reason || 'Video is not playable';
        lastError = new Error(reason);
        if (info.playability_status?.status !== 'OK') {
          if (!unplayableReason || /members|join this channel/i.test(reason)) unplayableReason = reason;
        } else {
          sawTechError = true;
        }
        console.warn(`${client}: ${lastError.message}`);
        continue;
      }
      fixCaptionUrls(info, client, usePot);

      if (info.basic_info?.is_live) {
        const sd = info.streaming_data;
        const manifestUri = sd.dash_manifest_url ? `${sd.dash_manifest_url}/mpd_version/7` : sd.hls_manifest_url;
        if (manifestUri) {
          console.log(`live stream ready via ${client}`);
          return { mode: 'direct', client, manifestUri };
        }
      }

      const rawSabrUrl = info.streaming_data.server_abr_streaming_url;
      const ustreamerConfig = info.player_config?.media_common_config?.media_ustreamer_request_config?.video_playback_ustreamer_config;
      if (SABR_CLIENTS.includes(client) && rawSabrUrl) {
        if (!ustreamerConfig) {
          sawTechError = true;
          lastError = new Error('SABR url present but ustreamer config missing');
          console.warn(`${client}: ${lastError.message}`);
          continue;
        }
        const serverAbrStreamingUrl = await yt.session.player.decipher(rawSabrUrl);
        const sabrFormats = info.streaming_data.adaptive_formats
          .filter((fmt) => !fmt.is_vb)
          .map(buildSabrFormat);
        const xml = await info.toDash({
          manifest_options: { is_sabr: true, include_thumbnails: false, captions_format: 'vtt' },
          format_filter: (fmt) => !!fmt.is_vb,
        });
        console.log(`SABR stream ready via ${client}, formats: ${sabrFormats.length}`);
        return {
          mode: 'sabr',
          client,
          manifestUri: `data:application/dash+xml;charset=UTF-8,${encodeURIComponent(xml)}`,
          serverAbrStreamingUrl,
          ustreamerConfig,
          sabrFormats,
          clientInfo: buildClientInfo(yt, Constants, client),
          poToken: usePot || '',
        };
      }

      yt.session.player.po_token = usePot;
      const xml = await info.toDash({
        manifest_options: { include_thumbnails: false, captions_format: 'vtt' },
      });
      console.log(`direct stream ready via ${client}, pot in manifest: ${xml.includes('pot=')}`);
      return { mode: 'direct', client, manifestUri: `data:application/dash+xml;charset=UTF-8,${encodeURIComponent(xml)}` };
    } catch (e) {
      if (e?.info?.status === 'ERROR') {
        const reason = e.info.reason || e.message || 'This video is unavailable';
        if (!unplayableReason || /members|join this channel/i.test(reason)) unplayableReason = reason;
      } else {
        sawTechError = true;
      }
      lastError = e;
      console.warn(`${client} failed:`, e.message);
    }
  }
  if (!sawTechError && unplayableReason) {
    throw new Error(`UNPLAYABLE: ${unplayableReason}`);
  }
  throw lastError ?? new Error('No playable stream');
}

ipcMain.handle('get-stream', async (_event, videoId, avoid) => {
  const id = String(videoId);
  if (!/^[\w-]{11}$/.test(id)) throw new Error('Invalid video id');
  const bad = Array.isArray(avoid) ? avoid.filter((c) => STREAM_CLIENTS.includes(c)) : [];
  if (bad.length === 0) {
    const cached = await consumePrefetchedShortStream(id);
    if (cached) return cached;
  }
  return buildStream(id, bad);
});

ipcMain.handle('mint-potoken', async (_event, videoId) => {
  const id = String(videoId);
  if (!/^[\w-]{11}$/.test(id)) throw new Error('Invalid video id');
  return withRetry(() => generatePoToken(id));
});

ipcMain.handle('reload-stream', async (_event, videoId, client, reloadContext) => {
  const id = String(videoId);
  if (!/^[\w-]{11}$/.test(id)) throw new Error('Invalid video id');
  const useClient = SABR_CLIENTS.includes(client) ? client : 'WEB';
  const yt = await getPlayerYT();
  const VideoInfo = await getVideoInfoClass();

  let poToken;
  try {
    poToken = await withRetry(() => generatePoToken(id));
    yt.session.player.po_token = poToken;
  } catch (e) {
    console.warn('reload poToken failed:', e.message);
  }

  const res = await withRetry(() => yt.actions.execute('/player', {
    videoId: id,
    contentCheckOk: true,
    racyCheckOk: true,
    client: useClient,
    playbackContext: {
      contentPlaybackContext: { signatureTimestamp: yt.session.player?.signature_timestamp },
      reloadPlaybackContext: reloadContext,
    },
    ...(poToken ? { serviceIntegrityDimensions: { poToken } } : {}),
  }));
  const parsed = new VideoInfo([res], yt.actions, '');
  const rawSabrUrl = parsed.streaming_data?.server_abr_streaming_url;
  return {
    serverAbrStreamingUrl: rawSabrUrl ? await yt.session.player.decipher(rawSabrUrl) : undefined,
    ustreamerConfig: parsed.player_config?.media_common_config?.media_ustreamer_request_config?.video_playback_ustreamer_config,
    poToken: poToken || '',
  };
});

const CHANNEL_ID_RE = /^UC[\w-]{22}$/;
const VIDEO_ID_RE = /^[\w-]{11}$/;
const FEED_TIMEOUT_MS = 10000;
const FEED_MAX_BYTES = 1024 * 1024;
const FEED_CONCURRENCY = 5;
const FEED_MAX_IDS = 100;
const SPONSOR_TIMEOUT_MS = 5000;
const SPONSOR_MAX_BYTES = 1024 * 1024;
const SPONSOR_CATEGORIES = ['sponsor', 'selfpromo', 'interaction', 'intro', 'outro', 'music_offtopic'];
const sponsorCache = new Map();
const activeNotifications = new Set();

function saveSponsorCache(videoId, data) {
  if (sponsorCache.size >= 200) {
    const oldest = sponsorCache.keys().next().value;
    sponsorCache.delete(oldest);
  }
  sponsorCache.set(videoId, data);
}

ipcMain.handle('fetch-sponsor-segments', async (_event, videoId) => {
  const empty = { segments: [], videoDuration: 0 };
  if (typeof videoId !== 'string' || !VIDEO_ID_RE.test(videoId)) return empty;
  if (sponsorCache.has(videoId)) return sponsorCache.get(videoId);

  const prefix = crypto.createHash('sha256').update(videoId).digest('hex').slice(0, 4);
  const params = new URLSearchParams({
    categories: JSON.stringify(SPONSOR_CATEGORIES),
    actionTypes: JSON.stringify(['skip']),
  });
  const url = `https://sponsor.ajay.app/api/skipSegments/${prefix}?${params.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SPONSOR_TIMEOUT_MS);

  try {
    const res = await net.fetch(url, { signal: controller.signal });
    if (res.status === 404) {
      console.warn(`[SponsorBlock] no segments (404) for prefix ${prefix}`);
      saveSponsorCache(videoId, empty);
      return empty;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    let rawText;
    if (!res.body) {
      rawText = await res.text();
      if (Buffer.byteLength(rawText, 'utf8') > SPONSOR_MAX_BYTES) {
        throw new Error('SponsorBlock response exceeds 1 MB limit');
      }
    } else {
      const reader = res.body.getReader();
      const chunks = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > SPONSOR_MAX_BYTES) {
          controller.abort();
          throw new Error('SponsorBlock response exceeds 1 MB limit');
        }
        chunks.push(value);
      }
      rawText = Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8');
    }

    const parsed = JSON.parse(rawText);
    const match = Array.isArray(parsed) ? parsed.find((entry) => entry && entry.videoID === videoId) : null;
    if (!match || !Array.isArray(match.segments)) {
      saveSponsorCache(videoId, empty);
      return empty;
    }

    const segments = match.segments
      .map((s) => ({
        start: Number(s?.segment?.[0]),
        end: Number(s?.segment?.[1]),
        category: typeof s?.category === 'string' ? s.category : '',
        uuid: typeof s?.UUID === 'string' ? s.UUID : '',
      }))
      .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start && SPONSOR_CATEGORIES.includes(s.category) && s.uuid)
      .sort((a, b) => a.start - b.start);

    const durEntry = match.segments.find((s) => Number.isFinite(Number(s?.videoDuration)) && Number(s.videoDuration) > 0);
    const videoDuration = durEntry ? Number(durEntry.videoDuration) : 0;
    const result = { segments, videoDuration };
    saveSponsorCache(videoId, result);
    return result;
  } catch (e) {
    console.warn(`[SponsorBlock] failed for ${videoId}:`, e?.message || e);
    return empty;
  } finally {
    clearTimeout(timer);
  }
});

async function fetchSingleChannelFeed(channelId) {
  const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  try {
    const res = await net.fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (!res.body) {
      const text = await res.text();
      if (Buffer.byteLength(text, 'utf8') > FEED_MAX_BYTES) {
        throw new Error('Feed exceeds 1 MB limit');
      }
      return { channelId, xml: text };
    }
    const reader = res.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > FEED_MAX_BYTES) {
        controller.abort();
        throw new Error('Feed exceeds 1 MB limit');
      }
      chunks.push(value);
    }
    const xml = Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8');
    return { channelId, xml };
  } catch (e) {
    console.warn(`[Feeds] failed for ${channelId}:`, e?.message || e);
    return { channelId, xml: null };
  } finally {
    clearTimeout(timer);
  }
}

ipcMain.handle('fetch-channel-feeds', async (_event, channelIds) => {
  if (!Array.isArray(channelIds)) return [];
  const validIds = [];
  const seen = new Set();
  for (const raw of channelIds) {
    if (typeof raw !== 'string' || !CHANNEL_ID_RE.test(raw) || seen.has(raw)) continue;
    seen.add(raw);
    validIds.push(raw);
    if (validIds.length >= FEED_MAX_IDS) break;
  }
  if (validIds.length === 0) return [];

  const results = new Array(validIds.length);
  let nextIdx = 0;
  const workerCount = Math.min(FEED_CONCURRENCY, validIds.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIdx < validIds.length) {
      const i = nextIdx++;
      results[i] = await fetchSingleChannelFeed(validIds[i]);
    }
  }));
  return results;
});

ipcMain.handle('show-desktop-notification', async (event, payload) => {
  if (!payload || typeof payload !== 'object') return false;
  if (typeof payload.title !== 'string' || typeof payload.body !== 'string') return false;
  const title = payload.title.trim().slice(0, 120);
  const body = payload.body.trim().slice(0, 240);
  if (!title || !body) return false;

  let safeVideoId = null;
  if (payload.videoId !== undefined && payload.videoId !== null && payload.videoId !== '') {
    if (typeof payload.videoId !== 'string' || !VIDEO_ID_RE.test(payload.videoId)) return false;
    safeVideoId = payload.videoId;
  }

  if (!Notification.isSupported()) return false;
  const senderWin = BrowserWindow.fromWebContents(event.sender);
  const notif = new Notification({ title, body });
  activeNotifications.add(notif);
  const cleanup = () => activeNotifications.delete(notif);
  notif.on('close', cleanup);
  notif.on('click', () => {
    cleanup();
    const targetWin = (senderWin && !senderWin.isDestroyed() ? senderWin : null)
      || (mainWindow && !mainWindow.isDestroyed() ? mainWindow : BrowserWindow.getAllWindows()[0]);
    if (targetWin && !targetWin.isDestroyed()) {
      if (targetWin.isMinimized()) targetWin.restore();
      targetWin.show();
      targetWin.focus();
      targetWin.webContents.send('notification-clicked', safeVideoId);
    }
  });
  notif.show();
  return true;
});

registerShortsHandlers({ ipcMain, getYT, withRetry, buildStream });
registerChannelTabHandlers({
  ipcMain,
  getYT,
  withRetry,
  lockupToCard,
  playlistToCard,
  getOpenChannel: (id) => (channelCtx.info?.id === id ? channelCtx.channel : null),
});
registerHomeShelfHandlers({ ipcMain, getYT, withRetry });

app.whenReady().then(async () => {
  const Constants = await getConstants();
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://*.googlevideo.com/*', 'https://www.youtube.com/api/timedtext*'] },
    ({ requestHeaders, url }, callback) => {
      const client = new URL(url).searchParams.get('c');
      if (client === 'IOS') {
        delete requestHeaders.Referer;
        delete requestHeaders.Origin;
        requestHeaders['User-Agent'] = Constants.CLIENTS.IOS.USER_AGENT;
      } else if (client === 'ANDROID') {
        delete requestHeaders.Referer;
        delete requestHeaders.Origin;
        requestHeaders['User-Agent'] = 'com.google.android.youtube/19.45.36 (Linux; U; Android 14; en_US; Pixel 8 Pro; Build/UQ1A.240205.004)';
      } else if (client === 'TV' || client === 'TV_EMBEDDED') {
        requestHeaders.Referer = 'https://www.youtube.com/tv';
        requestHeaders.Origin = 'https://www.youtube.com';
        requestHeaders['User-Agent'] = 'Mozilla/5.0 (ChromiumStylePlatform) Cobalt/25.lts.0-qa (unlike Gecko) Starfish/1.0';
      } else {
        requestHeaders.Referer = 'https://www.youtube.com/';
        requestHeaders.Origin = 'https://www.youtube.com';
        requestHeaders['User-Agent'] = cleanUA();
      }
      delete requestHeaders['Content-Type'];
      callback({ requestHeaders });
    }
  );

session.defaultSession.webRequest.onHeadersReceived(
  { urls: ['https://*.googlevideo.com/*', 'https://www.youtube.com/api/timedtext*'] },
  ({ responseHeaders }, callback) => {
    for (const k of Object.keys(responseHeaders)) {
      if (k.toLowerCase().startsWith('access-control-')) delete responseHeaders[k];
    }
    responseHeaders['Access-Control-Allow-Origin'] = ['*'];
    responseHeaders['Access-Control-Allow-Headers'] = ['*'];
    responseHeaders['Access-Control-Expose-Headers'] = ['*'];
    callback({ responseHeaders });
  }
);
    createWindow();
    getYT().catch((e) => console.warn('warm-up failed:', e.message));
    app.on('activate', ()=>{
        if(BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', ()=>{
    if(process.platform !== 'darwin') app.quit();
});
