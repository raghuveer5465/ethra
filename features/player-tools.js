let ptChapters = [];
let ptChapterSource = null;
let ptActiveChapterIdx = -1;
let ptRenderedGapDuration = 0;
let ptChaptersCollapsed = false;
let ptTimestampListenerBound = false;

function ptEscape(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function parseChapterTimestamp(text) {
  const parts = String(text || '').trim().split(':').map((n) => Number(n));
  if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    return null;
  }
  if (parts.length === 2) {
    const [m, s] = parts;
    if (s >= 60) return null;
    return m * 60 + s;
  }
  const [h, m, s] = parts;
  if (m >= 60 || s >= 60) return null;
  return h * 3600 + m * 60 + s;
}

function formatChapterTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function validateChapterList(list, durationSec = 0, requireTenSec = true) {
  if (!Array.isArray(list) || list.length < 3) return [];
  const clean = list
    .map((c) => ({
      title: String(c?.title || '').trim(),
      start: Number(c?.start),
    }))
    .filter((c) => c.title.length > 0 && Number.isFinite(c.start) && c.start >= 0);

  if (clean.length < 3 || clean[0].start !== 0) return [];
  for (let i = 1; i < clean.length; i++) {
    if (clean[i].start <= clean[i - 1].start) return [];
    if (requireTenSec && clean[i].start - clean[i - 1].start < 10) return [];
  }
  if (Number.isFinite(durationSec) && durationSec > 0) {
    const last = clean[clean.length - 1];
    if (last.start >= durationSec) return [];
    if (requireTenSec && durationSec - last.start < 10) return [];
  }
  return clean;
}

function parseChaptersFromDescription(description, durationSec = 0) {
  const lines = String(description || '').split(/\r?\n/);
  const candidate = [];
  const lineRe = /^(?:[-•*]\s*)?(?:\[|\()?\s*((?:\d{1,2}:)?\d{1,2}:\d{2})\s*(?:\]|\))?\s*(?:[-–—:|•]\s*)?(.+?)\s*$/;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(lineRe);
    if (!match) continue;
    const start = parseChapterTimestamp(match[1]);
    const title = match[2].replace(/^[-–—:|•\s]+/, '').trim();
    if (start === null || !title) continue;
    candidate.push({ title, start });
  }
  return validateChapterList(candidate, durationSec, true);
}

function resolveWatchChapters(details, durationSec = 0) {
  const fromNext = validateChapterList(details?.chapters, durationSec, false);
  if (fromNext.length >= 3) {
    return { chapters: fromNext, source: 'next' };
  }
  const fromDesc = parseChaptersFromDescription(details?.description, durationSec);
  if (fromDesc.length >= 3) {
    return { chapters: fromDesc, source: 'description' };
  }
  return { chapters: [], source: null };
}

