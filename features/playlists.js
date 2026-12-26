const PLAYLISTS_KEY = 'mytube_playlists';
const PLAYLIST_CHUNK = 30;
const PLAYLIST_NAME_MAX = 60;
const PLAYLIST_TAG_MAX = 20;
const PLAYLIST_MAX_TAGS = 4;

const TOPIC_TAGS = [
  'Gaming', 'Music', 'Tech', 'Education', 'Sports', 'Food',
  'Travel', 'Vlogs', 'News', 'Movies', 'Podcasts', 'Kids',
];

const GENRE_TAGS = [
  'Horror', 'Comedy', 'Action', 'Thriller', 'Romance',
  'Chill', 'Motivational', 'Documentary', 'Mystery',
];

const ORDER_LABELS = {
  manual: 'Manual',
  newest: 'Newest added first',
  oldest: 'Oldest added first',
  title: 'Title A to Z',
};

let activePlaylistState = null;
let watchPlaylistCollapsed = false;
let savePopupTarget = null;
let savePopupAnchor = null;
let savePopupOpen = false;
let detailObserver = null;

function joinTagGroup(list) {
  if (list.length === 0) return '';
  if (list.length === 1) return list[0];
  if (list.length === 2) return `${list[0]} & ${list[1]}`;
  return `${list.slice(0, -1).join(', ')} & ${list[list.length - 1]}`;
}

function buildPlaylistTitle(selectedTags) {
  const tags = Array.isArray(selectedTags) ? selectedTags.filter(Boolean) : [];
  if (tags.length === 0) return '';
  if (tags.length === 1) return tags[0].slice(0, PLAYLIST_NAME_MAX);

  const genreSet = new Set(GENRE_TAGS.map((g) => g.toLowerCase()));
  const genres = [];
  const topics = [];
  for (const tag of tags) {
    if (genreSet.has(tag.toLowerCase())) genres.push(tag);
    else topics.push(tag);
  }

  let title;
  if (genres.length > 0 && topics.length > 0) {
    title = `${joinTagGroup(genres)} ${joinTagGroup(topics)}`;
  } else if (genres.length === 0) {
    title = joinTagGroup(topics);
  } else {
    title = joinTagGroup(genres);
  }

  if (title.length > PLAYLIST_NAME_MAX) {
    if (tags.length > 2) {
      const base = buildPlaylistTitle(tags.slice(0, 2));
      const suffix = ` +${tags.length - 2} more`;
      title = (base.length + suffix.length <= PLAYLIST_NAME_MAX)
        ? base + suffix
        : (base.slice(0, PLAYLIST_NAME_MAX - suffix.length).trimEnd() + suffix);
    } else {
      title = title.slice(0, PLAYLIST_NAME_MAX).trimEnd();
    }
  }
  return title;
}

function getPlaylistTags(playlist) {
  return Array.isArray(playlist?.tags) ? [...playlist.tags] : [];
}

function runPlaylistNamingSelfChecks() {
  console.assert(buildPlaylistTitle(['Gaming']) === 'Gaming', 'single topic');
  console.assert(buildPlaylistTitle(['Horror']) === 'Horror', 'single genre');
  console.assert(buildPlaylistTitle(['Horror', 'Gaming']) === 'Horror Gaming', 'genre + topic');
  console.assert(buildPlaylistTitle(['Comedy', 'Music']) === 'Comedy Music', 'genre + topic 2');
  console.assert(buildPlaylistTitle(['Horror', 'Comedy', 'Gaming']) === 'Horror & Comedy Gaming', '2 genres + topic');
  console.assert(buildPlaylistTitle(['Gaming', 'Music']) === 'Gaming & Music', '2 topics');
  console.assert(buildPlaylistTitle(['Gaming', 'Music', 'Tech']) === 'Gaming, Music & Tech', '3 topics');
  console.assert(buildPlaylistTitle(['Horror', 'Comedy']) === 'Horror & Comedy', '2 genres');
  console.assert(buildPlaylistTitle(['Horror', 'Comedy', 'Thriller']) === 'Horror, Comedy & Thriller', '3 genres');
  const longTags = ['Documentary', 'Motivational', 'SuperLongTopicNameOne', 'SuperLongTopicNameTwo'];
  const shortened = buildPlaylistTitle(longTags);
  console.assert(shortened.length <= PLAYLIST_NAME_MAX && shortened.includes('+2 more'), 'long title shortened');
}
runPlaylistNamingSelfChecks();

function getPlaylists() {
  return readStoredArray(PLAYLISTS_KEY);
}

function savePlaylists(list) {
  return writeStoredArray(PLAYLISTS_KEY, list);
}

function findPlaylistById(playlistId) {
  return getPlaylists().find((p) => p.id === playlistId) || null;
}

function playlistNameExists(name, excludeId = null) {
  const target = name.trim().toLowerCase();
  return getPlaylists().some((p) => p.id !== excludeId && p.name.trim().toLowerCase() === target);
}

function isVideoInPlaylist(playlist, videoId) {
  return Array.isArray(playlist?.videos) && playlist.videos.some((v) => v.id === videoId);
}

function isVideoInAnyPlaylist(videoId) {
  if (!videoId) return false;
  return getPlaylists().some((p) => isVideoInPlaylist(p, videoId));
}

