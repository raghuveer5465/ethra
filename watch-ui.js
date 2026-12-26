const SUBS_KEY = 'mytube_subscriptions';
const LIKED_KEY = 'mytube_liked';
const DISLIKED_KEY = 'mytube_disliked';

function readStoredArray(key) {
  try {
    const raw = JSON.parse(localStorage.getItem(key));
    return Array.isArray(raw) ? raw : [];
  } catch (e) {
    console.error(`readStoredArray(${key}) failed:`, e);
    return [];
  }
}

function writeStoredArray(key, arr) {
  try {
    localStorage.setItem(key, JSON.stringify(arr));
    return true;
  } catch (e) {
    console.error(`writeStoredArray(${key}) failed:`, e);
    return false;
  }
}

function getSubscriptions() {
  return readStoredArray(SUBS_KEY);
}

function isSubscribed(channelId) {
  if (!channelId) return false;
  return getSubscriptions().some((s) => s.id === channelId);
}

function toggleSubscription(channel) {
  if (!channel?.id) return false;
  const subs = getSubscriptions();
  const exists = subs.some((s) => s.id === channel.id);
  const next = exists
    ? subs.filter((s) => s.id !== channel.id)
    : [...subs, { id: channel.id, name: channel.name || '', avatar: channel.avatar ?? channel.logo ?? '' }];
  if (!writeStoredArray(SUBS_KEY, next)) return exists;
  if (typeof renderSubscriptions === 'function') renderSubscriptions();
  return !exists;
}

function getLikedVideos() {
  return readStoredArray(LIKED_KEY);
}

function getDislikedIds() {
  return readStoredArray(DISLIKED_KEY);
}

function isVideoLiked(videoId) {
  if (!videoId) return false;
  return getLikedVideos().some((item) => item.id === videoId);
}

function isVideoDisliked(videoId) {
  if (!videoId) return false;
  return getDislikedIds().includes(videoId);
}

function toggleLikeVideo(video) {
  if (!video?.id) return { liked: false, disliked: false };
  const liked = getLikedVideos();
  const wasLiked = liked.some((item) => item.id === video.id);
  if (wasLiked) {
    writeStoredArray(LIKED_KEY, liked.filter((item) => item.id !== video.id));
    return { liked: false, disliked: isVideoDisliked(video.id) };
  }
  const disliked = getDislikedIds().filter((id) => id !== video.id);
  writeStoredArray(DISLIKED_KEY, disliked);
  const entry = {
    id: video.id,
    title: video.title || '',
    channelName: video.channelName || '',
    channelId: video.channelId || '',
    thumbnail: video.thumbnail || `https://i.ytimg.com/vi/${encodeURIComponent(video.id)}/hqdefault.jpg`,
    duration: Number(video.duration) || 0,
    likedAt: Date.now(),
  };
  writeStoredArray(LIKED_KEY, [entry, ...liked.filter((item) => item.id !== video.id)]);
  return { liked: true, disliked: false };
}

function toggleDislikeVideo(videoId) {
  if (!videoId) return { liked: false, disliked: false };
  const disliked = getDislikedIds();
  const wasDisliked = disliked.includes(videoId);
  if (wasDisliked) {
    writeStoredArray(DISLIKED_KEY, disliked.filter((id) => id !== videoId));
    return { liked: isVideoLiked(videoId), disliked: false };
  }
  const liked = getLikedVideos().filter((item) => item.id !== videoId);
  writeStoredArray(LIKED_KEY, liked);
  writeStoredArray(DISLIKED_KEY, [videoId, ...disliked]);
  return { liked: false, disliked: true };
}

function removeLikedVideo(videoId) {
  if (!videoId) return;
  writeStoredArray(LIKED_KEY, getLikedVideos().filter((item) => item.id !== videoId));
  syncWatchVoteButtons(videoId);
}

function syncWatchVoteButtons(videoId) {
  const likeBtn = wEl('w-like-btn');
  const dislikeBtn = wEl('w-dislike-btn');
  if (!likeBtn || !dislikeBtn) return;
  if (videoId && likeBtn.dataset.videoId && likeBtn.dataset.videoId !== videoId) return;
  const id = likeBtn.dataset.videoId;
  const liked = isVideoLiked(id);
  const disliked = isVideoDisliked(id);
  likeBtn.classList.toggle('liked', liked);
  likeBtn.setAttribute('aria-pressed', String(liked));
  dislikeBtn.classList.toggle('disliked', disliked);
  dislikeBtn.setAttribute('aria-pressed', String(disliked));
}