function formatTimestampsHTML(text) {
  const raw = String(text ?? '');
  const tokenRe = /(https?:\/\/[^\s<>'"]+)|((?:\b(?:\d{1,2}:)?\d{1,2}:\d{2})\b)/g;
  let out = '';
  let lastIdx = 0;
  let match;
  while ((match = tokenRe.exec(raw)) !== null) {
    if (match.index > lastIdx) {
      out += ptEscape(raw.slice(lastIdx, match.index));
    }
    const urlPart = match[1];
    const tsPart = match[2];
    if (urlPart) {
      out += ptEscape(urlPart);
    } else if (tsPart) {
      const prevChar = match.index > 0 ? raw[match.index - 1] : '';
      const nextChar = raw[match.index + tsPart.length] || '';
      const sec = prevChar === ':' || nextChar === ':' ? null : parseChapterTimestamp(tsPart);
      if (sec !== null) {
        out += `<button type="button" class="w-ts-link" data-seconds="${sec}">${ptEscape(tsPart)}</button>`;
      } else {
        out += ptEscape(tsPart);
      }
    }
    lastIdx = tokenRe.lastIndex;
  }
  if (lastIdx < raw.length) out += ptEscape(raw.slice(lastIdx));
  return out;
}

function getChapterIndexAt(sec) {
  if (!ptChapters.length || !Number.isFinite(sec) || sec < 0) return -1;
  let found = 0;
  for (let i = 0; i < ptChapters.length; i++) {
    if (ptChapters[i].start <= sec + 0.25) found = i;
    else break;
  }
  return found;
}

function getChapterTitleAt(sec) {
  const idx = getChapterIndexAt(sec);
  return idx >= 0 ? ptChapters[idx].title : '';
}

function getActiveChapters() {
  return ptChapters.slice();
}

function seekToWatchTime(seconds) {
  const video = document.getElementById('main-video');
  if (!video || !Number.isFinite(seconds) || seconds < 0) return;
  const maxTime = Number.isFinite(video.duration) && video.duration > 0 ? Math.max(0, video.duration - 0.1) : seconds;
  const target = Math.min(seconds, maxTime);
  video.currentTime = target;
  syncChapterProgressUI(target, video.duration);
  if (typeof showPlayerUI === 'function') showPlayerUI();
}

function renderSeekChapterGaps(durationSec) {
  const host = document.getElementById('pt-chapter-gaps');
  if (!host) return;
  if (!ptChapters.length || !Number.isFinite(durationSec) || durationSec <= 0) {
    if (host.childElementCount > 0) host.innerHTML = '';
    ptRenderedGapDuration = 0;
    return;
  }
  if (Math.abs(ptRenderedGapDuration - durationSec) <= 0.5 && host.childElementCount > 0) return;
  ptRenderedGapDuration = durationSec;
  host.innerHTML = '';
  for (let i = 1; i < ptChapters.length; i++) {
    const start = ptChapters[i].start;
    if (start <= 0 || start >= durationSec) continue;
    const gap = document.createElement('span');
    gap.className = 'pt-chapter-gap';
    gap.style.left = `${(start / durationSec) * 100}%`;
    host.appendChild(gap);
  }
}

function syncChapterProgressUI(currentTime, durationSec) {
  if (
    ptChapterSource === 'description'
    && ptChapters.length >= 3
    && Number.isFinite(durationSec)
    && durationSec > 0
  ) {
    const stillValid = validateChapterList(ptChapters, durationSec, true);
    if (stillValid.length < 3) {
      ptChapters = [];
      ptChapterSource = null;
      document.getElementById('pt-chapters-box')?.remove();
    }
  }

  renderSeekChapterGaps(durationSec);

  const label = document.getElementById('pui-chapter-title');
  const idx = getChapterIndexAt(currentTime);
  if (label) {
    if (idx >= 0) {
      label.textContent = `• ${ptChapters[idx].title}`;
      label.title = ptChapters[idx].title;
      label.hidden = false;
    } else {
      label.textContent = '';
      label.hidden = true;
    }
  }

  if (idx !== ptActiveChapterIdx) {
    ptActiveChapterIdx = idx;
    const list = document.getElementById('pt-chapters-list');
    if (list) {
      const rows = list.querySelectorAll('.pt-chapter-row');
      rows.forEach((row, i) => {
        const isOn = i === idx;
        row.classList.toggle('active', isOn);
        row.setAttribute('aria-current', isOn ? 'true' : 'false');
        if (isOn && !ptChaptersCollapsed) {
          const top = row.offsetTop;
          const bottom = top + row.offsetHeight;
          if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) {
            list.scrollTop = Math.max(0, top - list.clientHeight / 3);
          }
        }
      });
    }
  }
}

function renderWatchChaptersBox() {
  document.getElementById('pt-chapters-box')?.remove();
  if (!ptChapters.length) return;
  const infoBox = document.getElementById('watch-info');
  if (!infoBox) return;

  const box = document.createElement('section');
  box.id = 'pt-chapters-box';
  box.className = 'pt-chapters-box';

  const headBtn = document.createElement('button');
  headBtn.type = 'button';
  headBtn.className = 'pt-chapters-head';
  headBtn.setAttribute('aria-expanded', String(!ptChaptersCollapsed));
  headBtn.innerHTML = `
    <span class="pt-chapters-head-title">Chapters <span class="pt-chapters-count">${ptChapters.length}</span></span>
    <span class="pt-chapters-chevron" aria-hidden="true">${ptChaptersCollapsed ? '▾' : '▴'}</span>`;

  const list = document.createElement('div');
  list.id = 'pt-chapters-list';
  list.className = 'pt-chapters-list';
  list.hidden = ptChaptersCollapsed;

  ptChapters.forEach((ch, idx) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'pt-chapter-row';
    row.dataset.index = String(idx);
    row.dataset.start = String(ch.start);
    row.innerHTML = `
      <span class="pt-chapter-time">${ptEscape(formatChapterTime(ch.start))}</span>
      <span class="pt-chapter-name">${ptEscape(ch.title)}</span>`;
    row.addEventListener('click', () => seekToWatchTime(ch.start));
    list.appendChild(row);
  });

  headBtn.addEventListener('click', () => {
    ptChaptersCollapsed = !ptChaptersCollapsed;
    list.hidden = ptChaptersCollapsed;
    headBtn.setAttribute('aria-expanded', String(!ptChaptersCollapsed));
    headBtn.querySelector('.pt-chapters-chevron').textContent = ptChaptersCollapsed ? '▾' : '▴';
  });

  box.append(headBtn, list);
  const desc = document.getElementById('w-desc');
  if (desc && desc.parentNode === infoBox) {
    desc.insertAdjacentElement('afterend', box);
  } else {
    infoBox.appendChild(box);
  }
}