function makePlaylistId() {
  return 'pl_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

function buildPlaylistVideoEntry(video, position = 0) {
  return {
    id: video.id,
    title: video.title || '',
    channelName: video.channelName || video.channel || '',
    channelId: video.channelId || '',
    thumbnail: video.thumbnail || `https://i.ytimg.com/vi/${encodeURIComponent(video.id)}/hqdefault.jpg`,
    duration: Number(video.duration ?? video.durationSeconds) || 0,
    addedAt: Date.now(),
    position,
  };
}

function getOrderedPlaylistVideos(playlist) {
  const videos = Array.isArray(playlist?.videos) ? [...playlist.videos] : [];
  const order = playlist?.order || 'manual';
  if (order === 'newest') {
    return videos.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  }
  if (order === 'oldest') {
    return videos.sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  }
  if (order === 'title') {
    return videos.sort((a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' }));
  }
  return videos.sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || (a.addedAt || 0) - (b.addedAt || 0));
}

function createPlaylist({ name, tags, order = 'manual', addAt = 'end', initialVideo = null }) {
  const playlists = getPlaylists();
  const entry = {
    id: makePlaylistId(),
    name: name.trim(),
    tags: Array.isArray(tags) ? [...tags] : [],
    order,
    addAt,
    createdAt: Date.now(),
    videos: initialVideo?.id ? [buildPlaylistVideoEntry(initialVideo, 0)] : [],
  };
  savePlaylists([entry, ...playlists]);
  if (initialVideo?.id) syncWatchSaveButton(initialVideo.id);
  return entry;
}

function toggleVideoInPlaylist(playlistId, video) {
  if (!playlistId || !video?.id) return { added: false, playlistName: '' };
  const playlists = getPlaylists();
  const idx = playlists.findIndex((p) => p.id === playlistId);
  if (idx === -1) return { added: false, playlistName: '' };
  const pl = playlists[idx];
  const videos = Array.isArray(pl.videos) ? [...pl.videos] : [];
  const exists = videos.some((v) => v.id === video.id);

  if (exists) {
    pl.videos = videos.filter((v) => v.id !== video.id);
    pl.videos.forEach((v, i) => { v.position = i; });
  } else {
    if (pl.addAt === 'top') {
      const shifted = videos.map((v) => ({ ...v, position: (v.position ?? 0) + 1 }));
      pl.videos = [buildPlaylistVideoEntry(video, 0), ...shifted];
    } else {
      const maxPos = videos.reduce((m, v) => Math.max(m, v.position ?? -1), -1);
      pl.videos = [...videos, buildPlaylistVideoEntry(video, maxPos + 1)];
    }
  }
  playlists[idx] = pl;
  savePlaylists(playlists);
  syncWatchSaveButton(video.id);
  return { added: !exists, playlistName: pl.name };
}

function removeVideoFromPlaylist(playlistId, videoId) {
  const playlists = getPlaylists();
  const idx = playlists.findIndex((p) => p.id === playlistId);
  if (idx === -1) return null;
  const pl = playlists[idx];
  pl.videos = (pl.videos || []).filter((v) => v.id !== videoId);
  savePlaylists(playlists);
  syncWatchSaveButton(videoId);
  return pl;
}

function updatePlaylistMeta(playlistId, updates) {
  const playlists = getPlaylists();
  const idx = playlists.findIndex((p) => p.id === playlistId);
  if (idx === -1) return null;
  playlists[idx] = { ...playlists[idx], ...updates };
  savePlaylists(playlists);
  return playlists[idx];
}

function saveManualPlaylistOrder(playlistId, orderedIds) {
  const playlists = getPlaylists();
  const idx = playlists.findIndex((p) => p.id === playlistId);
  if (idx === -1) return null;
  const byId = new Map((playlists[idx].videos || []).map((v) => [v.id, v]));
  const nextVideos = [];
  orderedIds.forEach((id, pos) => {
    const v = byId.get(id);
    if (v) {
      nextVideos.push({ ...v, position: pos });
      byId.delete(id);
    }
  });
  for (const leftover of byId.values()) {
    nextVideos.push({ ...leftover, position: nextVideos.length });
  }
  playlists[idx].videos = nextVideos;
  savePlaylists(playlists);
  return playlists[idx];
}

function deletePlaylistById(playlistId) {
  const target = findPlaylistById(playlistId);
  const next = getPlaylists().filter((p) => p.id !== playlistId);
  savePlaylists(next);
  if (activePlaylistState?.playlistId === playlistId) clearActivePlaylist({ restoreRelated: true });
  if (target?.videos) {
    target.videos.forEach((v) => syncWatchSaveButton(v.id));
  }
}

function syncWatchSaveButton(videoId) {
  const btn = document.getElementById('w-save-btn');
  if (!btn) return;
  const targetId = btn.dataset.videoId || videoId;
  if (!targetId || (videoId && targetId !== videoId)) return;
  const saved = isVideoInAnyPlaylist(targetId);
  btn.classList.toggle('saved', saved);
  btn.setAttribute('aria-pressed', String(saved));
  btn.innerHTML = saved
    ? '<svg viewBox="0 0 24 24"><path d="M14 10H2v2h12v-2zm0-4H2v2h12V6zm-4 10H2v-2h8v2zm11.5-2.5L16 19l-3.5-3.5 1.4-1.4 2.1 2.1 4.1-4.1 1.4 1.4z"/></svg><span>Saved</span>'
    : '<svg viewBox="0 0 24 24"><path d="M14 10H2v2h12v-2zm0-4H2v2h12V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM2 16h8v-2H2v2z"/></svg><span>Save</span>';
  if (typeof syncShortsSaveUI === 'function' && currentVideoData?.id === targetId) {
    syncShortsSaveUI(targetId);
  }
}

function toPlaylistPlayCard(entry) {
  return {
    id: entry.id,
    title: entry.title,
    channel: entry.channelName,
    channelId: entry.channelId || '',
    channelLogo: '',
    thumbnail: entry.thumbnail || `https://i.ytimg.com/vi/${encodeURIComponent(entry.id)}/hqdefault.jpg`,
    durationSeconds: entry.duration || 0,
    isLive: false,
  };
}

function getActivePlaylistContext() {
  if (!activePlaylistState) return null;
  const pl = findPlaylistById(activePlaylistState.playlistId);
  if (!pl || !isVideoInPlaylist(pl, activePlaylistState.currentVideoId)) {
    clearActivePlaylist({ restoreRelated: true });
    return null;
  }

  let queue;
  if (activePlaylistState.mode === 'shuffle' && Array.isArray(activePlaylistState.shuffledIds)) {
    const byId = new Map((pl.videos || []).map((v) => [v.id, v]));
    queue = [];
    for (const id of activePlaylistState.shuffledIds) {
      const v = byId.get(id);
      if (v) {
        queue.push(v);
        byId.delete(id);
      }
    }
    if (byId.size > 0) {
      for (const extra of getOrderedPlaylistVideos(pl)) {
        if (byId.has(extra.id)) queue.push(extra);
      }
    }
    activePlaylistState.shuffledIds = queue.map((v) => v.id);
  } else {
    queue = getOrderedPlaylistVideos(pl);
  }

  const currentIndex = queue.findIndex((v) => v.id === activePlaylistState.currentVideoId);
  if (currentIndex === -1) {
    clearActivePlaylist({ restoreRelated: true });
    return null;
  }
  return {
    playlist: pl,
    queue,
    currentIndex,
    mode: activePlaylistState.mode === 'shuffle' ? 'shuffle' : 'ordered',
  };
}

function syncPlaylistBanner() {
  const existing = document.getElementById('w-playlist-banner');
  existing?.remove();
  const ctx = getActivePlaylistContext();
  if (!ctx) return;
  const infoBox = document.getElementById('watch-info');
  const titleEl = infoBox?.querySelector('.w-title');
  if (!titleEl) return;
  const banner = document.createElement('div');
  banner.id = 'w-playlist-banner';
  banner.className = 'w-playlist-banner';
  const label = document.createElement('span');
  label.textContent = `Playing from: ${ctx.playlist.name}`;
  const stopBtn = document.createElement('button');
  stopBtn.type = 'button';
  stopBtn.className = 'w-playlist-stop';
  stopBtn.textContent = 'Stop';
  stopBtn.addEventListener('click', () => clearActivePlaylist({ restoreRelated: true }));
  banner.append(label, stopBtn);
  titleEl.insertAdjacentElement('afterend', banner);
}

function restoreRelatedPanelVisibility(repokeSentinel = false) {
  const relList = document.getElementById('related-list');
  const relSentinel = document.getElementById('related-sentinel');
  if (relList) relList.hidden = false;
  if (relSentinel) relSentinel.hidden = false;
  if (repokeSentinel && typeof repoke === 'function') repoke('related-sentinel');
}

function clearActivePlaylist(opts = {}) {
  activePlaylistState = null;
  watchPlaylistCollapsed = false;
  document.getElementById('w-playlist-banner')?.remove();
  document.getElementById('w-playlist-panel')?.remove();
  restoreRelatedPanelVisibility(Boolean(opts.restoreRelated));
}

function startPlaylistPlayback(playlistOrId, shuffle = false, startVideoId = null) {
  const id = typeof playlistOrId === 'string' ? playlistOrId : playlistOrId?.id;
  const pl = findPlaylistById(id) || (typeof playlistOrId === 'object' ? playlistOrId : null);
  if (!pl) return;
  const ordered = getOrderedPlaylistVideos(pl);
  if (ordered.length === 0) return;

  watchPlaylistCollapsed = false;
  if (shuffle) {
    const queue = [...ordered];
    for (let i = queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [queue[i], queue[j]] = [queue[j], queue[i]];
    }
    const shuffledIds = queue.map((v) => v.id);
    activePlaylistState = {
      playlistId: pl.id,
      currentVideoId: shuffledIds[0],
      mode: 'shuffle',
      shuffledIds,
    };
    playVideo(toPlaylistPlayCard(queue[0]), { fromPlaylist: true });
    return;
  }

  const target = (startVideoId && ordered.find((v) => v.id === startVideoId)) || ordered[0];
  activePlaylistState = {
    playlistId: pl.id,
    currentVideoId: target.id,
    mode: 'ordered',
    shuffledIds: null,
  };
  playVideo(toPlaylistPlayCard(target), { fromPlaylist: true });
}

function playPlaylistRow(videoId) {
  const ctx = getActivePlaylistContext();
  if (!ctx) return;
  const target = ctx.queue.find((v) => v.id === videoId);
  if (!target) return;
  activePlaylistState.currentVideoId = target.id;
  playVideo(toPlaylistPlayCard(target), { fromPlaylist: true });
}

function getPlaylistUpNext() {
  const ctx = getActivePlaylistContext();
  if (!ctx) return null;
  const nextIndex = ctx.currentIndex + 1;
  if (nextIndex >= ctx.queue.length) {
    return {
      finished: true,
      playlistId: ctx.playlist.id,
      playlistName: ctx.playlist.name,
      mode: ctx.mode,
      nextEntry: null,
    };
  }
  return {
    finished: false,
    playlistId: ctx.playlist.id,
    playlistName: ctx.playlist.name,
    mode: ctx.mode,
    nextEntry: ctx.queue[nextIndex],
  };
}

function advancePlaylistToVideo(playlistId, videoId) {
  if (!activePlaylistState || activePlaylistState.playlistId !== playlistId) return false;
  const ctx = getActivePlaylistContext();
  if (!ctx) return false;
  const target = ctx.queue.find((v) => v.id === videoId);
  if (!target) return false;
  activePlaylistState.currentVideoId = target.id;
  playVideo(toPlaylistPlayCard(target), { fromPlaylist: true });
  return true;
}

function syncWatchPlaylistPanel() {
  const aside = document.getElementById('watch-related');
  const relList = document.getElementById('related-list');
  const relSentinel = document.getElementById('related-sentinel');
  if (!aside) return;

  document.getElementById('w-playlist-panel')?.remove();
  const ctx = getActivePlaylistContext();
  if (!ctx) {
    restoreRelatedPanelVisibility(false);
    return;
  }

  if (relList) relList.hidden = true;
  if (relSentinel) relSentinel.hidden = true;

  const { playlist: pl, queue, currentIndex, mode } = ctx;
  const orderText = mode === 'shuffle' ? 'Shuffle' : (ORDER_LABELS[pl.order] || 'Manual');

  const panel = document.createElement('section');
  panel.id = 'w-playlist-panel';
  panel.className = 'w-pl-panel' + (watchPlaylistCollapsed ? ' collapsed' : '');
  panel.setAttribute('aria-label', `Playlist: ${pl.name}`);

  const head = document.createElement('div');
  head.className = 'w-pl-head';
  head.innerHTML = `
    <div class="w-pl-head-top">
      <div class="w-pl-head-title-wrap">
        <h3 class="w-pl-title">${escapeHTML(pl.name)}</h3>
        <div class="w-pl-meta">${currentIndex + 1} / ${queue.length} • ${escapeHTML(orderText)}</div>
      </div>
      <div class="w-pl-head-btns">
        <button type="button" class="w-pl-icon-btn" id="w-pl-collapse" title="${watchPlaylistCollapsed ? 'Expand playlist' : 'Collapse playlist'}" aria-expanded="${!watchPlaylistCollapsed}">${watchPlaylistCollapsed ? '▾' : '▴'}</button>
        <button type="button" class="w-pl-stop-btn" id="w-pl-stop">Stop playlist</button>
      </div>
    </div>
    <div class="pl-chip-row w-pl-chips"></div>`;

  const chipsWrap = head.querySelector('.w-pl-chips');
  const tags = getPlaylistTags(pl);
  if (tags.length === 0) {
    chipsWrap.remove();
  } else {
    tags.forEach((t) => {
      const chip = document.createElement('span');
      chip.className = 'pl-chip';
      chip.textContent = t;
      chipsWrap.appendChild(chip);
    });
  }

  const list = document.createElement('div');
  list.className = 'w-pl-list';

  queue.forEach((entry, idx) => {
    const isActive = entry.id === activePlaylistState.currentVideoId;
    const row = document.createElement('div');
    row.className = 'w-pl-row' + (isActive ? ' active' : '');
    row.dataset.videoId = entry.id;
    row.tabIndex = 0;

    const vid = encodeURIComponent(entry.id);
    const fallbackThumb = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
    const durBadge = entry.duration > 0 ? `<span class="rel-dur">${escapeHTML(formatDuration(entry.duration))}</span>` : '';
    const idxHtml = isActive
      ? '<span class="w-pl-eq" aria-hidden="true"><span></span><span></span><span></span></span>'
      : `<span class="w-pl-num">${idx + 1}</span>`;

    row.innerHTML = `
      <div class="w-pl-idx">${idxHtml}</div>
      <div class="w-pl-thumb">
        <img loading="lazy" src="${escapeHTML(entry.thumbnail || fallbackThumb)}" alt="">
        ${durBadge}
      </div>
      <div class="w-pl-info">
        <div class="w-pl-row-title">${escapeHTML(entry.title || 'Untitled video')}</div>
        <div class="w-pl-row-sub">
          <span class="w-pl-row-chan">${escapeHTML(entry.channelName || '')}</span>
          ${isActive ? '<span class="w-pl-now-badge">Now playing</span>' : ''}
        </div>
      </div>`;

    const img = row.querySelector('img');
    img.addEventListener('error', () => {
      if (img.src !== fallbackThumb) img.src = fallbackThumb;
    });
    if (typeof applyThumbnailProgressBar === 'function') {
      applyThumbnailProgressBar(row.querySelector('.w-pl-thumb'), entry.id, entry.duration);
    }

    const activateRow = () => {
      if (entry.id !== activePlaylistState?.currentVideoId) playPlaylistRow(entry.id);
    };
    row.addEventListener('click', activateRow);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activateRow();
      }
    });

    list.appendChild(row);
  });

  head.querySelector('#w-pl-collapse').addEventListener('click', () => {
    watchPlaylistCollapsed = !watchPlaylistCollapsed;
    panel.classList.toggle('collapsed', watchPlaylistCollapsed);
    const btn = head.querySelector('#w-pl-collapse');
    btn.textContent = watchPlaylistCollapsed ? '▾' : '▴';
    btn.title = watchPlaylistCollapsed ? 'Expand playlist' : 'Collapse playlist';
    btn.setAttribute('aria-expanded', String(!watchPlaylistCollapsed));
  });

  head.querySelector('#w-pl-stop').addEventListener('click', () => {
    clearActivePlaylist({ restoreRelated: true });
  });

  panel.append(head, list);
  aside.prepend(panel);

  if (!watchPlaylistCollapsed) {
    requestAnimationFrame(() => {
      const activeRow = list.querySelector('.w-pl-row.active');
      if (activeRow) {
        const top = activeRow.offsetTop - (list.clientHeight / 2) + (activeRow.clientHeight / 2);
        list.scrollTop = Math.max(0, top);
      }
    });
  }
}

