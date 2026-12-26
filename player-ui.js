const PUI_ICON = {
    play:  '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
    vol:   '<svg viewBox="0 0 24 24"><path d="M3 10v4h4l5 5V5L7 10H3zm13.5 2A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>',
    mute:  '<svg viewBox="0 0 24 24"><path d="M16.5 12A4.5 4.5 0 0 0 14 8v2.2l2.5 2.5V12zM19 12a7 7 0 0 1-.9 3.4l1.5 1.5A9 9 0 0 0 21 12a9 9 0 0 0-7-8.8v2.1A7 7 0 0 1 19 12zM4.3 3 3 4.3 7.7 9H3v6h4l5 5v-6.7l4.2 4.2c-.7.5-1.4.9-2.2 1.1v2.1a9 9 0 0 0 3.6-1.8l2.1 2.1 1.3-1.3L4.3 3zM12 4 9.9 6.1 12 8.2V4z"/></svg>',
    cc:    '<svg viewBox="0 0 24 24"><path d="M19 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1z"/></svg>',
    pip:   '<svg viewBox="0 0 24 24"><path d="M19 11h-8v6h8v-6zm4 8V4.98C23 3.88 22.1 3 21 3H3c-1.1 0-2 .88-2 1.98V19c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2zm-2 .02H3V4.97h18v14.05z"/></svg>',
    fs:    '<svg viewBox="0 0 24 24"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/></svg>',
    fsx:   '<svg viewBox="0 0 24 24"><path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z"/></svg>',
    reload:'<svg viewBox="0 0 24 24"><path d="M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>',
};

const RELOAD_MODE_KEY = 'mytube_reload_mode';

function getReloadMode() {
    try {
        const v = localStorage.getItem(RELOAD_MODE_KEY);
        return v === 'automatic' || v === 'manual' ? v : null;
    } catch (e) {
        console.warn('getReloadMode failed:', e);
        return null;
    }
}

function setReloadMode(mode) {
    if (mode !== 'automatic' && mode !== 'manual') return;
    try {
        localStorage.setItem(RELOAD_MODE_KEY, mode);
    } catch (e) {
        console.warn('setReloadMode failed:', e);
    }
}

function onLongPress(element, callback, ms = 600) {
    if (!element) return;
    let timer = null;
    let fired = false;

    const clear = () => {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
    };

    element.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        clear();
        fired = false;
        timer = setTimeout(() => {
            timer = null;
            fired = true;
            callback(e);
        }, ms);
    });

    ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => {
        element.addEventListener(ev, clear);
    });

    element.addEventListener('contextmenu', (e) => {
        if (timer || fired) e.preventDefault();
    });

    element.addEventListener('click', (e) => {
        if (!fired) return;
        fired = false;
        e.preventDefault();
        e.stopImmediatePropagation();
    }, true);
}

const HIDE_UI_AFTER = 3000;
let uiHideTimer = null;
let lastCaptionValue = null;
let menuPage = 'main';

const playerBox = () => document.getElementById('iframe-container');
const puiById = (id) => document.getElementById(id);
const menuOpen = () => puiById('pui-menu')?.classList.contains('open');
const reloadPopupOpen = () => puiById('pui-reload-pop')?.classList.contains('open');

function puiFmt(sec) {
    if (!Number.isFinite(sec)) return '0:00';
    return formatDuration(Math.floor(sec));
}

function showPlayerUI() {
    const box = playerBox();
    box.classList.add('show-ui');
    box.classList.remove('hide-cursor');
    clearTimeout(uiHideTimer);
    uiHideTimer = setTimeout(() => hidePlayerUI(false), HIDE_UI_AFTER);
}

function hidePlayerUI(force) {
    const video = getVideo();
    if (!force && (!video || video.paused || menuOpen() || reloadPopupOpen() || playerBox().querySelector('.player-error') || playerBox().querySelector('.pui-end'))) return;
    const box = playerBox();
    box.classList.remove('show-ui');
    box.classList.add('hide-cursor');
    closePlayerMenu();
    closeReloadPopup();
}

function togglePlayerUI() {
    if (playerBox().classList.contains('show-ui')) { clearTimeout(uiHideTimer); hidePlayerUI(true); }
    else showPlayerUI();
}

function selectUsable(id) {
    const s = puiById(id);
    return !!s && s.style.display !== 'none' && s.options.length > 0;
}
function pickSelect(id, value) {
    const s = puiById(id);
    s.value = value;
    s.dispatchEvent(new Event('change'));
}
const selectOptions = (id) => [...puiById(id).options].map(o => ({ value: o.value, label: o.textContent }));
const selectedLabel = (id) => puiById(id).selectedOptions[0]?.textContent ?? '';