let watchToken = 0;
let relatedBusy = false, relatedMore = false;
let commentsBusy = false, commentsMore = false;
let watchObserver = null;
let watchRelatedItems = [];

const wEsc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wEl = (id) => document.getElementById(id);

function resetWatchPage(v) {
  watchToken++;
  relatedBusy = relatedMore = commentsBusy = commentsMore = false;
  watchRelatedItems = [];
  if (typeof cleanupPlayerTools === 'function') cleanupPlayerTools();
  if (watchObserver) { watchObserver.disconnect(); watchObserver = null; }
  wEl('watch-info').innerHTML = `<h1 class="w-title">${wEsc(v.title)}</h1><div class="w-sub">${wEsc(v.channel || '')}</div>`;
  if (typeof syncPlaylistBanner === 'function') syncPlaylistBanner();
  if (typeof syncWatchPlaylistPanel === 'function') syncWatchPlaylistPanel();
  wEl('related-list').innerHTML = '';
  wEl('comments-title').textContent = 'Comments';
  wEl('comments-list').innerHTML = '';
  const sc = wEl('watch-scroll'); if (sc) sc.scrollTop = 0;
}

function clearWatchPage() {
  watchToken++;
  watchRelatedItems = [];
  if (typeof cleanupPlayerTools === 'function') cleanupPlayerTools();
  if (watchObserver) { watchObserver.disconnect(); watchObserver = null; }
  ['watch-info', 'related-list', 'comments-list'].forEach((id) => { const e = wEl(id); if (e) e.innerHTML = ''; });
}

async function loadWatchPage(v) {
  const my = watchToken;
  setupWatchObserver();
  const infoP = window.api.watchInfo(v.id).catch((e) => { console.error('watch-info failed', e); return null; });
  const comP = window.api.commentsOpen(v.id).catch((e) => { console.error('comments-open failed', e); return null; });

  const data = await infoP;
  if (my !== watchToken) return;
  if (data) {
    renderWatchInfo(data.details, v);
    relatedMore = !!data.related.hasMore;
    appendRelated(data.related.items);
  } else {
    wEl('related-list').innerHTML = '<p class="w-muted">Could not load related videos.</p>';
  }

  const com = await comP;
  if (my !== watchToken) return;
  renderCommentsFirst(com);
}