function onPlaylistVideoEnded() {
  const info = getPlaylistUpNext();
  if (!info || info.finished || !info.nextEntry) {
    clearActivePlaylist({ restoreRelated: true });
    return;
  }
  advancePlaylistToVideo(info.playlistId, info.nextEntry.id);
}

function validatePlaylistName(rawName, excludeId = null) {
  const trimmed = rawName.trim();
  if (!trimmed) return 'Please enter a playlist name.';
  if (trimmed.length > PLAYLIST_NAME_MAX) return `Playlist name must be ${PLAYLIST_NAME_MAX} characters or fewer.`;
  if (playlistNameExists(trimmed, excludeId)) return 'A playlist with that name already exists.';
  return null;
}

function renderTagSelector(container, { initialTags = [], onChange, onError }) {
  const selected = [...initialTags];
  const allPresets = [...TOPIC_TAGS, ...GENRE_TAGS];
  const customTags = selected.filter((t) => !allPresets.some((p) => p.toLowerCase() === t.toLowerCase()));

  container.innerHTML = `
    <div class="pl-field">
      <div class="pl-label">
        <span>Tags (up to ${PLAYLIST_MAX_TAGS})</span>
        <span id="pl-tag-count">${selected.length} / ${PLAYLIST_MAX_TAGS}</span>
      </div>
      <div class="pl-tag-section-label">Topics</div>
      <div class="pl-tag-pool" id="pl-topic-pool"></div>
      <div class="pl-tag-section-label">Genre / Mood</div>
      <div class="pl-tag-pool" id="pl-genre-pool"></div>
      <div class="pl-custom-tag-row">
        <input type="text" class="pl-input" id="pl-custom-tag-input" placeholder="+ Add your own tag (max ${PLAYLIST_TAG_MAX})" aria-label="Add custom tag">
        <button type="button" class="pl-btn" id="pl-custom-tag-add">Add</button>
      </div>
    </div>`;

  const topicPool = container.querySelector('#pl-topic-pool');
  const genrePool = container.querySelector('#pl-genre-pool');
  const countEl = container.querySelector('#pl-tag-count');
  const customInput = container.querySelector('#pl-custom-tag-input');
  const customAddBtn = container.querySelector('#pl-custom-tag-add');

  const isSelected = (tag) => selected.some((t) => t.toLowerCase() === tag.toLowerCase());

  const paintChips = () => {
    countEl.textContent = `${selected.length} / ${PLAYLIST_MAX_TAGS}`;
    topicPool.innerHTML = '';
    genrePool.innerHTML = '';

    [...TOPIC_TAGS, ...customTags].forEach((tag) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pl-tag-toggle' + (isSelected(tag) ? ' selected' : '');
      b.textContent = tag;
      b.setAttribute('aria-pressed', String(isSelected(tag)));
      b.addEventListener('click', () => toggleTag(tag));
      topicPool.appendChild(b);
    });

    GENRE_TAGS.forEach((tag) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pl-tag-toggle' + (isSelected(tag) ? ' selected' : '');
      b.textContent = tag;
      b.setAttribute('aria-pressed', String(isSelected(tag)));
      b.addEventListener('click', () => toggleTag(tag));
      genrePool.appendChild(b);
    });
  };

  const toggleTag = (tag) => {
    const idx = selected.findIndex((t) => t.toLowerCase() === tag.toLowerCase());
    if (idx !== -1) {
      selected.splice(idx, 1);
      onError('');
    } else {
      if (selected.length >= PLAYLIST_MAX_TAGS) {
        onError(`You can select at most ${PLAYLIST_MAX_TAGS} tags.`);
        return;
      }
      selected.push(tag);
      onError('');
    }
    paintChips();
    onChange([...selected]);
  };

  const addCustomTag = () => {
    const raw = customInput.value.trim();
    if (!raw) {
      onError('Enter a tag name first.');
      return;
    }
    if (raw.length > PLAYLIST_TAG_MAX) {
      onError(`Custom tags must be ${PLAYLIST_TAG_MAX} characters or fewer.`);
      return;
    }
    const existingPreset = [...allPresets, ...customTags].find((t) => t.toLowerCase() === raw.toLowerCase());
    if (existingPreset) {
      if (isSelected(existingPreset)) {
        onError('That tag is already added.');
        return;
      }
      if (selected.length >= PLAYLIST_MAX_TAGS) {
        onError(`You can select at most ${PLAYLIST_MAX_TAGS} tags.`);
        return;
      }
      selected.push(existingPreset);
      customInput.value = '';
      onError('');
      paintChips();
      onChange([...selected]);
      return;
    }
    if (selected.length >= PLAYLIST_MAX_TAGS) {
      onError(`You can select at most ${PLAYLIST_MAX_TAGS} tags.`);
      return;
    }
    customTags.push(raw);
    selected.push(raw);
    customInput.value = '';
    onError('');
    paintChips();
    onChange([...selected]);
  };

  customAddBtn.addEventListener('click', addCustomTag);
  customInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addCustomTag();
    }
  });

  paintChips();
  return () => [...selected];
}