function defaultCaptionValue() {
    const opts = selectOptions('caption-select').filter(o => o.value !== 'off');
    const english = opts.find(o => /english/i.test(o.label));
    return (english ?? opts[0])?.value;
}

function toggleCaptions() {
    if (!selectUsable('caption-select')) return;
    const s = puiById('caption-select');
    if (s.value !== 'off') {
        lastCaptionValue = s.value;
        pickSelect('caption-select', 'off');
    } else {
        const value = lastCaptionValue ?? defaultCaptionValue();
        if (value !== undefined) pickSelect('caption-select', value);
    }
    refreshPlayerUI();
}

function refreshPlayerUI() {
    const cc = puiById('pui-cc');
    if (!cc) return;
    const usable = selectUsable('caption-select');
    cc.style.display = usable ? '' : 'none';
    const on = usable && puiById('caption-select').value !== 'off';
    cc.classList.toggle('on', on);
    cc.classList.toggle('off', !on);
    if (menuOpen()) paintPlayerMenu();
}

const speedName = (s) => s === 1 ? 'Normal' : s + 'x';

function menuRow(label, value, onClick, checked) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pui-row';
    const check = document.createElement('span');
    check.className = 'pui-check';
    const text = document.createElement('span');
    text.className = 'pui-label';
    text.textContent = label;
    const val = document.createElement('span');
    val.className = 'pui-value';
    val.textContent = value ?? '';
    if (checked !== undefined) { check.textContent = checked ? '✓' : ''; b.append(check, text); }
    else { val.textContent = (value ?? '') + '  ›'; b.append(text, val); }
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return b;
}

function menuHead(title) {
    const h = document.createElement('div');
    h.className = 'pui-head';
    const back = document.createElement('button');
    back.type = 'button';
    back.textContent = '←';
    back.addEventListener('click', (e) => { e.stopPropagation(); menuPage = 'main'; paintPlayerMenu(); });
    const span = document.createElement('span');
    span.textContent = title;
    h.append(back, span);
    return h;
}

function paintPlayerMenu() {
    const menu = puiById('pui-menu');
    if (!menu) return;
    const video = getVideo();
    menu.innerHTML = '';
    const go = (page) => () => { menuPage = page; paintPlayerMenu(); };
    const done = () => { menuPage = 'main'; paintPlayerMenu(); };

    if (menuPage === 'main') {
        if (selectUsable('quality-select')) {
            const chosen = selectedLabel('quality-select');
            const playing = video?.videoHeight ? `${video.videoHeight}p` : '';
            menu.append(menuRow('Quality', playing && playing !== chosen ? `${chosen} (playing ${playing})` : chosen, go('quality')));
        }
        if (selectUsable('audio-select'))   menu.append(menuRow('Language', selectedLabel('audio-select'), go('language')));
        if (selectUsable('caption-select')) menu.append(menuRow('Captions', selectedLabel('caption-select'), go('captions')));
        menu.append(menuRow('Playback speed', speedName(video?.playbackRate ?? 1), go('speed')));
    } else if (menuPage === 'quality') {
        menu.append(menuHead('Quality'));
        const cur = puiById('quality-select').value;
        selectOptions('quality-select').forEach(o => menu.append(menuRow(o.label, '', () => { pickSelect('quality-select', o.value); done(); }, o.value === cur)));
    } else if (menuPage === 'language') {
        menu.append(menuHead('Language'));
        const cur = puiById('audio-select').value;
        selectOptions('audio-select').forEach(o => menu.append(menuRow(o.label, '', () => { pickSelect('audio-select', o.value); done(); }, o.value === cur)));
    } else if (menuPage === 'captions') {
        menu.append(menuHead('Captions'));
        const cur = puiById('caption-select').value;
        selectOptions('caption-select').forEach(o => menu.append(menuRow(o.label, '', () => {
            if (o.value !== 'off') lastCaptionValue = o.value;
            pickSelect('caption-select', o.value);
            refreshPlayerUI();
            done();
        }, o.value === cur)));
    } else if (menuPage === 'speed') {
        menu.append(menuHead('Playback speed'));
        SPEEDS.forEach(s => menu.append(menuRow(speedName(s), '', () => { if (video) video.playbackRate = s; done(); }, video?.playbackRate === s)));
    }
}

function openPlayerMenu() {
    menuPage = 'main';
    paintPlayerMenu();
    puiById('pui-menu').classList.add('open');
    clearTimeout(uiHideTimer);
}
function closePlayerMenu() {
    puiById('pui-menu')?.classList.remove('open');
}