function renderWatchInfo(d, v) {
  const stats = [d.views, d.published, d.likes ? Intl.NumberFormat('en', { notation: 'compact' }).format(d.likes) + ' likes' : '']
    .filter(Boolean).join(' • ');
  const box = wEl('watch-info');
  box.innerHTML = `
    <h1 class="w-title">${wEsc(d.title || v.title)}</h1>
    <div class="w-chan-row">
      <img class="w-avatar" src="${wEsc(d.avatar || '')}" alt="">
      <div class="w-chan-text"><div class="w-chan-name">${wEsc(d.channel)}</div><div class="w-muted">${wEsc(d.subs || '')}</div></div>
      <button type="button" class="w-sub-btn" id="w-sub-btn"></button>
      <div class="w-actions">
        <div class="w-vote-pill">
          <button type="button" class="w-pill-btn" id="w-like-btn" title="Like" aria-label="Like" aria-pressed="false">
            <svg class="icon-outline" viewBox="0 0 24 24"><path d="M18.77 11h-4.23l1.52-4.94C16.38 5.03 15.54 4 14.38 4c-.58 0-1.14.24-1.52.65L7 11H3v10h4h1h9.43c1.06 0 1.98-.67 2.19-1.61l1.34-6C21.23 12.15 20.18 11 18.77 11zM7 20H4v-8h3v8zm12.98-6.83-1.34 6c-.1.48-.59.83-1.21.83H8v-8.61l5.6-6.06c.19-.21.48-.33.78-.33.54 0 .93.49.76 1.01l-1.52 4.94-.32 1.05h5.47c.72 0 1.29.66 1.21 1.17z"/></svg>
            <svg class="icon-fill" viewBox="0 0 24 24"><path d="M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z"/></svg>
          </button>
          <span class="w-pill-sep"></span>
          <button type="button" class="w-pill-btn" id="w-dislike-btn" title="Dislike" aria-label="Dislike" aria-pressed="false">
            <svg class="icon-outline" viewBox="0 0 24 24"><path d="M17 4h-1H6.57C5.5 4 4.59 4.67 4.38 5.61l-1.34 6C2.77 12.85 3.82 14 5.23 14h4.23l-1.52 4.94C7.62 19.97 8.46 21 9.62 21c.58 0 1.14-.24 1.52-.65L17 14h4V4h-4zm-6.6 15.67c-.19.21-.48.33-.78.33-.54 0-.93-.49-.76-1.01l1.52-4.94.32-1.05H5.23c-.72 0-1.29-.66-1.21-1.17l1.34-6C5.46 5.35 5.95 5 6.57 5H16v8.61l-5.6 6.06zM20 13h-3V5h3v8z"/></svg>
            <svg class="icon-fill" viewBox="0 0 24 24"><path d="M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm4 0v12h4V3h-4z"/></svg>
          </button>
        </div>
        <button type="button" class="w-save-btn" id="w-save-btn" title="Save to playlist" aria-label="Save to playlist">
          <svg viewBox="0 0 24 24"><path d="M14 10H2v2h12v-2zm0-4H2v2h12V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM2 16h8v-2H2v2z"/></svg>
          <span>Save</span>
        </button>
      </div>
    </div>
    <div class="w-desc" id="w-desc">
      <div class="w-stats">${wEsc(stats)}</div>
      <div class="w-desc-text">${typeof formatTimestampsHTML === 'function' ? formatTimestampsHTML(d.description || '') : wEsc(d.description || '')}</div>
    </div>`;
  const desc = wEl('w-desc');
  desc.addEventListener('click', (e) => {
    if (e.target.closest('.w-ts-link, a')) return;
    desc.classList.toggle('open');
  });
  if (typeof initWatchChapters === 'function') initWatchChapters(d, v);

  if (d.channelId && v && !v.channelId) v.channelId = d.channelId;

  const saveBtn = wEl('w-save-btn');
  saveBtn.dataset.videoId = v.id;
  if (typeof syncWatchSaveButton === 'function') syncWatchSaveButton(v.id);
  saveBtn.addEventListener('click', () => {
    const videoEl = document.getElementById('main-video');
    const elDur = Number.isFinite(videoEl?.duration) && videoEl.duration > 0 ? Math.floor(videoEl.duration) : 0;
    if (typeof openSavePlaylistPopup === 'function') {
      openSavePlaylistPopup({
        id: v.id,
        title: d.title || v.title || '',
        channelName: d.channel || v.channel || '',
        channelId: d.channelId || v.channelId || '',
        thumbnail: v.thumbnail || '',
        duration: elDur || Number(v.durationSeconds) || 0,
      }, saveBtn);
    }
  });
  if (typeof syncPlaylistBanner === 'function') syncPlaylistBanner();
  if (typeof syncWatchPlaylistPanel === 'function') syncWatchPlaylistPanel();

  const likeBtn = wEl('w-like-btn');
  const dislikeBtn = wEl('w-dislike-btn');
  likeBtn.dataset.videoId = v.id;
  dislikeBtn.dataset.videoId = v.id;
  syncWatchVoteButtons(v.id);

  const triggerPop = (btn) => {
    btn.classList.remove('pop');
    void btn.offsetWidth;
    btn.classList.add('pop');
  };
  [likeBtn, dislikeBtn].forEach((btn) => {
    btn.addEventListener('animationend', () => btn.classList.remove('pop'));
  });

  likeBtn.addEventListener('click', () => {
    const videoEl = document.getElementById('main-video');
    const elDur = Number.isFinite(videoEl?.duration) && videoEl.duration > 0 ? Math.floor(videoEl.duration) : 0;
    const state = toggleLikeVideo({
      id: v.id,
      title: d.title || v.title || '',
      channelName: d.channel || v.channel || '',
      channelId: d.channelId || v.channelId || '',
      thumbnail: v.thumbnail || '',
      duration: elDur || Number(v.durationSeconds) || 0,
    });
    syncWatchVoteButtons(v.id);
    if (state.liked) triggerPop(likeBtn);
  });

  dislikeBtn.addEventListener('click', () => {
    const state = toggleDislikeVideo(v.id);
    syncWatchVoteButtons(v.id);
    if (state.disliked) triggerPop(dislikeBtn);
  });

  const subBtn = wEl('w-sub-btn');
  const channel = { id: d.channelId, name: d.channel || v.channel || '', avatar: d.avatar || v.channelLogo || '' };
  const paintSubBtn = () => {
    const on = isSubscribed(channel.id);
    subBtn.textContent = on ? 'Subscribed' : 'Subscribe';
    subBtn.classList.toggle('subscribed', on);
    subBtn.setAttribute('aria-pressed', String(on));
  };
  if (channel.id) {
    paintSubBtn();
    subBtn.addEventListener('click', () => {
      toggleSubscription(channel);
      paintSubBtn();
    });
  } else {
    subBtn.style.display = 'none';
  }

  const openVideoChannel = () => {
    if (!d.channelId) return;
    if (typeof dismissWatchToMini === 'function') dismissWatchToMini();
    else closePlayer();
    openChannel({ id: d.channelId, name: d.channel, logo: d.avatar });
  };
  box.querySelector('.w-avatar')?.addEventListener('click', openVideoChannel);
  box.querySelector('.w-chan-text')?.addEventListener('click', openVideoChannel);
}