function ensureSavePopupElements() {
  let backdrop = document.getElementById('pl-save-backdrop');
  let pop = document.getElementById('pl-save-pop');
  if (!backdrop) {
    backdrop = document.createElement('div');
    backdrop.id = 'pl-save-backdrop';
    backdrop.addEventListener('click', closeSavePopup);
    document.body.appendChild(backdrop);
  }
  if (!pop) {
    pop = document.createElement('div');
    pop.id = 'pl-save-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-modal', 'true');
    pop.addEventListener('click', (e) => e.stopPropagation());
    document.body.appendChild(pop);
  }
  return { backdrop, pop };
}

function positionSavePopup(pop, anchorEl) {
  if (window.innerWidth <= 600 || !anchorEl?.isConnected) {
    pop.style.left = '';
    pop.style.top = '';
    pop.style.right = '';
    pop.style.bottom = '';
    return;
  }
  const r = anchorEl.getBoundingClientRect();
  const popW = 340;
  const left = Math.min(window.innerWidth - popW - 12, Math.max(12, r.right - popW));
  pop.style.left = `${left}px`;
  pop.style.right = 'auto';
  pop.style.bottom = 'auto';
  const spaceBelow = window.innerHeight - r.bottom - 16;
  if (spaceBelow >= 260) {
    pop.style.top = `${r.bottom + 8}px`;
  } else {
    pop.style.top = 'auto';
    pop.style.bottom = `${Math.max(12, window.innerHeight - r.top + 8)}px`;
  }
}