function closeReloadPopup() {
    const pop = puiById('pui-reload-pop');
    if (pop) pop.classList.remove('open');
}

function openReloadPopup({ fromLongPress = false, onSelect } = {}) {
    const pop = puiById('pui-reload-pop');
    if (!pop) return;
    closePlayerMenu();
    const saved = getReloadMode();
    pop.querySelectorAll('[data-mode]').forEach((btn) => {
        btn.classList.toggle('active', fromLongPress && btn.dataset.mode === saved);
    });
    pop._onSelect = onSelect || null;
    pop._fromLongPress = fromLongPress;
    pop.classList.add('open');
    clearTimeout(uiHideTimer);
    showPlayerUI();
}

function handleReloadClick() {
    if (typeof isMinimizedPlayer === 'function' && isMinimizedPlayer()) {
        closeReloadPopup();
        if (typeof reloadCurrentVideo === 'function') reloadCurrentVideo(false);
        return;
    }
    if (getReloadMode() === 'automatic') {
        closeReloadPopup();
        if (typeof reloadCurrentVideo === 'function') reloadCurrentVideo(false);
        return;
    }
    openReloadPopup({
        fromLongPress: false,
        onSelect: () => {
            if (typeof reloadCurrentVideo === 'function') reloadCurrentVideo(false);
        },
    });
}