function ensureTimestampClickHandler() {
  if (ptTimestampListenerBound) return;
  ptTimestampListenerBound = true;
  document.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('.w-ts-link');
    if (!btn) return;
    if (!btn.closest('#watch-layout')) return;
    e.preventDefault();
    e.stopPropagation();
    const sec = Number(btn.dataset.seconds);
    if (Number.isFinite(sec)) seekToWatchTime(sec);
  });
}

function initWatchChapters(details, videoData) {
  cleanupPlayerTools();
  ensureTimestampClickHandler();
  const video = document.getElementById('main-video');
  const dur = (Number.isFinite(video?.duration) && video.duration > 0)
    ? video.duration
    : (Number(videoData?.durationSeconds) || 0);
  const resolved = resolveWatchChapters(details, dur);
  ptChapters = resolved.chapters;
  ptChapterSource = resolved.source;
  ptChaptersCollapsed = false;
  ptActiveChapterIdx = -1;
  ptRenderedGapDuration = 0;

  if (ptChapters.length) {
    renderWatchChaptersBox();
    syncChapterProgressUI(video?.currentTime || 0, dur);
  }
}

function cleanupPlayerTools() {
  ptChapters = [];
  ptChapterSource = null;
  ptActiveChapterIdx = -1;
  ptRenderedGapDuration = 0;
  document.getElementById('pt-chapters-box')?.remove();
  const gaps = document.getElementById('pt-chapter-gaps');
  if (gaps) gaps.innerHTML = '';
  const label = document.getElementById('pui-chapter-title');
  if (label) {
    label.textContent = '';
    label.hidden = true;
  }
}


const SB_CATEGORY_META = {
  sponsor: { label: 'Sponsor', short: 'sponsor', color: '#00d400' },
  selfpromo: { label: 'Self promotion', short: 'self promotion', color: '#ffff00' },
  interaction: { label: 'Interaction reminder', short: 'interaction reminder', color: '#cc00ff' },
  intro: { label: 'Intro', short: 'intro', color: '#00ffff' },
  outro: { label: 'Outro', short: 'outro', color: '#2b8cff' },
  music_offtopic: { label: 'Non-music section', short: 'non-music section', color: '#ff9900' },
};

const SB_DEFAULT_MODES = {
  sponsor: 'skip',
  selfpromo: 'skip',
  interaction: 'skip',
  intro: 'show',
  outro: 'show',
  music_offtopic: 'off',
};

let sbToken = 0;
let sbVideoId = null;
let sbVideoEl = null;
let sbIsLive = false;
let sbRawSegments = [];
let sbReportedDuration = 0;
let sbActiveSegments = [];
let sbHandledUuids = new Set();
let sbShowDismissedUuids = new Set();
let sbInternalSeek = false;
let sbExpectedSeekTarget = null;
let sbToastTimer = null;
let sbActiveToastType = null;
let sbLastShowUuid = null;
let sbRenderedDuration = 0;
let sbSettingsListenerBound = false;
let sbListeners = null;

function isSponsorBlockEnabled() {
  return typeof getSetting === 'function' ? getSetting('sponsorBlockEnabled') !== false : true;
}

function getSponsorCategoryMode(category) {
  if (!SB_DEFAULT_MODES[category]) return 'off';
  if (typeof getSetting === 'function') {
    const val = getSetting(`sb_${category}`);
    if (val === 'skip' || val === 'show' || val === 'off') return val;
  }
  return SB_DEFAULT_MODES[category];
}

function clearSponsorToast() {
  if (sbToastTimer) {
    clearTimeout(sbToastTimer);
    sbToastTimer = null;
  }
  sbActiveToastType = null;
  sbLastShowUuid = null;
  document.getElementById('pt-sb-toast')?.remove();
}