function closeSavePopup() {
  savePopupOpen = false;
  savePopupTarget = null;
  savePopupAnchor = null;
  document.getElementById('pl-save-backdrop')?.classList.remove('open');
  const pop = document.getElementById('pl-save-pop');
  if (pop) {
    pop.classList.remove('open');
    pop.innerHTML = '';
  }
}

function renderSaveViewA(pop, statusMessage = '') {
  const playlists = [...getPlaylists()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (playlists.length === 0) {
    renderSaveViewB(pop, false);
    return;
  }
  pop.setAttribute('aria-label', 'Save to playlist');
  pop.innerHTML = `
    <div class="pl-pop-head">
      <h2 class="pl-pop-title">Save to playlist</h2>
      <button type="button" class="pl-pop-icon-btn" id="pl-pop-x" aria-label="Close">×</button>
    </div>
    <div class="pl-pop-body">
      <div class="pl-list-rows" id="pl-save-rows"></div>
      <div class="pl-pop-status" id="pl-save-status">${escapeHTML(statusMessage)}</div>
    </div>
    <div class="pl-pop-foot">
      <button type="button" class="pl-btn" id="pl-to-new">+ Create new playlist</button>
      <button type="button" class="pl-btn primary" id="pl-pop-done">Done</button>
    </div>`;

  const rowsEl = pop.querySelector('#pl-save-rows');
  const statusEl = pop.querySelector('#pl-save-status');

  playlists.forEach((pl) => {
    const row = document.createElement('label');
    row.className = 'pl-check-row';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = isVideoInPlaylist(pl, savePopupTarget.id);

    const info = document.createElement('div');
    info.className = 'pl-check-info';
    const top = document.createElement('div');
    top.className = 'pl-check-top';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'pl-check-name';
    nameSpan.textContent = pl.name;
    const countSpan = document.createElement('span');
    countSpan.className = 'pl-check-count';
    const countNum = (pl.videos || []).length;
    countSpan.textContent = `${countNum} ${countNum === 1 ? 'video' : 'videos'}`;
    top.append(nameSpan, countSpan);
    info.appendChild(top);

    const tags = getPlaylistTags(pl);
    if (tags.length > 0) {
      const chipRow = document.createElement('div');
      chipRow.className = 'pl-chip-row';
      tags.forEach((t) => {
        const chip = document.createElement('span');
        chip.className = 'pl-chip';
        chip.textContent = t;
        chipRow.appendChild(chip);
      });
      info.appendChild(chipRow);
    }

    cb.addEventListener('change', () => {
      const res = toggleVideoInPlaylist(pl.id, savePopupTarget);
      const updated = findPlaylistById(pl.id);
      const c = (updated?.videos || []).length;
      countSpan.textContent = `${c} ${c === 1 ? 'video' : 'videos'}`;
      statusEl.textContent = res.added
        ? `Saved to ${res.playlistName}`
        : `Removed from ${res.playlistName}`;
    });

    row.append(cb, info);
    rowsEl.appendChild(row);
  });

  pop.querySelector('#pl-pop-x').addEventListener('click', closeSavePopup);
  pop.querySelector('#pl-pop-done').addEventListener('click', closeSavePopup);
  pop.querySelector('#pl-to-new').addEventListener('click', () => renderSaveViewB(pop, true));
  positionSavePopup(pop, savePopupAnchor);
}

function renderSaveViewB(pop, canGoBack) {
  pop.setAttribute('aria-label', 'New playlist');
  pop.innerHTML = `
    <div class="pl-pop-head">
      <h2 class="pl-pop-title">New playlist</h2>
      <button type="button" class="pl-pop-icon-btn" id="pl-pop-x" aria-label="Close">×</button>
    </div>
    <div class="pl-pop-body">
      <div class="pl-field">
        <label class="pl-label" for="pl-name-input">
          <span>Name</span>
          <span id="pl-name-count">0 / ${PLAYLIST_NAME_MAX}</span>
        </label>
        <input type="text" class="pl-input" id="pl-name-input" placeholder="Playlist name" autocomplete="off">
      </div>
      <div id="pl-tag-selector"></div>
      <div class="pl-order-grid">
        <div class="pl-field">
          <label class="pl-label" for="pl-order-select">Play order</label>
          <select class="pl-select" id="pl-order-select">
            <option value="manual" selected>Manual</option>
            <option value="newest">Newest added first</option>
            <option value="oldest">Oldest added first</option>
            <option value="title">Title A to Z</option>
          </select>
        </div>
        <div class="pl-field">
          <label class="pl-label" for="pl-add-at-select">Add new videos at</label>
          <select class="pl-select" id="pl-add-at-select">
            <option value="end" selected>End (default)</option>
            <option value="top">Top</option>
          </select>
        </div>
      </div>
      <p class="pl-pop-error" id="pl-new-error"></p>
    </div>
    <div class="pl-pop-foot">
      ${canGoBack ? '<button type="button" class="pl-btn" id="pl-new-back">Back</button>' : '<button type="button" class="pl-btn" id="pl-pop-done">Done</button>'}
      <button type="button" class="pl-btn primary" id="pl-create-save">Create and save</button>
    </div>`;

  const nameInput = pop.querySelector('#pl-name-input');
  const nameCount = pop.querySelector('#pl-name-count');
  const errEl = pop.querySelector('#pl-new-error');
  const orderSelect = pop.querySelector('#pl-order-select');
  const addAtSelect = pop.querySelector('#pl-add-at-select');
  let userEditedName = false;
  let currentTags = [];

  const updateNameCount = () => {
    nameCount.textContent = `${nameInput.value.trim().length} / ${PLAYLIST_NAME_MAX}`;
  };

  nameInput.addEventListener('input', () => {
    userEditedName = true;
    errEl.textContent = '';
    updateNameCount();
  });

  renderTagSelector(pop.querySelector('#pl-tag-selector'), {
    initialTags: [],
    onError: (msg) => { errEl.textContent = msg; },
    onChange: (tags) => {
      currentTags = tags;
      if (!userEditedName) {
        nameInput.value = buildPlaylistTitle(tags);
        updateNameCount();
      }
    },
  });

  pop.querySelector('#pl-pop-x').addEventListener('click', closeSavePopup);
  pop.querySelector('#pl-pop-done')?.addEventListener('click', closeSavePopup);
  pop.querySelector('#pl-new-back')?.addEventListener('click', () => renderSaveViewA(pop));

  pop.querySelector('#pl-create-save').addEventListener('click', () => {
    const problem = validatePlaylistName(nameInput.value);
    if (problem) {
      errEl.textContent = problem;
      nameInput.focus();
      return;
    }
    const created = createPlaylist({
      name: nameInput.value,
      tags: currentTags,
      order: orderSelect.value,
      addAt: addAtSelect.value,
      initialVideo: savePopupTarget,
    });
    renderSaveViewA(pop, `Saved to ${created.name}`);
  });

  positionSavePopup(pop, savePopupAnchor);
  nameInput.focus();
}

function openSavePlaylistPopup(video, anchorEl) {
  if (!video?.id) return;
  if (savePopupOpen && savePopupTarget?.id === video.id) {
    closeSavePopup();
    return;
  }
  const { backdrop, pop } = ensureSavePopupElements();
  savePopupTarget = video;
  savePopupAnchor = anchorEl;
  savePopupOpen = true;
  backdrop.classList.add('open');
  pop.classList.add('open');

  if (getPlaylists().length > 0) renderSaveViewA(pop);
  else renderSaveViewB(pop, false);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && savePopupOpen) {
    e.preventDefault();
    closeSavePopup();
  }
});