function buildPlayerUI(title) {
    const box = playerBox();    
    const video = getVideo();
    lastCaptionValue = null;
    menuPage = 'main';
    box.classList.add('show-ui');
    box.classList.remove('hide-cursor');

    box.insertAdjacentHTML('beforeend', `
       <div id="pui-loader" aria-label="Loading"></div>
        <div class="pui pui-top">
            <button class="pui-btn" id="pui-back" type="button" title="Back">←</button>
            <button class="pui-btn" id="pui-minimize" type="button" title="Minimize"><svg viewBox="0 0 24 24"><path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z"/></svg></button>
            <div id="pui-title"></div>
            <button class="pui-btn" id="pui-menu-btn" type="button" title="Settings">⋮</button>
        </div>
        <div id="pui-menu"></div>
        <div class="pui pui-bottom">
            <div id="pui-seek">
                <div class="track"><div class="buffered"></div><div class="played"></div><div class="pt-sponsor-bars" id="pt-sponsor-bars"></div><div class="pt-chapter-gaps" id="pt-chapter-gaps"></div><div class="thumb"></div></div>
                <div id="pui-seek-tip">0:00</div>
            </div>
            <div class="pui-bar">
                <button class="pui-btn" id="pui-play" type="button" title="Play/Pause (K)"></button>
                <div class="pui-vol">
                    <button class="pui-btn" id="pui-mute" type="button" title="Mute (M)"></button>
                    <input id="pui-vol" type="range" min="0" max="1" step="0.05" value="1" aria-label="Volume">
                </div>
                <span id="pui-time">0:00 / 0:00</span>
                <span id="pui-chapter-title" hidden></span>
                <span class="pui-spacer"></span>
                <button class="pui-btn" id="pui-reload" type="button" title="Reload video (hold for options)"></button>
                <button class="pui-btn" id="pui-cc" type="button" title="Captions (C)" style="display:none"></button>
                <button class="pui-btn" id="pui-pip" type="button" title="Picture in picture (P)"></button>
                <button class="pui-btn" id="pui-fs" type="button" title="Fullscreen (F)"></button>
            </div>
        </div>
        <div id="pui-reload-pop" role="dialog" aria-label="Reload mode">
            <div class="pui-rpop-head">
                <span>Reload automatically when playback fails?</span>
                <button type="button" class="pui-rpop-close" aria-label="Close">×</button>
            </div>
            <div class="pui-rpop-actions">
                <button type="button" class="pui-rpop-btn" data-mode="automatic">Automatic</button>
                <button type="button" class="pui-rpop-btn" data-mode="manual">Manual</button>
            </div>
        </div>`);

    puiById('pui-title').textContent = title;
    puiById('pui-reload').innerHTML = PUI_ICON.reload;
    puiById('pui-cc').innerHTML = PUI_ICON.cc;
    puiById('pui-pip').innerHTML = PUI_ICON.pip;

    const playBtn = puiById('pui-play');
    const paintPlay = () => {
        if (!playBtn.isConnected) return;
        playBtn.innerHTML = video.paused ? PUI_ICON.play : PUI_ICON.pause;
    };
    playBtn.addEventListener('click', () => { togglePlayPause(video); });
    video.addEventListener('play', () => { paintPlay(); showPlayerUI(); });
    video.addEventListener('pause', () => { paintPlay(); showPlayerUI(); });
    video.addEventListener('seeking', () => { clearEndScreen(); });
    video.addEventListener('playing', () => { clearEndScreen(); });
    video.addEventListener('timeupdate', () => {
        if (endScreenState && !video.ended && Number.isFinite(video.duration) && video.currentTime < video.duration - 0.5) {
            clearEndScreen();
        }
    });
    video.addEventListener('resize', () => { if (menuOpen() && menuPage === 'main') paintPlayerMenu(); });
    paintPlay();

    const volInput = puiById('pui-vol');
    const paintVolume = () => {
        const muteBtn = puiById('pui-mute');
        if (!muteBtn) return;
        muteBtn.innerHTML = (video.muted || video.volume === 0) ? PUI_ICON.mute : PUI_ICON.vol;
        volInput.value = video.muted ? 0 : video.volume;
    };
    puiById('pui-mute').addEventListener('click', () => { video.muted = !video.muted; });
    volInput.addEventListener('input', () => { video.volume = Number(volInput.value); video.muted = video.volume === 0; });
    video.addEventListener('volumechange', paintVolume);
    paintVolume();

    const seek = puiById('pui-seek');
        const paintTime = () => {
        const timeEl = puiById('pui-time');
        if (!timeEl || !seek.isConnected) return;
        const d = video.duration, t = video.currentTime;
        const pct = Number.isFinite(d) && d > 0 ? (t / d) * 100 : 0;
        seek.querySelector('.played').style.width = pct + '%';
        seek.querySelector('.thumb').style.left = pct + '%';
        let buffEnd = 0;
        for (let i = 0; i < video.buffered.length; i++) {
            if (video.buffered.start(i) <= t && t <= video.buffered.end(i)) buffEnd = video.buffered.end(i);
        }
        seek.querySelector('.buffered').style.width = (d > 0 ? (buffEnd / d) * 100 : 0) + '%';
        timeEl.textContent = `${puiFmt(t)} / ${puiFmt(d)}`;
        if (typeof syncChapterProgressUI === 'function') syncChapterProgressUI(t, d);
    };
    ['timeupdate', 'progress', 'loadedmetadata', 'durationchange'].forEach(ev => video.addEventListener(ev, paintTime));
    paintTime();

    const fractionAt = (e) => {
        const r = seek.getBoundingClientRect();
        return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    };
    let dragging = false;
    seek.addEventListener('pointerdown', (e) => {
        if (!Number.isFinite(video.duration)) return;
        dragging = true;
        seek.classList.add('drag');
        seek.setPointerCapture(e.pointerId);
        video.currentTime = fractionAt(e) * video.duration;
    });
    seek.addEventListener('pointermove', (e) => {
        if (!Number.isFinite(video.duration)) return;
        const f = fractionAt(e);
        const sec = f * video.duration;
        const tip = puiById('pui-seek-tip');
        const chTitle = typeof getChapterTitleAt === 'function' ? getChapterTitleAt(sec) : '';
        const sbLabel = typeof getSponsorCategoryAt === 'function' ? getSponsorCategoryAt(sec) : '';
        const parts = [];
        if (chTitle) parts.push(chTitle);
        parts.push(puiFmt(sec));
        if (sbLabel) parts.push(sbLabel);
        tip.textContent = parts.join(' • ');
        const seekW = seek.getBoundingClientRect().width;
        const halfW = (tip.offsetWidth || 0) / 2;
        const rawX = f * seekW;
        tip.style.left = (halfW > 0 ? Math.min(Math.max(rawX, halfW + 4), Math.max(halfW + 4, seekW - halfW - 4)) : rawX) + 'px';
        if (dragging) video.currentTime = sec;
    });
    seek.addEventListener('pointerup', () => { dragging = false; seek.classList.remove('drag'); });

    const reloadBtn = puiById('pui-reload');
    onLongPress(reloadBtn, () => {
        openReloadPopup({ fromLongPress: true });
    }, 600);
    reloadBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        handleReloadClick();
    });

    const reloadPop = puiById('pui-reload-pop');
    reloadPop.querySelector('.pui-rpop-close').addEventListener('click', (e) => {
        e.stopPropagation();
        closeReloadPopup();
        showPlayerUI();
    });
    reloadPop.querySelectorAll('[data-mode]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const mode = btn.dataset.mode;
            const fromLongPress = reloadPop._fromLongPress;
            const onSelect = reloadPop._onSelect;
            if (mode === 'automatic' || fromLongPress) {
                setReloadMode(mode);
            }
            closeReloadPopup();
            if (!fromLongPress && typeof onSelect === 'function') onSelect(mode);
            showPlayerUI();
        });
    });

    puiById('pui-cc').addEventListener('click', toggleCaptions);
    puiById('pui-pip').addEventListener('click', togglePiP);
    puiById('pui-fs').addEventListener('click', toggleFullscreen);
    paintFsIcon();

    puiById('pui-menu-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        if (menuOpen()) { closePlayerMenu(); showPlayerUI(); } else openPlayerMenu();
    });

    puiById('pui-back').addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeof dismissWatchToMini === 'function') dismissWatchToMini();
        else closePlayer();
    });

    puiById('pui-minimize').addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeof enterMiniPlayer === 'function') enterMiniPlayer();
    });

    if (typeof syncMinimizeButtonVisibility === 'function') syncMinimizeButtonVisibility();
    if (typeof syncMiniControlsUI === 'function') syncMiniControlsUI();
    if (typeof attachMiniVideoHooks === 'function') attachMiniVideoHooks(video);

    setupLoader(video);
    showPlayerUI();
}