function showSponsorToast({ type, category, text, actionLabel, onAction, autoHideMs = 0 }) {
  clearSponsorToast();
  const container = document.getElementById('iframe-container');
  if (!container) return;

  const meta = SB_CATEGORY_META[category] || { color: '#00d400' };
  const toast = document.createElement('div');
  toast.id = 'pt-sb-toast';
  toast.className = 'pt-sb-toast';

  if (type === 'show') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pt-sb-action pt-sb-skip-btn';
    btn.innerHTML = `<span class="pt-sb-dot" style="background:${meta.color}"></span><span>${ptEscape(text)}</span>`;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onAction?.();
    });
    toast.appendChild(btn);
  } else {
    const msg = document.createElement('span');
    msg.className = 'pt-sb-text';
    msg.innerHTML = `<span class="pt-sb-dot" style="background:${meta.color}"></span><span>${ptEscape(text)}</span>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pt-sb-action';
    btn.textContent = actionLabel || 'Undo';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onAction?.();
    });
    toast.append(msg, btn);
  }

  toast.addEventListener('click', (e) => e.stopPropagation());
  container.appendChild(toast);
  sbActiveToastType = type;

  if (autoHideMs > 0) {
    sbToastTimer = setTimeout(() => {
      clearSponsorToast();
    }, autoHideMs);
  }
}

function performSponsorSeek(video, targetSec) {
  if (!video || !Number.isFinite(targetSec)) return;
  const clamped = Math.max(0, Number.isFinite(video.duration) && video.duration > 0 ? Math.min(targetSec, video.duration - 0.05) : targetSec);
  sbInternalSeek = true;
  sbExpectedSeekTarget = clamped;
  video.currentTime = clamped;
  setTimeout(() => {
    sbInternalSeek = false;
    sbExpectedSeekTarget = null;
  }, 150);
}

function applySponsorDurationAndRender() {
  const host = document.getElementById('pt-sponsor-bars');
  if (!isSponsorBlockEnabled()) {
    sbActiveSegments = [];
    sbRenderedDuration = 0;
    if (host) host.innerHTML = '';
    clearSponsorToast();
    return;
  }

  const dur = sbVideoEl?.duration;
  if (!Number.isFinite(dur) || dur <= 0 || sbIsLive) {
    sbActiveSegments = [];
    sbRenderedDuration = 0;
    if (host) host.innerHTML = '';
    return;
  }

  if (sbReportedDuration > 0 && Math.abs(sbReportedDuration - dur) > 2) {
    sbActiveSegments = [];
    sbRenderedDuration = dur;
    if (host) host.innerHTML = '';
    clearSponsorToast();
    return;
  }

  sbActiveSegments = sbRawSegments
    .filter((s) => getSponsorCategoryMode(s.category) !== 'off' && s.start < dur)
    .map((s) => ({
      ...s,
      end: Math.min(s.end, dur),
    }));

  if (!host) return;
  sbRenderedDuration = dur;
  host.innerHTML = '';
  sbActiveSegments.forEach((seg) => {
    const meta = SB_CATEGORY_META[seg.category] || { label: seg.category, color: '#00d400' };
    const bar = document.createElement('span');
    bar.className = 'pt-sponsor-seg';
    const leftPct = (seg.start / dur) * 100;
    const widthPct = Math.max(0.35, ((seg.end - seg.start) / dur) * 100);
    bar.style.left = `${leftPct}%`;
    bar.style.width = `${widthPct}%`;
    bar.style.backgroundColor = meta.color;
    bar.title = meta.label;
    host.appendChild(bar);
  });
}

function getSponsorCategoryAt(sec) {
  if (!isSponsorBlockEnabled() || !sbActiveSegments.length || !Number.isFinite(sec) || sec < 0) return '';
  const hit = sbActiveSegments.find((s) => sec >= s.start && sec <= s.end);
  if (!hit) return '';
  return SB_CATEGORY_META[hit.category]?.label || hit.category;
}

function handleSponsorTimeUpdate() {
  if (!sbVideoEl || sbVideoEl.paused || sbVideoEl.seeking || sbIsLive || !isSponsorBlockEnabled()) return;
  const dur = sbVideoEl.duration;
  if (!Number.isFinite(dur) || dur <= 0) return;
  if (Math.abs(sbRenderedDuration - dur) > 0.5) applySponsorDurationAndRender();
  if (!sbActiveSegments.length) return;

  const t = sbVideoEl.currentTime;
  const seg = sbActiveSegments.find((s) => t >= s.start && t < s.end - 0.35);
  if (!seg) {
    if (sbActiveToastType === 'show') clearSponsorToast();
    return;
  }

  const mode = getSponsorCategoryMode(seg.category);
  const meta = SB_CATEGORY_META[seg.category] || { short: seg.category };

  if (mode === 'skip') {
    if (sbHandledUuids.has(seg.uuid)) return;
    sbHandledUuids.add(seg.uuid);
    const targetEnd = Math.min(seg.end, Math.max(0, dur - 0.08));
    performSponsorSeek(sbVideoEl, targetEnd);
    showSponsorToast({
      type: 'skip',
      category: seg.category,
      text: `Skipped ${meta.short}`,
      actionLabel: 'Undo',
      autoHideMs: 5000,
      onAction: () => {
        clearSponsorToast();
        performSponsorSeek(sbVideoEl, seg.start);
      },
    });
  } else if (mode === 'show') {
    if (sbShowDismissedUuids.has(seg.uuid)) return;
    if (sbActiveToastType === 'show' && sbLastShowUuid === seg.uuid) return;
    const targetEnd = Math.min(seg.end, Math.max(0, dur - 0.08));
    showSponsorToast({
      type: 'show',
      category: seg.category,
      text: `Skip ${meta.short}`,
      onAction: () => {
        sbShowDismissedUuids.add(seg.uuid);
        clearSponsorToast();
        performSponsorSeek(sbVideoEl, targetEnd);
      },
    });
    sbLastShowUuid = seg.uuid;
  }
}

function handleSponsorSeeking() {
  if (!sbVideoEl || !sbActiveSegments.length) return;
  const t = sbVideoEl.currentTime;
  if (sbInternalSeek && sbExpectedSeekTarget !== null && Math.abs(t - sbExpectedSeekTarget) < 1.5) {
    return;
  }
  for (const seg of sbActiveSegments) {
    if (t >= seg.start && t < seg.end) {
      sbHandledUuids.add(seg.uuid);
    }
  }
}

async function fetchAndApplySponsorSegments(videoId, token) {
  if (typeof window.api?.fetchSponsorSegments !== 'function') return;
  try {
    const res = await window.api.fetchSponsorSegments(videoId);
    if (token !== sbToken || !sbVideoEl || sbVideoId !== videoId) return;
    sbRawSegments = Array.isArray(res?.segments) ? res.segments : [];
    sbReportedDuration = Number(res?.videoDuration) || 0;
    applySponsorDurationAndRender();
    handleSponsorTimeUpdate();
  } catch (e) {
    console.warn('[SponsorBlock] renderer error:', e);
  }
}

function initSponsorBlock(videoData, videoEl) {
  cleanupSponsorBlock();
  if (!videoData?.id || !videoEl || videoData.isLive) return;

  if (!sbSettingsListenerBound) {
    sbSettingsListenerBound = true;
    window.addEventListener('mytube-settings-changed', (e) => {
      const k = e.detail?.key;
      if (k !== 'sponsorBlockEnabled' && !String(k || '').startsWith('sb_')) return;
      if (!sbVideoEl || !sbVideoId) return;
      if (!isSponsorBlockEnabled()) {
        applySponsorDurationAndRender();
      } else if (!sbRawSegments.length) {
        fetchAndApplySponsorSegments(sbVideoId, sbToken);
      } else {
        applySponsorDurationAndRender();
        handleSponsorTimeUpdate();
      }
    });
  }

  const token = ++sbToken;
  sbVideoId = videoData.id;
  sbVideoEl = videoEl;
  sbIsLive = Boolean(videoData.isLive);

  const onDur = () => applySponsorDurationAndRender();
  const onTime = () => handleSponsorTimeUpdate();
  const onSeeking = () => handleSponsorSeeking();
  sbListeners = { el: videoEl, onDur, onTime, onSeeking };

  videoEl.addEventListener('loadedmetadata', onDur);
  videoEl.addEventListener('durationchange', onDur);
  videoEl.addEventListener('timeupdate', onTime);
  videoEl.addEventListener('seeking', onSeeking);

  if (isSponsorBlockEnabled()) {
    fetchAndApplySponsorSegments(videoData.id, token);
  }
}

function cleanupSponsorBlock() {
  sbToken++;
  clearSponsorToast();
  if (sbListeners?.el) {
    sbListeners.el.removeEventListener('loadedmetadata', sbListeners.onDur);
    sbListeners.el.removeEventListener('durationchange', sbListeners.onDur);
    sbListeners.el.removeEventListener('timeupdate', sbListeners.onTime);
    sbListeners.el.removeEventListener('seeking', sbListeners.onSeeking);
  }
  sbListeners = null;
  sbVideoId = null;
  sbVideoEl = null;
  sbIsLive = false;
  sbRawSegments = [];
  sbReportedDuration = 0;
  sbActiveSegments = [];
  sbHandledUuids.clear();
  sbShowDismissedUuids.clear();
  sbInternalSeek = false;
  sbExpectedSeekTarget = null;
  sbRenderedDuration = 0;
  const host = document.getElementById('pt-sponsor-bars');
  if (host) host.innerHTML = '';
}