window.addEventListener('resize', () => {
  if (!savePopupOpen) return;
  const pop = document.getElementById('pl-save-pop');
  if (pop) positionSavePopup(pop, savePopupAnchor);
});

function prepareGridForPlaylists() {
  if (detailObserver) {
    detailObserver.disconnect();
    detailObserver = null;
  }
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
}

function openPlaylists() {
  prepareGridForPlaylists();
  const page = document.createElement('section');
  page.className = 'playlists-page';
  page.id = 'playlists-page';
  page.innerHTML = `
    <div class="history-header">
      <h1 class="history-title">Playlists</h1>
      <div class="history-toolbar">
        <div class="history-search-wrap">
          <i class="uil uil-search"></i>
          <input type="search" id="playlists-search" class="history-search" placeholder="Search playlists by name or tag" aria-label="Search playlists by name or tag">
        </div>
      </div>
    </div>
    <div id="playlists-grid-wrap"></div>`;
  gridCards.appendChild(page);

  const searchEl = page.querySelector('#playlists-search');
  const wrap = page.querySelector('#playlists-grid-wrap');

  const paintGrid = () => {
    wrap.innerHTML = '';
    const all = [...getPlaylists()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const q = searchEl.value.trim().toLowerCase();
    const filtered = q
      ? all.filter((p) =>
          p.name.toLowerCase().includes(q) ||
          getPlaylistTags(p).some((t) => t.toLowerCase().includes(q)))
      : all;

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = all.length === 0
        ? 'Create a playlist with the Save button on any video'
        : 'No playlists match your search.';
      wrap.appendChild(empty);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'playlists-grid';
    filtered.forEach((pl) => {
      const ordered = getOrderedPlaylistVideos(pl);
      const firstThumb = ordered[0]?.thumbnail || '';
      const count = ordered.length;
      const card = document.createElement('div');
      card.className = 'playlist-card';
      card.innerHTML = `
        <div class="playlist-card-thumb">
          ${firstThumb ? `<img loading="lazy" src="${escapeHTML(firstThumb)}" alt="" draggable="false">` : '<i class="uil uil-list-ui-alt playlist-placeholder"></i>'}
          <span class="playlist-card-badge">${count} ${count === 1 ? 'video' : 'videos'}</span>
        </div>
        <div class="playlist-card-body">
          <h3 class="playlist-card-title">${escapeHTML(pl.name)}</h3>
          <div class="pl-chip-row"></div>
          <div class="playlist-card-meta">${escapeHTML(ORDER_LABELS[pl.order] || 'Manual')}</div>
        </div>`;
      const chips = card.querySelector('.pl-chip-row');
      getPlaylistTags(pl).forEach((t) => {
        const s = document.createElement('span');
        s.className = 'pl-chip';
        s.textContent = t;
        chips.appendChild(s);
      });
      card.addEventListener('click', () => openPlaylistDetail(pl.id));
      grid.appendChild(card);
    });
    wrap.appendChild(grid);
  };

  searchEl.addEventListener('input', paintGrid);
  paintGrid();
}

function openPlaylistDetail(playlistId) {
  let pl = findPlaylistById(playlistId);
  if (!pl) {
    openPlaylists();
    return;
  }
  prepareGridForPlaylists();

  const page = document.createElement('section');
  page.className = 'playlists-page';
  page.id = 'playlist-detail-page';
  gridCards.appendChild(page);

  const renderDetail = () => {
    pl = findPlaylistById(playlistId);
    if (!pl) {
      openPlaylists();
      return;
    }
    if (detailObserver) {
      detailObserver.disconnect();
      detailObserver = null;
    }
    const ordered = getOrderedPlaylistVideos(pl);
    const count = ordered.length;
    page.innerHTML = `
      <div class="pl-detail-head">
        <div>
          <button type="button" class="pl-btn" id="pl-detail-back">← Back to playlists</button>
        </div>
        <div class="pl-detail-top">
          <div>
            <h1 class="history-title" id="pl-detail-title">${escapeHTML(pl.name)}</h1>
            <p class="history-count">${count} ${count === 1 ? 'video' : 'videos'} • ${escapeHTML(ORDER_LABELS[pl.order] || 'Manual')}</p>
          </div>
          <div class="pl-detail-order">
            <label for="pl-detail-order-select">Play order</label>
            <select id="pl-detail-order-select" class="pl-select">
              <option value="manual">Manual</option>
              <option value="newest">Newest added first</option>
              <option value="oldest">Oldest added first</option>
              <option value="title">Title A to Z</option>
            </select>
          </div>
        </div>
        <div class="pl-chip-row" id="pl-detail-chips"></div>
        <div class="pl-detail-actions">
          <button type="button" class="pl-btn primary" id="pl-play-all" ${count === 0 ? 'disabled' : ''}>Play all</button>
          <button type="button" class="pl-btn" id="pl-shuffle" ${count === 0 ? 'disabled' : ''}>Shuffle</button>
          <button type="button" class="pl-btn" id="pl-edit-meta">Rename / edit tags</button>
          <button type="button" class="pl-btn danger" id="pl-delete-btn">Delete playlist</button>
          <div id="pl-delete-confirm" class="history-confirm" hidden>
            <span>Delete playlist?</span>
            <button type="button" class="history-confirm-yes" id="pl-delete-yes">Confirm</button>
            <button type="button" class="history-confirm-no" id="pl-delete-no">Cancel</button>
          </div>
        </div>
        <div id="pl-edit-slot"></div>
      </div>
      <div id="pl-detail-videos"></div>`;

    const chipsEl = page.querySelector('#pl-detail-chips');
    getPlaylistTags(pl).forEach((t) => {
      const s = document.createElement('span');
      s.className = 'pl-chip';
      s.textContent = t;
      chipsEl.appendChild(s);
    });

    const orderSel = page.querySelector('#pl-detail-order-select');
    orderSel.value = pl.order || 'manual';
    orderSel.addEventListener('change', () => {
      updatePlaylistMeta(pl.id, { order: orderSel.value });
      renderDetail();
    });

    page.querySelector('#pl-detail-back').addEventListener('click', openPlaylists);
    page.querySelector('#pl-play-all').addEventListener('click', () => startPlaylistPlayback(pl.id, false));
    page.querySelector('#pl-shuffle').addEventListener('click', () => startPlaylistPlayback(pl.id, true));

    const delBtn = page.querySelector('#pl-delete-btn');
    const delConfirm = page.querySelector('#pl-delete-confirm');
    delBtn.addEventListener('click', () => {
      delConfirm.hidden = false;
      delBtn.hidden = true;
    });
    page.querySelector('#pl-delete-no').addEventListener('click', () => {
      delConfirm.hidden = true;
      delBtn.hidden = false;
    });
    page.querySelector('#pl-delete-yes').addEventListener('click', () => {
      deletePlaylistById(pl.id);
      openPlaylists();
    });

    page.querySelector('#pl-edit-meta').addEventListener('click', () => {
      const slot = page.querySelector('#pl-edit-slot');
      if (slot.children.length > 0) {
        slot.innerHTML = '';
        return;
      }
      slot.innerHTML = `
        <div class="pl-edit-panel">
          <div class="pl-field">
            <label class="pl-label" for="pl-edit-name">Playlist name</label>
            <input type="text" class="pl-input" id="pl-edit-name" value="${escapeHTML(pl.name)}">
          </div>
          <div id="pl-edit-tags"></div>
          <p class="pl-pop-error" id="pl-edit-error"></p>
          <div class="pl-detail-actions">
            <button type="button" class="pl-btn primary" id="pl-edit-save">Save changes</button>
            <button type="button" class="pl-btn" id="pl-edit-cancel">Cancel</button>
          </div>
        </div>`;
      const editErr = slot.querySelector('#pl-edit-error');
      let editedTags = getPlaylistTags(pl);
      renderTagSelector(slot.querySelector('#pl-edit-tags'), {
        initialTags: editedTags,
        onError: (msg) => { editErr.textContent = msg; },
        onChange: (tags) => { editedTags = tags; },
      });
      slot.querySelector('#pl-edit-cancel').addEventListener('click', () => { slot.innerHTML = ''; });
      slot.querySelector('#pl-edit-save').addEventListener('click', () => {
        const newName = slot.querySelector('#pl-edit-name').value;
        const problem = validatePlaylistName(newName, pl.id);
        if (problem) {
          editErr.textContent = problem;
          return;
        }
        updatePlaylistMeta(pl.id, { name: newName.trim(), tags: editedTags });
        if (activePlaylistState?.playlistId === pl.id) {
          syncPlaylistBanner();
          syncWatchPlaylistPanel();
        }
        renderDetail();
      });
    });

    const videosWrap = page.querySelector('#pl-detail-videos');
    if (ordered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = 'This playlist has no videos yet. Use the Save button on any video to add one.';
      videosWrap.appendChild(empty);
      return;
    }

    const listEl = document.createElement('div');
    listEl.className = 'history-list';
    videosWrap.appendChild(listEl);

    const isManual = (pl.order || 'manual') === 'manual';
    let rendered = 0;
    let dragSrcEl = null;

    const persistManualFromDOM = () => {
      const ids = [...listEl.querySelectorAll('.pl-video-row')].map((r) => r.dataset.videoId);
      saveManualPlaylistOrder(pl.id, ids);
      refreshMoveButtons();
    };

    const refreshMoveButtons = () => {
      const rows = [...listEl.querySelectorAll('.pl-video-row')];
      rows.forEach((row, i) => {
        const up = row.querySelector('.pl-move-up');
        const down = row.querySelector('.pl-move-down');
        if (up) up.disabled = i === 0;
        if (down) down.disabled = i === rows.length - 1 && rendered >= ordered.length;
      });
    };

    const buildVideoRow = (entry) => {
      const row = document.createElement('div');
      row.className = 'history-item-card pl-video-row';
      row.dataset.videoId = entry.id;
      if (isManual) row.draggable = true;

      const vid = encodeURIComponent(entry.id);
      const fallbackThumb = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
      const durBadge = entry.duration > 0 ? `<span class="duration-badge">${formatDuration(entry.duration)}</span>` : '';

      row.innerHTML = `
        ${isManual ? '<span class="pl-drag-handle" title="Drag to reorder" aria-hidden="true">⋮⋮</span>' : ''}
        <div class="thumbnail-container history-thumb-wrap">
          <img class="card-thumb" loading="lazy" src="${escapeHTML(entry.thumbnail || fallbackThumb)}" alt="Thumbnail" draggable="false">
          ${durBadge}
        </div>
        <div class="history-item-body">
          <div class="history-item-top">
            <h3 class="video-title">${escapeHTML(entry.title || 'Untitled video')}</h3>
            <div class="pl-row-controls">
              ${isManual ? `
                <button type="button" class="pl-move-btn pl-move-up" title="Move up" aria-label="Move up">↑</button>
                <button type="button" class="pl-move-btn pl-move-down" title="Move down" aria-label="Move down">↓</button>
              ` : ''}
              <button type="button" class="history-remove-btn" title="Remove from playlist" aria-label="Remove from playlist">✕</button>
            </div>
          </div>
          <div class="history-meta">
            <p class="channel-name">${escapeHTML(entry.channelName || '')}</p>
          </div>
        </div>`;

      const img = row.querySelector('.card-thumb');
      img.addEventListener('error', () => {
        if (img.src !== fallbackThumb) img.src = fallbackThumb;
      });
      if (typeof applyThumbnailProgressBar === 'function') {
        applyThumbnailProgressBar(row.querySelector('.thumbnail-container'), entry.id, entry.duration);
      }

      if (entry.channelId) {
        const ch = row.querySelector('.channel-name');
        ch.style.cursor = 'pointer';
        ch.addEventListener('click', (e) => {
          e.stopPropagation();
          openChannel({ id: entry.channelId, name: entry.channelName, logo: '' });
        });
      }

      row.querySelector('.history-remove-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        removeVideoFromPlaylist(pl.id, entry.id);
        renderDetail();
      });

      if (isManual) {
        row.querySelector('.pl-move-up').addEventListener('click', (e) => {
          e.stopPropagation();
          const prev = row.previousElementSibling;
          if (!prev) return;
          listEl.insertBefore(row, prev);
          persistManualFromDOM();
        });
        row.querySelector('.pl-move-down').addEventListener('click', (e) => {
          e.stopPropagation();
          const next = row.nextElementSibling;
          if (!next) return;
          listEl.insertBefore(next, row);
          persistManualFromDOM();
        });
        row.addEventListener('dragstart', (e) => {
          dragSrcEl = row;
          row.classList.add('dragging');
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
        });
        row.addEventListener('dragover', (e) => {
          e.preventDefault();
          if (dragSrcEl && dragSrcEl !== row) row.classList.add('drag-over');
        });
        row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
        row.addEventListener('drop', (e) => {
          e.preventDefault();
          row.classList.remove('drag-over');
          if (!dragSrcEl || dragSrcEl === row) return;
          const rows = [...listEl.children];
          const fromIdx = rows.indexOf(dragSrcEl);
          const toIdx = rows.indexOf(row);
          if (fromIdx < toIdx) listEl.insertBefore(dragSrcEl, row.nextSibling);
          else listEl.insertBefore(dragSrcEl, row);
          persistManualFromDOM();
        });
        row.addEventListener('dragend', () => {
          row.classList.remove('dragging');
          listEl.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
          dragSrcEl = null;
        });
      }

      row.addEventListener('click', () => {
        startPlaylistPlayback(pl.id, false, entry.id);
      });
      return row;
    };

    const appendChunk = () => {
      const end = Math.min(ordered.length, rendered + PLAYLIST_CHUNK);
      for (let i = rendered; i < end; i++) {
        listEl.appendChild(buildVideoRow(ordered[i]));
      }
      rendered = end;
      if (isManual) refreshMoveButtons();
    };

    appendChunk();

    if (rendered < ordered.length) {
      const sentinel = document.createElement('div');
      sentinel.id = 'history-sentinel';
      videosWrap.appendChild(sentinel);
      detailObserver = new IntersectionObserver((entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        if (!page.isConnected) {
          detailObserver?.disconnect();
          return;
        }
        sentinel.remove();
        appendChunk();
        if (rendered < ordered.length) {
          videosWrap.appendChild(sentinel);
        } else {
          detailObserver?.disconnect();
          detailObserver = null;
        }
      }, { root: gridCards, rootMargin: '300px' });
      detailObserver.observe(sentinel);
    }
  };

  renderDetail();
}

document.getElementById('sidebar-playlists-btn')?.addEventListener('click', openPlaylists);