function setupLoader(video) {
    const loader = puiById('pui-loader');
    let started = false;
    let showTimer = null;

    const isStuck = () =>
        (!started && !(video.paused && video.readyState >= 2)) ||
        video.seeking ||
        (!video.paused && (video.readyState < 3 || video.playbackRate === 0));

    const update = () => {
        if (!loader.isConnected) { clearTimeout(showTimer); return; }
        if (isStuck()) {
            if (!showTimer && !loader.classList.contains('on')) {
                showTimer = setTimeout(() => { showTimer = null; if (isStuck()) loader.classList.add('on'); }, started ? 300 : 0);
            }
        } else {
            clearTimeout(showTimer);
            showTimer = null;
            loader.classList.remove('on');
        }
    };

    video.addEventListener('playing', () => { started = true; update(); });
    ['waiting', 'seeking', 'seeked', 'canplay', 'play', 'pause', 'ratechange', 'timeupdate', 'loadeddata']
        .forEach(ev => video.addEventListener(ev, update));
    loader.classList.add('on');
}

function paintFsIcon() {
    const b = puiById('pui-fs');
    if (b) b.innerHTML = document.fullscreenElement ? PUI_ICON.fsx : PUI_ICON.fs;
}
document.addEventListener('fullscreenchange', paintFsIcon);

function applySavedSpeed(video) {
    video.playbackRate = preferredSpeed;
    video.addEventListener('ratechange', () => {
        const r = video.playbackRate;
        if (r === 0) return;
        preferredSpeed = r;
        try { localStorage.setItem('mytube_speed', String(r)); } catch (e) { console.log('speed save error:', e); }
    });
}

let boxClickTimer = null;

function togglePlayPause(video = getVideo()) {
    if (!video) return false;
    if (video.paused) {
        video.play().catch(() => {});
        return true;
    }
    video.pause();
    return false;
}

function flashPlayPause(isPausedNow) {
    const box = playerBox();
    if (!box) return;
    let el = box.querySelector('.play-flash');
    if (!el) {
        el = document.createElement('div');
        el.className = 'play-flash';
        box.appendChild(el);
    }
    el.innerHTML = isPausedNow ? PUI_ICON.pause : PUI_ICON.play;
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
}

function clearBoxClickTimer() {
    if (boxClickTimer) {
        clearTimeout(boxClickTimer);
        boxClickTimer = null;
    }
}

playerBox().addEventListener('click', (e) => {
    if (typeof consumeMiniDragClick === 'function' && consumeMiniDragClick()) return;
    const t = e.target;
    if (playerBox().classList.contains('shorts-player')) {
        if (t.closest('.shorts-top-bar, .shorts-bottom-meta, .shorts-progress, .player-error')) return;
        const v = getVideo();
        if (v) {
            const wasPaused = v.paused;
            togglePlayPause(v);
            flashPlayPause(!wasPaused);
        }
        return;
    }
    if (playerBox().classList.contains('mini-player')) {
        if (t.closest('.mini-top, .mini-progress, .mini-state, .mini-play-btn')) return;
        const v = getVideo();
        if (v) {
            togglePlayPause(v);
            if (typeof updateMiniPlayVisual === 'function') updateMiniPlayVisual();
        }
        return;
    }
    if (t.closest('#pui-menu') || t.closest('#pui-menu-btn')) return;
    if (t.closest('#pui-reload-pop') || t.closest('.player-error') || t.closest('.pui-end') || t.closest('.resume-toast') || t.closest('#pt-sb-toast')) return;
    if (reloadPopupOpen()) { closeReloadPopup(); showPlayerUI(); return; }
    if (menuOpen()) { closePlayerMenu(); showPlayerUI(); return; }
    if (t.closest('.pui') || t.closest('.pip-note')) { if (t.closest('.pui')) showPlayerUI(); return; }
    const video = getVideo();
    if (!video) return;
    clearBoxClickTimer();
    const zone = skipZone(e, video);
    if (skipChain.side !== 0) {
        if (zone === skipChain.side) { skipTap(zone); return; }
        resetSkipChain();
    }
    const controlsWereVisible = playerBox().classList.contains('show-ui');
    boxClickTimer = setTimeout(() => {
        boxClickTimer = null;
        const box = playerBox();
        const v = getVideo();
        if (!box || !v || box.querySelector('.player-error, .pui-end')) return;
        if (!controlsWereVisible) {
            showPlayerUI();
            return;
        }
        const wasPaused = v.paused;
        togglePlayPause(v);
        flashPlayPause(!wasPaused);
        showPlayerUI();
    }, 250);
});