function getFirstRelatedVideo() {
  return watchRelatedItems[0] || null;
}

// Builds related cards; click plays that video right here (no close/reopen).
function appendRelated(items) {
  const list = wEl('related-list');
  for (const it of items || []) {
    if (typeof matchesBlocklist === 'function' && matchesBlocklist(it)) continue;
    watchRelatedItems.push(it);
    const dur = it.isLive ? 'LIVE' : (it.durationSeconds ? formatDuration(it.durationSeconds) : '');
    const a = document.createElement('div');
    a.className = 'rel-card';
    a.innerHTML = `
      <div class="rel-thumb"><img loading="lazy" src="${wEsc(it.thumbnail)}" alt="">${dur ? `<span class="rel-dur">${wEsc(dur)}</span>` : ''}</div>
      <div class="rel-meta"><div class="rel-title">${wEsc(it.title)}</div>
      <div class="w-muted">${wEsc(it.channel)}</div>
      <div class="w-muted">${wEsc([it.viewsText, it.publishedText].filter(Boolean).join(' • '))}</div></div>`;
    if (typeof applyThumbnailProgressBar === 'function') {
      applyThumbnailProgressBar(a.querySelector('.rel-thumb'), it.id, it.durationSeconds);
    }
    a.addEventListener('click', () => playVideo(it));
    list.appendChild(a);
  }
}

async function loadMoreRelated() {
  if (relatedBusy || !relatedMore) return;
  relatedBusy = true;
  const my = watchToken;
  try {
    const r = await window.api.relatedMore();
    if (my !== watchToken) return;
    relatedMore = !!r.hasMore;
    appendRelated(r.items);
  } catch (e) { console.error('related-more failed', e); relatedMore = false; }
  relatedBusy = false;
  repoke('related-sentinel');
}

function commentHTML(c) {
  return `<div class="cm">
    <img class="cm-av" src="${wEsc(c.avatar || '')}" alt="">
    <div class="cm-body">
      <div class="cm-head"><span class="cm-name${c.isOwner ? ' owner' : ''}">${wEsc(c.author)}</span>
      <span class="w-muted">${wEsc(c.published || '')}</span>${c.pinned ? '<span class="w-muted"> 📌 Pinned</span>' : ''}</div>
      <div class="cm-text">${typeof formatTimestampsHTML === 'function' ? formatTimestampsHTML(c.text) : wEsc(c.text)}</div>
      <div class="w-muted">👍 ${wEsc(c.likes || '0')}${c.replies ? ' • ' + wEsc(c.replies) + ' replies' : ''}</div>
    </div></div>`;
}

function renderCommentsFirst(com) {
  if (!com || com.error) { wEl('comments-list').innerHTML = '<p class="w-muted">Comments are unavailable.</p>'; return; }
  wEl('comments-title').textContent = com.total ? `${com.total} Comments` : 'Comments';
  commentsMore = !!com.hasMore;
  wEl('comments-list').insertAdjacentHTML('beforeend', com.items.map(commentHTML).join(''));
  repoke('comments-sentinel');
}

async function loadMoreComments() {
  if (commentsBusy || !commentsMore) return;
  commentsBusy = true;
  const my = watchToken;
  try {
    const r = await window.api.commentsMore();
    if (my !== watchToken) return;
    commentsMore = !!r.hasMore;
    wEl('comments-list').insertAdjacentHTML('beforeend', r.items.map(commentHTML).join(''));
  } catch (e) { console.error('comments-more failed', e); commentsMore = false; }
  commentsBusy = false;
  repoke('comments-sentinel');
}

function setupWatchObserver() {
  watchObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      if (e.target.id === 'related-sentinel') loadMoreRelated();
      if (e.target.id === 'comments-sentinel') loadMoreComments();
    }
  }, { root: wEl('watch-scroll'), rootMargin: '400px' });
  watchObserver.observe(wEl('related-sentinel'));
  watchObserver.observe(wEl('comments-sentinel'));
}

function repoke(id) {
  if (!watchObserver) return;
  const s = wEl(id); if (!s) return;
  watchObserver.unobserve(s); watchObserver.observe(s);
}