import { toCard } from './toCard.js';

const VIDEO_ID_RE = /^[\w-]{11}$/;
const SHELF_CACHE_TTL_MS = 10 * 60 * 1000;
const SHELF_MAX_ITEMS = 20;

const SHELF_SOURCES = {
  'popular-week': { query: 'popular videos', upload_date: 'week' },
  gaming: { query: 'gameplay playthrough', upload_date: 'week' },
  music: { query: 'official music video', upload_date: 'week' },
  podcasts: { query: 'podcast episode', upload_date: 'week' },
  'popular-month': { query: 'best videos', upload_date: 'month' },
};

const shelfCache = new Map();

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

export function registerHomeShelfHandlers({ ipcMain, getYT, withRetry }) {
  ipcMain.handle('get-home-shelf', async (_e, shelfId) => {
    const key = String(shelfId || '').trim();
    const spec = Object.prototype.hasOwnProperty.call(SHELF_SOURCES, key) ? SHELF_SOURCES[key] : null;
    if (!spec) {
      return { items: [], error: 'Unknown shelf id' };
    }

    const now = Date.now();
    const cached = shelfCache.get(key);
    if (cached && cached.expiresAt > now) {
      return { items: cached.items };
    }

    try {
      const yt = await getYT();
      const results = await withRetry(() => yt.search(spec.query, {
        prioritize: 'popularity',
        upload_date: spec.upload_date,
        type: 'video',
      }));

      const seen = new Set();
      const items = [];
      for (const v of results?.videos || []) {
        if (!v || v.type !== 'Video') continue;
        const card = toCard(v);
        if (!card?.id || !VIDEO_ID_RE.test(String(card.id)) || seen.has(card.id)) continue;
        seen.add(card.id);
        items.push({
          id: String(card.id),
          title: String(card.title || ''),
          channel: String(card.channel || ''),
          channelId: String(card.channelId || ''),
          channelLogo: safeHttpsUrl(card.channelLogo),
          thumbnail: safeHttpsUrl(card.thumbnail) || `https://i.ytimg.com/vi/${card.id}/hqdefault.jpg`,
          viewsText: String(card.viewsText || ''),
          publishedText: String(card.publishedText || ''),
          durationText: String(card.durationText || ''),
          durationSeconds: Number(card.durationSeconds) || 0,
          isLive: Boolean(card.isLive),
        });
        if (items.length >= SHELF_MAX_ITEMS) break;
      }

      shelfCache.set(key, { items, expiresAt: Date.now() + SHELF_CACHE_TTL_MS });
      return { items };
    } catch (err) {
      console.warn(`[HomeShelf] Failed to load "${key}":`, err?.message || err);
      return { items: [], error: 'Could not load shelf. Check your connection and try again.' };
    }
  });
}