playerBox().addEventListener('dblclick', (e) => {
    clearBoxClickTimer();
    if (playerBox().classList.contains('mini-player') || playerBox().classList.contains('shorts-player')) return;
    if (e.target.closest('.pui') || e.target.closest('#pui-reload-pop') || e.target.closest('.player-error') || e.target.closest('.pui-end') || e.target.closest('.resume-toast') || e.target.closest('.pip-note')) return;
    if (skipChain.side !== 0) return;
    const video = getVideo();
    if (!video) return;
    const zone = skipZone(e, video);
    if (zone === null) return;
    if (zone === 0) toggleFullscreen();
    else skipTap(zone);
});

document.addEventListener('pointerdown', (e) => {
    if (!reloadPopupOpen()) return;
    if (e.target.closest('#pui-reload-pop') || e.target.closest('#pui-reload') || e.target.closest('.player-error button')) return;
    closeReloadPopup();
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && reloadPopupOpen()) {
        e.preventDefault();
        closeReloadPopup();
        showPlayerUI();
    }
});

playerBox().addEventListener('mousemove', () => {
    if (playerBox().classList.contains('show-ui')) showPlayerUI();
});

function showPiPNote() {
    const box = playerBox();
    const note = document.createElement('div');
    note.className = 'pip-note';
    note.innerHTML =
        '<div class="pip-icon">⧉</div>' +
        '<p>Playing in picture-in-picture</p>' +
        '<span>Video and captions are in the small window</span>' +
        '<button type="button">Return to player</button>';
    note.querySelector('button').addEventListener('click', (e) => { e.stopPropagation(); closePiP(); });
    box.appendChild(note);
    return note;
}

function clearPlayerError() {
  document.getElementById('iframe-container')?.querySelector('.player-error')?.remove();
}

function showPlayerError(message, opts = {}) {
  const box = document.getElementById('iframe-container');
  if (!box) return;
  const ld = document.getElementById('pui-loader'); if (ld) ld.classList.remove('on');
  if (typeof clearShortsPosterSpinner === 'function') clearShortsPosterSpinner();
  clearPlayerError();
  const d = document.createElement('div');
  d.className = 'player-error';
  if (opts.icon === 'lock') {
    const lock = document.createElement('div');
    lock.className = 'player-error-icon';
    lock.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z"/></svg>';
    d.appendChild(lock);
  }
  const msg = document.createElement('p');
  msg.className = 'player-error-msg';
  msg.textContent = message;
  d.appendChild(msg);
  if (opts.subtext) {
    const sub = document.createElement('p');
    sub.className = 'player-error-sub';
    sub.textContent = opts.subtext;
    d.appendChild(sub);
  }
  if (opts.showReload !== false) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'player-error-reload';
    btn.textContent = 'Reload video';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleReloadClick();
    });
    d.appendChild(btn);
  }
  box.appendChild(d);
  if (typeof isMinimizedPlayer === 'function' && isMinimizedPlayer() && typeof showMiniErrorState === 'function') {
    showMiniErrorState(message, opts);
    return;
  }
  showPlayerUI();
}

function showUnplayableError(reason) {
  const isMembersOnly = /members|join this channel/i.test(reason);
  if (isMembersOnly) {
    showPlayerError('This video is only for members of this channel.', {
      icon: 'lock',
      subtext: reason,
      showReload: false,
    });
    return;
  }
  showPlayerError(reason, { showReload: false });
}

// ---------------- Up Next / End Screen ----------------

let endScreenState = null;

function clearEndScreen() {
  if (endScreenState) {
    if (endScreenState.intervalId) clearInterval(endScreenState.intervalId);
    if (endScreenState.timeoutId) clearTimeout(endScreenState.timeoutId);
    endScreenState = null;
  }
  document.getElementById('iframe-container')?.querySelector('.pui-end')?.remove();
}

function replayCurrentVideo() {
  clearEndScreen();
  const video = getVideo();
  if (video && video.readyState >= 1 && !video.error) {
    video.currentTime = 0;
    video.play().catch(() => {
      if (typeof currentVideoData !== 'undefined' && currentVideoData && typeof playVideo === 'function') {
        playVideo(currentVideoData, { resumeAt: 0, isReload: true });
      }
    });
    return;
  }
  if (typeof currentVideoData !== 'undefined' && currentVideoData && typeof playVideo === 'function') {
    playVideo(currentVideoData, { resumeAt: 0, isReload: true });
  }
}

function makeEndButton(text, className, id, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  if (id) btn.id = id;
  btn.textContent = text;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return btn;
}

function showEndScreen(config) {
  const box = playerBox();
  if (!box || box.querySelector('.player-error')) return;
  const ld = puiById('pui-loader');
  if (ld) ld.classList.remove('on');
  clearEndScreen();

  const expectedToken = typeof config.token === 'number'
    ? config.token
    : (typeof playToken !== 'undefined' ? playToken : 0);

  const overlay = document.createElement('div');
  overlay.className = 'pui-end';

  const card = document.createElement('div');
  card.className = 'pui-end-card';
  overlay.appendChild(card);
  box.appendChild(overlay);
  showPlayerUI();

  if (config.type === 'playlist-finished') {
    const title = document.createElement('h3');
    title.className = 'pui-end-heading';
    title.textContent = 'Playlist finished';
    card.appendChild(title);

    if (config.playlistName) {
      const sub = document.createElement('p');
      sub.className = 'pui-end-sub';
      sub.textContent = config.playlistName;
      card.appendChild(sub);
    }

    const actions = document.createElement('div');
    actions.className = 'pui-end-actions';
    actions.appendChild(makeEndButton('Replay', 'pui-end-btn', 'pui-end-replay', replayCurrentVideo));
    actions.appendChild(makeEndButton('Play playlist again', 'pui-end-btn primary', 'pui-end-replay-playlist', () => {
      if (expectedToken !== playToken) { clearEndScreen(); return; }
      clearEndScreen();
      if (typeof startPlaylistPlayback === 'function') {
        startPlaylistPlayback(config.playlistId, config.mode === 'shuffle');
      }
    }));
    card.appendChild(actions);
    endScreenState = { token: expectedToken, intervalId: null, timeoutId: null };
    return;
  }

  if (config.type !== 'upnext' || !config.nextVideo) {
    const title = document.createElement('h3');
    title.className = 'pui-end-heading';
    title.textContent = config.canceled ? 'Autoplay canceled' : 'Video ended';
    card.appendChild(title);

    const actions = document.createElement('div');
    actions.className = 'pui-end-actions';
    actions.appendChild(makeEndButton('Replay', 'pui-end-btn primary', 'pui-end-replay', replayCurrentVideo));
    card.appendChild(actions);
    endScreenState = { token: expectedToken, intervalId: null, timeoutId: null };
    return;
  }

  // Up next card (with optional countdown when autoplayNext is enabled)
  const noCountdown = Boolean(config.noCountdown);
  const sourceEl = document.createElement('div');
  sourceEl.className = 'pui-end-source';
  sourceEl.textContent = config.sourceText || 'Up next';

  const preview = document.createElement('div');
  preview.className = 'pui-end-preview';

  const thumbWrap = document.createElement('div');
  thumbWrap.className = 'pui-end-thumb';
  const nv = config.nextVideo;
  const fallbackThumb = nv.id ? `https://i.ytimg.com/vi/${encodeURIComponent(nv.id)}/hqdefault.jpg` : '';
  const img = document.createElement('img');
  img.src = nv.thumbnail || fallbackThumb;
  img.alt = '';
  img.addEventListener('error', () => {
    if (fallbackThumb && img.src !== fallbackThumb) img.src = fallbackThumb;
  });
  thumbWrap.appendChild(img);

  const dur = Number(nv.durationSeconds ?? nv.duration) || 0;
  if (dur > 0) {
    const durEl = document.createElement('span');
    durEl.className = 'rel-dur';
    durEl.textContent = formatDuration(dur);
    thumbWrap.appendChild(durEl);
  }

  const meta = document.createElement('div');
  meta.className = 'pui-end-meta';
  const titleEl = document.createElement('div');
  titleEl.className = 'pui-end-title';
  titleEl.textContent = nv.title || 'Untitled video';
  const chanEl = document.createElement('div');
  chanEl.className = 'pui-end-chan';
  chanEl.textContent = nv.channel || nv.channelName || '';
  meta.append(titleEl, chanEl);

  preview.append(thumbWrap, meta);

  const runPlayNext = () => {
    if (expectedToken !== playToken) {
      clearEndScreen();
      return;
    }
    clearEndScreen();
    if (typeof config.onPlayNext === 'function') config.onPlayNext();
  };

  if (noCountdown) {
    const actions = document.createElement('div');
    actions.className = 'pui-end-actions';
    actions.appendChild(makeEndButton('Replay', 'pui-end-btn', 'pui-end-replay', replayCurrentVideo));
    actions.appendChild(makeEndButton('Play now', 'pui-end-btn primary', 'pui-end-play-now', runPlayNext));
    card.append(sourceEl, preview, actions);
    endScreenState = { token: expectedToken, intervalId: null, timeoutId: null };
    return;
  }

  const countText = document.createElement('div');
  countText.className = 'pui-end-count';
  let secondsLeft = 5;
  countText.textContent = `Up next in ${secondsLeft}`;

  const barWrap = document.createElement('div');
  barWrap.className = 'pui-end-bar';
  const barFill = document.createElement('div');
  barFill.className = 'pui-end-bar-fill';
  barWrap.appendChild(barFill);

  const actions = document.createElement('div');
  actions.className = 'pui-end-actions';
  actions.appendChild(makeEndButton('Cancel', 'pui-end-btn', 'pui-end-cancel', () => {
    showEndScreen({ type: 'replay-only', canceled: true, token: expectedToken });
  }));
  actions.appendChild(makeEndButton('Play now', 'pui-end-btn primary', 'pui-end-play-now', runPlayNext));

  card.append(sourceEl, countText, barWrap, preview, actions);

  void barFill.offsetWidth;
  requestAnimationFrame(() => {
    if (barFill.isConnected) barFill.style.width = '0%';
  });

  const intervalId = setInterval(() => {
    if (!endScreenState || expectedToken !== playToken || !overlay.isConnected) {
      clearEndScreen();
      return;
    }
    secondsLeft -= 1;
    if (secondsLeft <= 0) {
      runPlayNext();
      return;
    }
    countText.textContent = `Up next in ${secondsLeft}`;
  }, 1000);

  endScreenState = { token: expectedToken, intervalId, timeoutId: null };
}

function handlePlayerEnded(token) {
  if (typeof playToken !== 'undefined' && token !== playToken) return;
  if (playerBox()?.querySelector('.player-error')) return;
  if (typeof isShortsMode === 'function' && isShortsMode() && typeof handleShortEnded === 'function') {
    handleShortEnded(token);
    return;
  }
  closePlayerMenu();
  closeReloadPopup();
  if (typeof isMinimizedPlayer === 'function' && isMinimizedPlayer() && typeof showMiniEndedState === 'function') {
    showMiniEndedState();
    return;
  }

  const autoplayOn = typeof getSetting === 'function' ? getSetting('autoplayNext') !== false : true;
  const plInfo = typeof getPlaylistUpNext === 'function' ? getPlaylistUpNext() : null;
  if (plInfo) {
    if (plInfo.finished) {
      showEndScreen({
        type: 'playlist-finished',
        playlistId: plInfo.playlistId,
        playlistName: plInfo.playlistName,
        mode: plInfo.mode,
        token,
      });
      return;
    }
    if (plInfo.nextEntry) {
      const nextCard = typeof toPlaylistPlayCard === 'function'
        ? toPlaylistPlayCard(plInfo.nextEntry)
        : plInfo.nextEntry;
      showEndScreen({
        type: 'upnext',
        sourceText: `Up next from ${plInfo.playlistName}`,
        nextVideo: nextCard,
        noCountdown: !autoplayOn,
        token,
        onPlayNext: () => {
          if (typeof advancePlaylistToVideo === 'function') {
            advancePlaylistToVideo(plInfo.playlistId, plInfo.nextEntry.id);
          }
        },
      });
      return;
    }
  }

  const nextRel = typeof getFirstRelatedVideo === 'function' ? getFirstRelatedVideo() : null;
  if (nextRel) {
    showEndScreen({
      type: 'upnext',
      sourceText: 'Up next',
      nextVideo: nextRel,
      noCountdown: !autoplayOn,
      token,
      onPlayNext: () => {
        if (typeof playVideo === 'function') playVideo(nextRel);
      },
    });
    return;
  }

  showEndScreen({ type: 'replay-only', token });
}