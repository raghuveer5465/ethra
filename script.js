const displayVideo = new Set();


let isFetchingMore = false;
let feedExhausted = false;
let limitPopupShown = false;
let isSearchActive = false;
let lastScrollY = 0;
let targetSubChannel = null;
let channelMode = null;
let channelToken = 0;
let channelPageEl = null;
let currentChannelSub = null;
let playToken = 0;

let searchFilters = { upload_date: 'all', type: 'all', duration: 'all', prioritize: 'relevance', features: [] };
let lastSearchQuery = '';
let activeSearchToken = 0;
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
let preferredSpeed = 1;
try { preferredSpeed = (typeof getSetting === 'function' ? Number(getSetting('defaultSpeed')) : Number(localStorage.getItem('mytube_speed'))) || 1; } catch (e) { console.log('preferred Speed Error : ',e) };

const gridCards = document.getElementById('video-grid');

const topNav = document.getElementById('top-navbar');
const bottomNav = document.getElementById('bottom-navbar');
const searchForm = document.querySelector('.search-form');
const searchInput = document.getElementById('search');
const menuBtn = document.getElementById('bars');
const sidebar = document.querySelector('.brack');
const mobileSearchTrigger = document.querySelector('.mobile-search-trigger');
const searchOverlay = document.getElementById('mobile-search-overlay');
const closeSearchBtn = document.getElementById('close-search-btn');
const mobileSearchForm = document.getElementById('mobile-search-form');
const mobileSearchInput = document.getElementById('mobile-search-input');
const searchHistoryList = document.getElementById('search-history-list');
const subModal = document.getElementById('subscribe-modal');
const subsContainer = document.getElementById('dynamic-subs-container');


gridCards.style.paddingBottom = "80px";


let searchHistory = JSON.parse(localStorage.getItem('mytube_recent_searches')) || [];

const toast = document.getElementById('toast-notification');
if (!localStorage.getItem('mytube_onboarded')) {
    setTimeout(() => {
        toast.style.bottom = window.innerWidth <= 768 ? '70px' : '30px';
        setTimeout(() => {
            toast.style.bottom = '-100px';
            localStorage.setItem('mytube_onboarded', 'true');
        }, 6000);
    }, 1500);
}
document.getElementById('close-toast-btn').addEventListener('click', () => {
    toast.style.bottom = '-100px';
    localStorage.setItem('mytube_onboarded', 'true');
});

function showSkeletons(count = 6) {
    const grid = document.getElementById('video-grid');
    for (let i = 0; i < count; i++) {
        const skeleton = document.createElement('div');
        skeleton.className = 'skeleton-card';
        skeleton.innerHTML = `
            <div class="skeleton-thumbnail"></div>
            <div class="skeleton-info">
                <div class="skeleton-avatar"></div>
                <div class="skeleton-details">
                    <div class="skeleton-line"></div>
                    <div class="skeleton-line short"></div>
                </div>
            </div>
        `;
        grid.appendChild(skeleton);
    }
}

function removeSkeletons() {
    const skeletons = document.querySelectorAll('.skeleton-card');
    skeletons.forEach(skel => skel.remove());
}

if (typeof TextTrack !== 'undefined' && TextTrack.prototype?.addCue) {
    const origAddCue = TextTrack.prototype.addCue;
    TextTrack.prototype.addCue = function(cue) {
        if (cue) {
            try {
                cue.align = 'center';
                cue.position = 'auto';
                cue.line = 'auto';
                cue.size = 100;
            } catch (e) {}
        }
        return origAddCue.call(this, cue);
    };
}

if (typeof shaka !== 'undefined' && shaka.polyfill) { shaka.polyfill.installAll(); }

let shakaPlayer = null;

let currentTargetQuality = 1080;
let isManualOverride = false;
let isFallbackActive = false;
let fallbackTimer = null;
let healthCheckInterval = null;
let historySaveInterval = null;
let recoverTimer = null;
let currentVideoData = null;
let lastVideoId = null;
let autoReloadCount = 0;

function clearRecoverTimer() {
    if (recoverTimer) {
        clearTimeout(recoverTimer);
        recoverTimer = null;
    }
}

function getUnplayableReason(error) {
    const msg = String(error?.message || error || '');
    const marker = 'UNPLAYABLE: ';
    const idx = msg.indexOf(marker);
    if (idx === -1) return null;
    return msg.slice(idx + marker.length).trim() || 'Video is not playable.';
}

function reloadCurrentVideo(fromAuto = false) {
    if (!currentVideoData) return;
    clearRecoverTimer();
    clearFallbackTimer();
    stopHealthCheck();
    const v = document.getElementById('main-video');
    const t = v?.currentTime;
    const resumeAt = Number.isFinite(t) && t > 3 ? t : 0;
    if (typeof clearPlayerError === 'function') clearPlayerError();
    if (typeof closeReloadPopup === 'function') closeReloadPopup();
    disposeSabr();
    playVideo(currentVideoData, { resumeAt, isReload: true, fromAuto, isShort: Boolean(currentVideoData.isShort) });
}

function clearFallbackTimer() {
    if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
    }
}

function stopHealthCheck() {
    if (healthCheckInterval) {
        clearInterval(healthCheckInterval);
        healthCheckInterval = null;
    }
    if (historySaveInterval) {
        clearInterval(historySaveInterval);
        historySaveInterval = null;
    }
}

function getForwardBuffer(video) {
    if (!video || !video.buffered || video.buffered.length === 0) return 0;
    const ct = video.currentTime;
    for (let i = 0; i < video.buffered.length; i++) {
        if (video.buffered.start(i) <= ct && ct <= video.buffered.end(i)) {
            return video.buffered.end(i) - ct;
        }
    }
    return 0;
}

function pickVideoTrack(tracks) {
    const rank = (t) => /^vp0?9/.test(t.codecs ?? '') ? 0 : /^av01/.test(t.codecs ?? '') ? 1 : 2;
    return [...tracks].sort((a, b) => rank(a) - rank(b) || (b.bandwidth ?? 0) - (a.bandwidth ?? 0))[0];
}

function applyQuality(height, clearBuffer = false) {
    if (!shakaPlayer) return false;
    const track = pickVideoTrack(shakaPlayer.getVideoTracks().filter(t => t.height === height));
    if (!track) return false;

    shakaPlayer.configure({ abr: { enabled: false } });
    shakaPlayer.selectVideoTrack(track, clearBuffer, clearBuffer ? 1 : 0);
    console.log(`[Quality] selected ${height}p (${track.codecs}, ${Math.round((track.bandwidth ?? 0) / 1000)} kbps)`);

    const select = document.getElementById('quality-select');
    if (select && select.value !== String(height)) select.value = String(height);
    return true;
}

function handleNetworkTooLow() {
    if (isManualOverride) return;
    if (!shakaPlayer) return;

    const active = shakaPlayer.getVideoTracks().find(t => t.active);
    const currentH = active ? active.height : currentTargetQuality;

    const wanted = [1080, 720, 480, 360, 240, 144];
    const availableHeights = [...new Set(shakaPlayer.getVariantTracks().map(t => t.height))]
        .filter(h => wanted.includes(h))
        .sort((a, b) => b - a);

    const lowerHeights = availableHeights.filter(h => h < currentH);
    if (lowerHeights.length === 0) return;

    const nextLower = lowerHeights[0];
    console.warn(`[Quality] Network too low for ${currentH}p, dynamically switching down to ${nextLower}p`);

    isFallbackActive = true;
    applyQuality(nextLower, false);
}

function checkNetworkRecovery() {
    if (!shakaPlayer || !isFallbackActive) return;
    const video = document.getElementById('main-video');
    if (!video || video.paused || video.ended) return;

    const fwdBuffer = getForwardBuffer(video);
    const stats = shakaPlayer.getStats();

    const targetTrack = shakaPlayer.getVideoTracks().find(t => t.height === currentTargetQuality);
    const neededBw = targetTrack ? targetTrack.bandwidth * 1.3 : 3500000;

    if (fwdBuffer >= 15 && stats.estimatedBandwidth >= neededBw) {
        console.log(`[Quality] Network recovered (${Math.round(stats.estimatedBandwidth / 1000)} kbps), returning to ${currentTargetQuality}p`);
        isFallbackActive = false;
        applyQuality(currentTargetQuality, false);
    }
}

function setupQualityMenu() {
    const select = document.getElementById('quality-select');
    const wanted = [1080, 720, 480, 360, 240, 144];
    const availableHeights = [...new Set(shakaPlayer.getVariantTracks().map(t => t.height))]
        .filter(h => wanted.includes(h))
        .sort((a, b) => b - a);

    if (availableHeights.length === 0) {
        select.style.display = 'none';
        return;
    }

    select.innerHTML = availableHeights.map(h => `<option value="${h}">${h}p</option>`).join('');

    let target = 1080;
    if (isManualOverride && availableHeights.includes(currentTargetQuality)) {
        target = currentTargetQuality;
    } else {
        const prefQuality = typeof getSetting === 'function' ? getSetting('defaultQuality') : 'auto';
        const prefNum = Number(prefQuality);
        if (prefQuality && prefQuality !== 'auto' && Number.isFinite(prefNum)) {
            target = availableHeights.includes(prefNum)
                ? prefNum
                : availableHeights.reduce((best, h) => Math.abs(h - prefNum) < Math.abs(best - prefNum) ? h : best, availableHeights[0]);
        } else {
            target = availableHeights.includes(1080) ? 1080 : availableHeights[0];
        }
        currentTargetQuality = target;
        isManualOverride = false;
    }

    isFallbackActive = false;
    clearFallbackTimer();
    applyQuality(target, false);
    select.value = String(target);
    select.style.display = 'block';
}

document.getElementById('quality-select').addEventListener('change', (e) => {
    if (!shakaPlayer) return;
    const h = Number(e.target.value);
    if (!h) return;
    clearFallbackTimer();
    currentTargetQuality = h;
    isManualOverride = true;
    isFallbackActive = false;
    applyQuality(h, true);
});

const AUDIO_ROLE_NAMES = { main: 'original', dub: 'dubbed', description: 'audio description', commentary: 'commentary' };
let audioChoices = [];

function audioTrackKey(t) {
    return `${t.language}|${t.label ?? ''}|${t.roles.join(',')}`;
}

let preferredAudioKey = null;

function pickStartAudio() {
    if (preferredAudioKey) {
        const remembered = audioChoices.find(t => audioTrackKey(t) === preferredAudioKey);
        if (remembered) return remembered;
    }
    return audioChoices.find(t =>
        t.language.split('-')[0] === 'en' &&
        !t.roles.some(r => r === 'description' || r === 'commentary'));
}

function setupAudioMenu() {
    const select = document.getElementById('audio-select');
    const unique = new Map();
    for (const t of shakaPlayer.getAudioTracks()) {
        const key = audioTrackKey(t);
        if (!unique.has(key) || t.active) unique.set(key, t);
    }
    audioChoices = [...unique.values()];
    if (audioChoices.length < 2) {
        select.style.display = 'none';
        return;
    }

    const names = new Intl.DisplayNames(['en'], { type: 'language' });
    select.innerHTML = audioChoices.map((t, i) => {
        let name = t.label || t.language;
        try { name = t.label || names.of(t.language) || t.language; } catch (e) { }
        const roleKey = t.roles.find(r => AUDIO_ROLE_NAMES[r]);
        const role = roleKey ? ` (${AUDIO_ROLE_NAMES[roleKey]})` : '';
        return `<option value="${i}">${escapeHTML(name + role)}</option>`;
    }).join('');

    const active = shakaPlayer.getAudioTracks().find(t => t.active);
    let shownKey = audioTrackKey(active ?? audioChoices[0]);
    const target = pickStartAudio();
    if (target && audioTrackKey(target) !== shownKey) {
        shakaPlayer.selectAudioTrack(target);
        shownKey = audioTrackKey(target);
    }
    const idx = audioChoices.findIndex(t => audioTrackKey(t) === shownKey);
    select.value = String(idx >= 0 ? idx : 0);
    select.style.display = 'block';
}

document.getElementById('audio-select').addEventListener('change', (e) => {
    if (!shakaPlayer) return;
    const choice = audioChoices[Number(e.target.value)];
    if (choice){
         preferredAudioKey = audioTrackKey(choice);
        shakaPlayer.selectAudioTrack(choice);
    }
});

let captionChoices = [];

function setupCaptionMenu() {
    const select = document.getElementById('caption-select');
    captionChoices = shakaPlayer.getTextTracks();
    if (captionChoices.length === 0) {
        select.style.display = 'none';
        return;
    }
    const names = new Intl.DisplayNames(['en'], { type: 'language' });
    select.innerHTML = '<option value="off">Captions off</option>' + captionChoices.map((t, i) => {
        let name = t.label || t.language;
        try { name = t.label || names.of(t.language) || t.language; } catch (e) { console.warn("Caption menu failed: ",e); }
        return `<option value="${i}">${escapeHTML(name)}</option>`;
    }).join('');
    const active = captionChoices.findIndex(t => t.active);
    select.value = active >= 0 ? String(active) : 'off';
    select.style.display = 'block';
}

document.getElementById('caption-select').addEventListener('change', (e) => {
    if (!shakaPlayer) return;
    if (e.target.value === 'off') {
        shakaPlayer.selectTextTrack(null);
        return;
    }
    const track = captionChoices[Number(e.target.value)];
    if (track) {
        shakaPlayer.selectTextTrack(track);
    }
});

   let sabrAdapter = null;

function disposeSabr() {
    if (sabrAdapter) {
        try { sabrAdapter.dispose(); } catch (e) { console.warn('SABR dispose failed:', e); }
        sabrAdapter = null;
    }
}

async function loadStreamIntoPlayer(player, videoId, streamData, resumeAt) {
    disposeSabr();
    if (streamData.mode === 'sabr') {
        let cachedPoToken = streamData.poToken || '';
        let poPromise = null;
        const adapter = SABR.createSabrAdapter(streamData.clientInfo);
        sabrAdapter = adapter;

        adapter.onMintPoToken(async () => {
            if (cachedPoToken) return cachedPoToken;
            if (!poPromise) {
                poPromise = window.api.mintPoToken(videoId)
                    .then((t) => { cachedPoToken = t || ''; return cachedPoToken; })
                    .catch((e) => { console.warn('mintPoToken failed:', e); return ''; })
                    .finally(() => { poPromise = null; });
            }
            return poPromise;
        });

        adapter.onReloadPlayerResponse(async (reloadContext) => {
        console.warn('[SABR] server asked for a reload', reloadContext);
        cachedPoToken = '';
        try {
        const r = await window.api.reloadStream(videoId, streamData.client, reloadContext);
        console.warn('[SABR] reload result:',
            'url?', !!r.serverAbrStreamingUrl,
            'config?', r.ustreamerConfig ? String(r.ustreamerConfig).length : 'MISSING',
            'poToken?', r.poToken ? r.poToken.length : 'MISSING');
        if (sabrAdapter !== adapter) return;
        if (r.poToken) cachedPoToken = r.poToken;
        if (r.serverAbrStreamingUrl) adapter.setStreamingURL(r.serverAbrStreamingUrl);
        if (r.ustreamerConfig) adapter.setUstreamerConfig(r.ustreamerConfig);
        } catch (e) {
        console.error('SABR reload failed:', e);
        }
    });

        adapter.attach(player);
        adapter.setStreamingURL(streamData.serverAbrStreamingUrl);
        adapter.setUstreamerConfig(streamData.ustreamerConfig);
        adapter.setServerAbrFormats(streamData.sabrFormats);
    }
    await player.load(streamData.manifestUri, resumeAt);
}

async function playVideo(videoData, opts = {}) {
    const isShortMode = Boolean(opts.isShort || videoData?.isShort);
    if (!isShortMode && typeof cleanupShortsMode === 'function') {
        cleanupShortsMode(false);
    }
    if (!opts.isReload && !isShortMode && typeof isMiniOrFloating === 'function' && isMiniOrFloating()) {
        if (currentVideoData?.id === videoData.id && typeof isMinimizedPlayer === 'function' && isMinimizedPlayer()) {
            if (typeof expandMiniPlayer === 'function') expandMiniPlayer();
            return;
        }
        if (typeof resetMiniPlayerState === 'function') resetMiniPlayerState();
    }
    if (!opts.fromPlaylist && !opts.isReload && typeof clearActivePlaylist === 'function') {
        clearActivePlaylist();
    }
    if (typeof closeSavePopup === 'function') closeSavePopup();
    if (typeof clearEndScreen === 'function') clearEndScreen();
    if (typeof clearResumeNotice === 'function') clearResumeNotice();
    if (typeof clearBoxClickTimer === 'function') clearBoxClickTimer();
    if (typeof cleanupSponsorBlock === 'function') cleanupSponsorBlock();
    const prevVid = currentVideoData;
    const prevEl = document.getElementById('main-video');
    if (prevVid && prevVid.id !== videoData.id && prevEl && Number.isFinite(prevEl.currentTime) && prevEl.currentTime > 0) {
        if (typeof updateHistoryPosition === 'function') updateHistoryPosition(prevVid.id, prevEl.currentTime, prevEl.duration);
    }
    const myToken = ++playToken;
    const isSameVideo = Boolean(opts.isReload && lastVideoId === videoData.id);
    currentVideoData = videoData;
    lastVideoId = videoData.id;
    if (!isSameVideo) autoReloadCount = 0;
    clearRecoverTimer();
    if (typeof clearPlayerError === 'function') clearPlayerError();
    if (typeof closeReloadPopup === 'function') closeReloadPopup();
    closePiP();
    document.getElementById('quality-select').style.display = 'none';
    document.getElementById('audio-select').style.display = 'none';
    document.getElementById('caption-select').style.display = 'none';
    const container = document.getElementById('iframe-container');
    container.innerHTML = '<video id="main-video" autoplay disablePictureInPicture></video>';
    buildPlayerUI(videoData.title);
    if (isShortMode) {
        clearWatchPage();
        if (opts.isReload && typeof startShortTiming === 'function') startShortTiming(videoData.id);
        if (typeof setupShortsViewerUI === 'function') setupShortsViewerUI(videoData);
    } else if (!opts.isReload) {
        resetWatchPage(videoData);
        loadWatchPage(videoData);
        if (typeof initMiniWatchObserver === 'function') initMiniWatchObserver();
    }
    document.getElementById('video-player-modal').style.display = 'flex';
    if (!isShortMode && (!opts.isReload || typeof isMinimizedPlayer !== 'function' || !isMinimizedPlayer())) {
        document.body.classList.add('watching');
    }
    let player = null;
    try {
        let streamFromCache = false;
        let streamPromise;
        if (isShortMode && typeof takeShortStream === 'function') {
            const taken = takeShortStream(videoData.id, { bypassCache: Boolean(opts.isReload) });
            streamPromise = taken.promise;
            streamFromCache = Boolean(taken.fromCache);
        } else {
            streamPromise = window.api.getStream(videoData.id);
        }
        const videoEl = document.getElementById('main-video');
        disposeSabr();
        if (shakaPlayer) {
            try { await shakaPlayer.destroy(); } catch (e) {}
            shakaPlayer = null;
        }
        if (myToken !== playToken) return;
        shakaPlayer = new shaka.Player();

        shakaPlayer.getNetworkingEngine().registerResponseFilter((type, response) => {
            if (type === shaka.net.NetworkingEngine.RequestType.TEXT || (typeof response.uri === 'string' && response.uri.includes('/api/timedtext'))) {
                try {
                    if (response.data) {
                        const decoder = new TextDecoder('utf-8');
                        let str = typeof response.data === 'string' ? response.data : decoder.decode(response.data);
                        str = str.replace(/\s+align:\S+/g, ' align:center').replace(/\s+position:\S+/g, '');
                        response.data = new TextEncoder().encode(str);
                    }
                } catch (e) {
                    console.warn('Caption response filter error:', e);
                }
            }
        });

        player = shakaPlayer;
        player.addEventListener('variantchanged', () => {
            const t = player.getVideoTracks().find(t => t.active);
            if (t) console.log(`[Quality] now playing ${t.height}p (${t.codecs})`);
        });

        let currentStream = null;
        const failedClients = new Set();
        let recovering = false;
        let recoveries = 0;
        let unplayableStop = false;

        function handleFailureOverlay(reason) {
            if (typeof getReloadMode === 'function' && getReloadMode() === 'automatic' && autoReloadCount < 3) {
                autoReloadCount++;
                console.warn(`[AutoReload #${autoReloadCount}/3] ${reason}`);
                reloadCurrentVideo(true);
                return;
            }
            showPlayerError('Playback failed. Press Reload to try again.');
        }

        async function recoverStream(reason, badClient) {
            if (recovering || unplayableStop || shakaPlayer !== player || myToken !== playToken) return;
            if (recoveries >= 8) {
                console.error(`[Recover] giving up after ${recoveries} attempts (${reason})`);
                handleFailureOverlay(reason);
                return;
            }
            recovering = true;
            recoveries++;
            if (badClient) failedClients.add(badClient);
            console.warn(`[Recover #${recoveries}] ${reason}; avoiding clients:`, [...failedClients]);
            try {
                await new Promise(r => { recoverTimer = setTimeout(r, Math.min(500 * recoveries, 3000)); });
                recoverTimer = null;
                if (shakaPlayer !== player || myToken !== playToken) return;
                const v = document.getElementById('main-video');
                const resumeAt = v?.currentTime ?? 0;
                const wasPaused = v?.paused ?? false;
                const fresh = await window.api.getStream(videoData.id, [...failedClients]);
                if (shakaPlayer !== player || myToken !== playToken) return;
                currentStream = fresh;
                console.log(`[Recover] reloading at ${Math.round(resumeAt)}s via ${fresh.client} (${fresh.mode})`);
                await loadStreamIntoPlayer(player, videoData.id, fresh, resumeAt);
                setupQualityMenu();
                try { setupAudioMenu(); } catch (e) { console.warn('Audio menu failed:', e); }
                try { setupCaptionMenu(); } catch (e) { console.warn('Caption menu failed:', e); }
                refreshPlayerUI();
                if (!wasPaused) v?.play().catch(() => {});
            } catch (err) {
                console.error('Stream recovery failed:', err);
                const unplayable = getUnplayableReason(err);
                if (unplayable && shakaPlayer === player && myToken === playToken) {
                    unplayableStop = true;
                    stopHealthCheck();
                    clearFallbackTimer();
                    clearRecoverTimer();
                    disposeSabr();
                    if (typeof showUnplayableError === 'function') showUnplayableError(unplayable);
                }
            } finally {
                recovering = false;
            }
        }

        player.addEventListener('error', (e) => {
            const d = e.detail;
            console.warn('Shaka error:', d.code, d.data);
            if (typeof d.data?.[0] === 'string' && d.data[0].startsWith('https://www.youtube.com/api/timedtext')) {
                console.warn('caption request failed:', d.code, d.data[1]);
                return;
            }
            const isExhausted = d.code === 1010;
            const rawUrl = typeof d.data?.[0] === 'string' ? d.data[0] : d.data?.[0]?.data?.[0];
            let refusedUrl = null;
            try { refusedUrl = new URL(rawUrl); } catch (err) { }
            if (refusedUrl) {
                const q = (k) => refusedUrl.searchParams.get(k);
                console.warn('refused request:', {
                    ...Object.fromEntries(['mime', 'itag', 'c', 'range', 'expire'].map(k => [k, q(k)])),
                    hasPot: !!q('pot'), hasN: !!q('n'),
                });
            }
            const innerStatus = isExhausted ? d.data?.[0]?.data?.[1] : d.data?.[1];
            const innerCode = isExhausted ? d.data?.[0]?.code : d.code;
            const refused = (innerCode === 1001 && (innerStatus === 403 || innerStatus === 410));
            const unreachable = d.code === 1002 || d.code === 1003 || isExhausted;
            if (d.severity !== 2 || !(refused || unreachable)) return;
            recoverStream(`shaka ${d.code}/${innerStatus}`, currentStream?.client);
        });

        await shakaPlayer.attach(videoEl);
        if (myToken !== playToken || shakaPlayer !== player) return;

        shakaPlayer.configure({
            abr: {
                enabled: true,
                defaultBandwidthEstimate: 5000000,
                switchInterval: 4,
                bandwidthDowngradeTarget: 0.7,
                bandwidthUpgradeTarget: 0.85
            },
            streaming: {
                bufferingGoal: 30,
                rebufferingGoal: 2,
                bufferBehind: 30,
                retryParameters: { maxAttempts: 5, baseDelay: 500, backoffFactor: 2, timeout: 30000, connectionTimeout: 5000, stallTimeout: 8000 }
            }
        });

        const streamData = await streamPromise;
        if (isShortMode && typeof logShortTiming === 'function') {
            logShortTiming('get-stream finished', streamFromCache ? 'cached' : 'network', videoData.id);
        }
        if (myToken !== playToken || document.getElementById('video-player-modal').style.display === 'none') {
            disposeSabr();
            if (shakaPlayer === player) { await player.destroy(); shakaPlayer = null; }
            return;
        }

        currentStream = streamData;
        console.log(`[Stream] ${streamData.mode} via ${streamData.client}`);
        let resumeTarget = opts.resumeAt;
        if (!isShortMode && resumeTarget === undefined && typeof getResumePosition === 'function') {
            resumeTarget = getResumePosition(videoData.id, videoData.durationSeconds);
        }
        const startAt = resumeTarget > 3 ? resumeTarget : undefined;
        await loadStreamIntoPlayer(player, videoData.id, streamData, startAt);
        if (myToken !== playToken) return;
        if (isShortMode) {
            if (typeof logShortTiming === 'function') logShortTiming('player.load finished', '', videoData.id);
            if (typeof attachShortsVideoHooks === 'function') attachShortsVideoHooks(videoEl, myToken, videoData.id);
        }
        if (!isShortMode && typeof initSponsorBlock === 'function') initSponsorBlock(videoData, videoEl);
        videoEl.play().catch(() => {});
        if (!isShortMode) applySavedSpeed(videoEl);
        else videoEl.playbackRate = 1;
        setupQualityMenu();
        try { setupAudioMenu(); } catch (e) { console.warn('Audio menu failed:', e); }
        try { setupCaptionMenu(); } catch (e) { console.warn('Caption menu failed:', e); }
        refreshPlayerUI();

        stopHealthCheck();
        videoEl.addEventListener('waiting', () => {
            clearFallbackTimer();
            fallbackTimer = setTimeout(() => {
                const v = document.getElementById('main-video');
                if (v && v.readyState < 3 && !v.paused && !v.seeking) {
                    handleNetworkTooLow();
                }
            }, 2500);
        });

        let historyRecordedForToken = false;
        let resumeNoticeShown = false;

        videoEl.addEventListener('playing', () => {
            clearFallbackTimer();
            if (typeof clearPlayerError === 'function') clearPlayerError();
            if (!historyRecordedForToken) {
                historyRecordedForToken = true;
                if (typeof recordWatchHistory === 'function') recordWatchHistory(videoData, videoEl);
            }
            if (!resumeNoticeShown && !opts.isReload && opts.resumeAt === undefined && startAt > 10) {
                resumeNoticeShown = true;
                if (typeof showResumeNotice === 'function') showResumeNotice(startAt, videoData.id);
            }
        });

        videoEl.addEventListener('pause', () => {
            if (historyRecordedForToken && !videoEl.ended && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0) {
                if (typeof updateHistoryPosition === 'function') updateHistoryPosition(videoData.id, videoEl.currentTime, videoEl.duration);
            }
        });

        videoEl.addEventListener('ended', () => {
            if (historyRecordedForToken && Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
                if (typeof updateHistoryPosition === 'function') updateHistoryPosition(videoData.id, videoEl.duration, videoEl.duration);
            }
            if (unplayableStop || shakaPlayer !== player || myToken !== playToken) return;
            if (document.getElementById('iframe-container')?.querySelector('.player-error')) return;
            if (typeof handlePlayerEnded === 'function') handlePlayerEnded(myToken);
        });

        historySaveInterval = setInterval(() => {
            if (!shakaPlayer) return;
            const v = document.getElementById('main-video');
            if (!v || v.paused || v.ended || !historyRecordedForToken) return;
            if (typeof updateHistoryPosition === 'function') updateHistoryPosition(videoData.id, v.currentTime, v.duration);
        }, 5000);

        let lastT = -1, stuckTicks = 0, goodTicks = 0;
        healthCheckInterval = setInterval(() => {
            if (!shakaPlayer) return;
            const v = document.getElementById('main-video');
            if (!v || v.paused || v.ended) return;

            const t = v.currentTime;
            if (Math.abs(t - lastT) < 0.05 && (v.readyState < 3 || v.seeking)) {
                stuckTicks++;
                goodTicks = 0;
            } else {
                stuckTicks = 0;
                if (++goodTicks >= 7) {
                    recoveries = 0;
                    autoReloadCount = 0;
                }
            }
            lastT = t;
            if (stuckTicks >= 3) {
                stuckTicks = 0;
                recoverStream('video stuck for ~9s', currentStream?.client);
                return;
            }

            const fwd = getForwardBuffer(v);
            const active = shakaPlayer.getVideoTracks().find(t => t.active);

            if (active && active.height === currentTargetQuality && fwd < 0.8 && v.readyState < 3) {
                handleNetworkTooLow();
            } else if (isFallbackActive) {
                checkNetworkRecovery();
            }
        }, 3000);
    } catch (err) {
        console.error('Play error:', err);
        if (myToken === playToken) {
            const unplayable = getUnplayableReason(err);
            if (unplayable) {
                stopHealthCheck();
                clearFallbackTimer();
                clearRecoverTimer();
                disposeSabr();
                if (shakaPlayer === player) {
                    try { await shakaPlayer.destroy(); } catch (e) {}
                    shakaPlayer = null;
                }
                if (myToken === playToken && typeof showUnplayableError === 'function') {
                    showUnplayableError(unplayable);
                }
                return;
            }
            if (typeof getReloadMode === 'function' && getReloadMode() === 'automatic' && autoReloadCount < 3) {
                autoReloadCount++;
                console.warn(`[AutoReload #${autoReloadCount}/3] play error`);
                recoverTimer = setTimeout(() => {
                    recoverTimer = null;
                    if (myToken === playToken) reloadCurrentVideo(true);
                }, 1000);
            } else {
                showPlayerError('Playback failed. Press Reload to try again.');
            }
        }
    }
}

function cleanupPlaybackSession() {
    const closingVideo = currentVideoData;
    const closingEl = document.getElementById('main-video');
    if (closingVideo && closingEl && Number.isFinite(closingEl.currentTime) && closingEl.currentTime > 0) {
        if (typeof updateHistoryPosition === 'function') updateHistoryPosition(closingVideo.id, closingEl.currentTime, closingEl.duration);
    }
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    closePiP();
    clearFallbackTimer();
    clearRecoverTimer();
    stopHealthCheck();
    playToken++;
    currentVideoData = null;
    lastVideoId = null;
    autoReloadCount = 0;
    if (typeof clearPlayerError === 'function') clearPlayerError();
    if (typeof closeReloadPopup === 'function') closeReloadPopup();
    if (typeof clearEndScreen === 'function') clearEndScreen();
    if (typeof clearResumeNotice === 'function') clearResumeNotice();
    if (typeof clearBoxClickTimer === 'function') clearBoxClickTimer();
    if (typeof closeSavePopup === 'function') closeSavePopup();
    if (typeof clearActivePlaylist === 'function') clearActivePlaylist();
    if (typeof cleanupSponsorBlock === 'function') cleanupSponsorBlock();
    isFallbackActive = false;
    disposeSabr();
    if (shakaPlayer) { shakaPlayer.destroy(); shakaPlayer = null; }
}

function closePlayer() {
    cleanupPlaybackSession();
    if (typeof cleanupShortsMode === 'function') cleanupShortsMode(false);
    if (typeof resetMiniPlayerState === 'function') resetMiniPlayerState();
    clearWatchPage();
    document.body.classList.remove('watching', 'rail-open', 'mini-mode');
    document.getElementById('video-player-modal').style.display = 'none';
    document.getElementById('iframe-container').innerHTML = '';
}

function ViewsConverter(views) {
    if (views >= 1000000) return (views / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
    if (views >= 1000) return (views / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
    return views;
}

function shortViews(text) {
    if (!text) return '';
    const match = text.match(/^([\d,]+)\s+(views?|watching)/i);
    if (!match) return text;
    const n = parseInt(match[1].replace(/,/g, ''), 10);
    return ViewsConverter(n) + ' ' + match[2];
}

function formatDuration(totalSeconds) {
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function escapeHTML(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function CreateCard(videoData, opts = {}) {
    const grid = opts.container || document.getElementById('video-grid');
    const card = document.createElement('div');
    card.className = 'video-card';
    card._video = videoData;

    const vid = encodeURIComponent(videoData.id);
    const hd = !!channelPageEl && gridCards.contains(channelPageEl);
    const thumbChain = (hd
        ? [
            `https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`,
            `https://i.ytimg.com/vi/${vid}/hq720.jpg`,
             videoData.thumbnail,
            `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`,
        ]
        : [
            videoData.thumbnail,
            `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        ]).filter(Boolean);

       const durHtml = opts.hideDuration ? '' : `<span class="duration-badge">${videoData.isLive ? 'LIVE' : formatDuration(videoData.durationSeconds)}</span>`;
       const newHtml = opts.isNew ? '<span class="subs-new-badge">New</span>' : '';
       card.innerHTML = `
        <div class="thumbnail-container">
         <img class="card-thumb" src="${escapeHTML(thumbChain[0])}" alt="Thumbnail" draggable="false">
         ${newHtml}${durHtml}  </div>
        <div class="video-info">
            <img class="channel-avatar" src="${escapeHTML(videoData.channelLogo)}" alt="Channel Avatar" draggable="false">
            <div class="video-details">
                <h3 class="video-title">${escapeHTML(videoData.title)}</h3>
                <p class="channel-name">${escapeHTML(videoData.channel)}</p>
                <p class="video-views">${escapeHTML(shortViews(videoData.viewsText))}${videoData.publishedText ? ' • ' + escapeHTML(videoData.publishedText) : ''}</p>
            </div>
        </div>
    `;
    const hideBtn = document.createElement('button');
    hideBtn.type = 'button';
    hideBtn.className = 'card-hide';
    hideBtn.title = 'Hide this channel';
    hideBtn.textContent = '✕';
    ['mousedown', 'touchstart'].forEach(ev => hideBtn.addEventListener(ev, (e) => e.stopPropagation()));
    hideBtn.addEventListener('click', (e) => { e.stopPropagation(); blockChannel(videoData); });
    const thumbWrap = card.querySelector('.thumbnail-container');
    thumbWrap.appendChild(hideBtn);
    if (typeof applyThumbnailProgressBar === 'function') {
        applyThumbnailProgressBar(thumbWrap, videoData.id, videoData.durationSeconds);
    }

    const thumb = card.querySelector('.card-thumb');
    if (grid.children.length > 6) thumb.loading = 'lazy';
    else thumb.fetchPriority = 'high';
    let thumbStep = 0;
    thumb.addEventListener('error', () => {
        thumbStep++;
        if (thumbStep < thumbChain.length) thumb.src = thumbChain[thumbStep];
    });

    if (videoData.channelId) {
    card.querySelectorAll('.channel-avatar, .channel-name').forEach(el => {
        el.style.cursor = 'pointer';
        el.addEventListener('click', (e) => {
            e.stopPropagation();
            openChannel({ id: videoData.channelId, name: videoData.channel, logo: videoData.channelLogo });
        });
    });
}

    let pressTimer = null;
    let isHolding = false;
    let isLongPressFired = false;
    let startX = 0;
    let startY = 0;

    const startHold = (x, y) => {
        if (isHolding) return;
        isHolding = true;
        isLongPressFired = false;
        startX = x;
        startY = y;
        card.classList.add('pressing');

        pressTimer = setTimeout(() => {
            if (isHolding) {
                isLongPressFired = true;
                card.classList.remove('pressing');
                openSubscribeModal(videoData);
                isHolding = false;
            }
        }, 800);
    };

    const cancelHold = () => {
        isHolding = false;
        if (pressTimer) clearTimeout(pressTimer);
        card.classList.remove('pressing');
    };

    card.addEventListener('contextmenu', (e) => e.preventDefault());

    card.addEventListener('touchstart', (e) => {
        startHold(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });

    card.addEventListener('touchmove', (e) => {
        if (!isHolding) return;
        if (Math.abs(e.touches[0].clientX - startX) > 20 || Math.abs(e.touches[0].clientY - startY) > 20) {
            cancelHold();
        }
    }, { passive: true });

    card.addEventListener('touchend', cancelHold);
    card.addEventListener('touchcancel', cancelHold);

    card.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        startHold(e.clientX, e.clientY);
    });

    card.addEventListener('mousemove', (e) => {
        if (!isHolding) return;
        if (Math.abs(e.clientX - startX) > 20 || Math.abs(e.clientY - startY) > 20) cancelHold();
    });

    card.addEventListener('mouseup', cancelHold);
    card.addEventListener('mouseleave', cancelHold);

    card.addEventListener('click', (e) => {
        if (!isLongPressFired) {
            playVideo(videoData);
        }
    });

    grid.appendChild(card);
}

function appendItems(items) {
    items.forEach(item => {
        if (displayVideo.has(item.id)) return;
        displayVideo.add(item.id);
        if (item.resultType === 'channel' && typeof createSearchChannelCard === 'function') createSearchChannelCard(item, gridCards);
        else if (item.resultType === 'playlist' || channelMode === 'playlists') createPlaylistCard(item);
        else CreateCard(item);
    });
}

function clearChannelBody() {
    if (typeof cleanupChannelHomeObservers === 'function') cleanupChannelHomeObservers();
    [...gridCards.children].forEach(el => { if (el !== channelPageEl) el.remove(); });
    displayVideo.clear();
}

function addChannelNote(text) {
    const p = document.createElement('p');
    p.className = 'channel-note';
    p.textContent = text;
    gridCards.appendChild(p);
}

function toggleSub(sub) {
    toggleSubscription({ id: sub.id, name: sub.name, avatar: sub.avatar ?? sub.logo ?? '' });
}

function createPlaylistCard(p) {
    const card = document.createElement('div');
    card.className = 'video-card';
    card.innerHTML = `
        <div class="thumbnail-container">
            <img class="card-thumb" src="${escapeHTML(p.thumbnail)}" alt="Playlist thumbnail" draggable="false">
            <span class="duration-badge">${escapeHTML(p.count || 'Playlist')}</span>
        </div>
        <div class="video-info">
            <div class="video-details">
                <h3 class="video-title">${escapeHTML(p.title)}</h3>
                <p class="channel-name">Playlist</p>
            </div>
        </div>`;
    card.addEventListener('click', () => openPlaylist(p));
    gridCards.appendChild(card);
}

function renderChannelAbout(about) {
    const box = document.createElement('div');
    box.className = 'channel-about';
    const lines = [about.joined, about.views, about.country].filter(Boolean);
    const desc = document.createElement('p');
    desc.textContent = about.description || 'No description.';
    box.appendChild(desc);
    lines.forEach(l => { const p = document.createElement('p'); p.className = 'channel-about-line'; p.textContent = l; box.appendChild(p); });
    gridCards.appendChild(box);
}

function renderChannelHeader(data, sub) {
    const h = data.header;
    const el = document.createElement('section');
    el.className = 'channel-page';
    el.innerHTML = `
        ${h.banner ? `<img class="channel-banner" src="${escapeHTML(h.banner)}" alt="" draggable="false">` : ''}
        <div class="channel-head">
            <img class="channel-head-avatar" src="${escapeHTML(h.avatar || sub.avatar || sub.logo || '')}" alt="" draggable="false">
            <div class="channel-head-info">
                <h1>${escapeHTML(h.name || sub.name)}</h1>
                <p class="channel-head-meta">${[h.handle, h.subs, h.videos].filter(Boolean).map(escapeHTML).join(' • ')}</p>
                <p class="channel-head-desc">${escapeHTML(h.description)}</p>
                <button class="channel-sub-btn"></button>
            </div>
        </div>
        <nav class="channel-tabs"></nav>`;

    const subObj = { id: sub.id, name: h.name || sub.name, avatar: h.avatar || sub.avatar || sub.logo || '' };
    currentChannelSub = subObj;
    const subBtn = el.querySelector('.channel-sub-btn');
    const paintSub = () => {
        const on = isSubscribed(subObj.id);
        subBtn.textContent = on ? 'Subscribed' : 'Subscribe';
        subBtn.classList.toggle('on', on);
    };
    paintSub();
    subBtn.addEventListener('click', () => { toggleSubscription(subObj); paintSub(); });

    const defs = [['home', 'Home'], ['videos', 'Videos'], ['shorts', 'Shorts'], ['live', 'Live'], ['playlists', 'Playlists'], ['about', 'About']]
        .filter(([key]) => data.tabs[key]);
    const nav = el.querySelector('.channel-tabs');
    nav.innerHTML = defs.map(([k, label]) => `<button data-tab="${k}">${label}</button>`).join('');
    nav.querySelectorAll('button').forEach(b => b.addEventListener('click', () => showChannelTab(b.dataset.tab)));
    const initialTab = data.tabs.home ? 'home' : (defs[0]?.[0] || 'videos');
    nav.querySelector(`[data-tab="${initialTab}"]`)?.classList.add('active');

    channelPageEl = el;
    gridCards.appendChild(el);
    return initialTab;
}

async function openChannel(sub) {
    if (!sub?.id) return;
    if (typeof dismissWatchToMini === 'function') dismissWatchToMini();
    else if (playerOpen()) closePlayer();
    if (typeof clearChannelHomeCache === 'function') clearChannelHomeCache();
    if (typeof cleanupHomeShelves === 'function') cleanupHomeShelves();
    const token = ++channelToken;
    activeSearchToken++;
    isSearchActive = true;
    limitPopupShown = false;
    feedExhausted = true;
    channelMode = null;
    channelPageEl = null;
    document.querySelector('.search-form').classList.remove('highlight-active');
    document.querySelector('.mobile-search-trigger').classList.remove('highlight-active');
    document.querySelector('.brack').classList.remove('active');

    gridCards.scrollTop = 0;
    gridCards.innerHTML = '';
    displayVideo.clear();
    showSkeletons(8);

    try {
        const data = await window.api.channelOpen(sub.id);
        if (token !== channelToken) return;
        removeSkeletons();
        const initialTab = renderChannelHeader(data, sub);
        if (initialTab === 'home' && typeof loadChannelHomeTab === 'function') {
            loadChannelHomeTab(sub.id, token);
        } else if (initialTab && initialTab !== 'videos') {
            showChannelTab(initialTab);
        } else {
            channelMode = 'videos';
            feedExhausted = !data.hasMore;
            if (data.items.length === 0) addChannelNote('Nothing here yet.');
            appendItems(data.items);
        }
    } catch (err) {
        if (token !== channelToken) return;
        console.error('Channel error:', err);
        removeSkeletons();
        if (typeof renderChannelRetryState === 'function') {
            renderChannelRetryState(gridCards, 'Could not load channel. Check your connection and try again.', () => openChannel(sub));
        } else {
            showLimitPopup('Could not load channel', 'Please try again.');
        }
    }
}

async function showChannelTab(tab) {
    const token = channelToken;
    channelPageEl.querySelectorAll('.channel-tabs button')
        .forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    clearChannelBody();
    channelMode = null;
    feedExhausted = true;
    if (tab === 'home' && typeof loadChannelHomeTab === 'function' && currentChannelSub) {
        loadChannelHomeTab(currentChannelSub.id, token);
        return;
    }
    if (tab === 'shorts' && typeof loadChannelShortsTab === 'function' && currentChannelSub) {
        loadChannelShortsTab(currentChannelSub.id, token);
        return;
    }
    showSkeletons(6);
    try {
        const data = await window.api.channelTab(tab);
        if (token !== channelToken) return;
        removeSkeletons();
        if (data.about) { renderChannelAbout(data.about); return; }
        channelMode = tab === 'playlists' ? 'playlists' : 'videos';
        feedExhausted = !data.hasMore;
        if (data.items.length === 0) addChannelNote('Nothing here yet.');
        appendItems(data.items);
    } catch (err) {
        if (token !== channelToken) return;
        console.error('Channel tab error:', err);
        removeSkeletons();
        addChannelNote('Could not load this tab.');
    }
}

async function openPlaylist(p) {
    const token = channelToken;
    const prevTab = channelPageEl?.querySelector('.channel-tabs button.active')?.dataset.tab || 'playlists';
    clearChannelBody();
    channelMode = null;
    feedExhausted = true;
    const back = document.createElement('button');
    back.className = 'channel-back';
    back.textContent = channelPageEl ? (prevTab === 'home' ? '← Back to Home' : '← Back to playlists') : '← Back to results';
    back.addEventListener('click', () => {
        if (channelPageEl) channelPageEl.querySelector(`[data-tab="${prevTab}"]`)?.click();
        else performSearch(lastSearchQuery || searchInput.value.trim(), { saveHistory: false });
    });
    gridCards.appendChild(back);
    showSkeletons(6);
    try {
        const data = await window.api.playlist(p.id);
        if (token !== channelToken) return;
        removeSkeletons();
        channelMode = 'videos';
        feedExhausted = !data.hasMore;
        if (data.items.length === 0) addChannelNote('This playlist is empty.');
        appendItems(data.items);
    } catch (err) {
        if (token !== channelToken) return;
        console.error('Playlist error:', err);
        removeSkeletons();
        addChannelNote('Could not load this playlist.');
    }
}

function renderSubscriptions() {
    subsContainer.innerHTML = '';
    const headBtn = document.createElement('button');
    headBtn.type = 'button';
    headBtn.id = 'sidebar-subs-btn';
    headBtn.className = 'home subs-heading-btn';
    headBtn.title = 'Subscriptions';
    headBtn.innerHTML = '<i class="uil uil-tv-retro"></i><span>Subscriptions</span>';
    headBtn.addEventListener('click', () => {
        if (typeof openSubscriptionsFeed === 'function') openSubscriptionsFeed();
    });
    subsContainer.appendChild(headBtn);
    const subs = getSubscriptions();

    if (subs.length === 0) {
        subsContainer.insertAdjacentHTML('beforeend', '<p style="color: #aaa; font-size: 13px; padding: 10px 12px; line-height: 1.5; margin: 0;">No subscriptions yet.<br><br>💡 Try long-pressing on any video to subscribe to the channel!</p>');
        return;
    }

    subs.forEach(sub => {
        const rowDiv = document.createElement('div');
        rowDiv.style.display = 'flex';
        rowDiv.style.alignItems = 'center';
        rowDiv.style.justifyContent = 'space-between';
        rowDiv.style.paddingRight = '12px';

        const btn = document.createElement('button');
        btn.className = 'home';

        btn.style.flex = '1';
        const miniLogo = (sub.avatar || sub.logo) ? (sub.avatar || sub.logo) : `https://ui-avatars.com/api/?name=${encodeURIComponent(sub.name)}&background=random&color=fff`;
                const logoImg = document.createElement('img');
        logoImg.src = miniLogo;
        logoImg.style.cssText = 'width: 24px; height: 24px; border-radius: 50%; object-fit: cover;';
        const nameSpan = document.createElement('span');
        nameSpan.textContent = sub.name;
        btn.append(logoImg, ' ', nameSpan);

       btn.addEventListener('click', () => openChannel(sub));

        const unsubBtn = document.createElement('button');
        unsubBtn.innerHTML = '<i class="uil uil-times"></i>';
        unsubBtn.className = 'unsub-btn';
        unsubBtn.addEventListener('click', () => {
            toggleSubscription(sub);
        });

        rowDiv.appendChild(btn);
        rowDiv.appendChild(unsubBtn);
        subsContainer.appendChild(rowDiv);
    });
}
window.addEventListener('DOMContentLoaded', renderSubscriptions);

const DEFAULT_BLOCK_WORDS = ['nonstop', 'comedy video', 'funny video', 'new funny', 'try not to laugh', 'prank', 'skibidi', 'sigma', 'rizz', 'gyatt'];

function loadBlocklist() {
    try {
        const saved = JSON.parse(localStorage.getItem('mytube_blocklist'));
        if (saved && Array.isArray(saved.channels) && Array.isArray(saved.words)) return saved;
    } catch (e) { console.log('blocklist load error:', e); }
    return { channels: [], words: [...DEFAULT_BLOCK_WORDS] };
}
let blocklist = loadBlocklist();

function saveBlocklist() {
    try { localStorage.setItem('mytube_blocklist', JSON.stringify(blocklist)); }
    catch (e) { console.log('blocklist save error:', e); }
}

const sameChannel = (a, b) => (a.channelId && b.channelId) ? a.channelId === b.channelId : a.channel === b.channel;

function matchesBlocklist(v) {
    if (blocklist.channels.some(c => sameChannel({ channelId: c.id, channel: c.name }, v))) return true;
    const title = (v.title || '').toLowerCase();
    const channel = (v.channel || '').toLowerCase();
    return blocklist.words.some(w => {
        const k = w.toLowerCase();
        return k && (title.includes(k) || channel.includes(k));
    });
}

function isBlocked(v) {
    if (channelMode || isSearchActive) return false;
    return matchesBlocklist(v);
}

function blockChannel(v) {
    if (!blocklist.channels.some(c => sameChannel({ channelId: c.id, channel: c.name }, v))) {
        blocklist.channels.push({ id: v.channelId || '', name: v.channel });
        saveBlocklist();
    }
    gridCards.querySelectorAll('.video-card').forEach(card => {
        if (card._video && sameChannel(card._video, v)) card.remove();
    });
}

let draftChannels = [];

function paintFilterChannels() {
    const box = document.getElementById('filters-channels');
    box.innerHTML = '';
    if (draftChannels.length === 0) { box.textContent = 'No hidden channels yet. Use the ✕ on a video card.'; return; }
    draftChannels.forEach((c, i) => {
        const row = document.createElement('div');
        row.className = 'filters-row';
        const name = document.createElement('span');
        name.textContent = c.name || c.id;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Unhide';
        btn.addEventListener('click', () => { draftChannels.splice(i, 1); paintFilterChannels(); });
        row.append(name, btn);
        box.appendChild(row);
    });
}

function openFilters() {
    document.getElementById('filters-words').value = blocklist.words.join('\n');
    draftChannels = [...blocklist.channels];
    paintFilterChannels();
    document.getElementById('filters-modal').style.display = 'flex';
}

document.getElementById('filters-btn').addEventListener('click', openFilters);
document.getElementById('filters-cancel').addEventListener('click', () => {
    document.getElementById('filters-modal').style.display = 'none';
});
document.getElementById('filters-save').addEventListener('click', () => {
    blocklist.words = document.getElementById('filters-words').value
        .split('\n').map(w => w.trim()).filter(Boolean);
    blocklist.channels = draftChannels;
    saveBlocklist();
    document.getElementById('filters-modal').style.display = 'none';
    if (!isSearchActive && !channelMode) loadMixedFeed();
});

function openSubscribeModal(video) {
    targetSubChannel = video;
    const isSubbed = isSubscribed(video.channelId);

    if (isSubbed) {
        document.getElementById('sub-modal-title').innerText = `Unsubscribe from ${video.channel}?`;
        document.getElementById('sub-modal-desc').innerText = `Remove this channel from your subscriptions.`;
        document.getElementById('confirm-sub-btn').innerText = "Unsubscribe";
        document.getElementById('confirm-sub-btn').style.background = "#555";
    } else {
        document.getElementById('sub-modal-title').innerText = `Subscribe to ${video.channel}?`;
        document.getElementById('sub-modal-desc').innerText = `Add this channel to your subscriptions.`;
        document.getElementById('confirm-sub-btn').innerText = "Subscribe";
        document.getElementById('confirm-sub-btn').style.background = "#f00";
    }

    subModal.style.display = 'flex';
}

document.getElementById('confirm-sub-btn').addEventListener('click', () => {
    if (targetSubChannel) {
        toggleSubscription({
            id: targetSubChannel.channelId,
            name: targetSubChannel.channel,
            avatar: targetSubChannel.channelLogo,
        });
    }
    subModal.style.display = 'none';
});

document.getElementById('cancel-sub-btn').addEventListener('click', () => {
    subModal.style.display = 'none';
});

async function goHome() {
    if (typeof dismissWatchToMini === 'function') dismissWatchToMini();
    else if (playerOpen()) closePlayer();
    activeSearchToken++;
    isSearchActive = false;
    lastSearchQuery = '';
    searchFilters = typeof getDefaultSearchFilters === 'function'
        ? getDefaultSearchFilters()
        : { upload_date: 'all', type: 'all', duration: 'all', prioritize: 'relevance', features: [] };
    limitPopupShown = false;
    document.querySelector('.search-form').classList.remove('highlight-active');
    document.querySelector('.mobile-search-trigger').classList.remove('highlight-active');
    document.querySelector('.brack').classList.remove('active');

    topNav.classList.remove('nav-hidden');
    bottomNav.classList.remove('nav-hidden');

    document.getElementById('video-grid').scrollTop = 0;
    await loadMixedFeed();
}

document.getElementById('sidebar-home-btn').addEventListener('click', goHome);
document.getElementById('mobile-home-btn').addEventListener('click', goHome);

async function loadMixedFeed({ forceRefresh = false } = {}) {
    if (typeof clearChannelHomeCache === 'function') clearChannelHomeCache();
    if (typeof cleanupHomeShelves === 'function') cleanupHomeShelves();
    channelMode = null;
    feedExhausted = false;
    document.getElementById('video-grid').innerHTML = '';
    displayVideo.clear();
    if (typeof renderHomeShelvesTop === 'function') {
        renderHomeShelvesTop({ forceRefresh });
    }
    showSkeletons(12);

    try {
        const videos = await window.api.feed();
        removeSkeletons();
        videos.filter(v => !isBlocked(v)).forEach(video => {
            displayVideo.add(video.id);
            CreateCard(video);
        });
    } catch (err) {
        console.error('Feed error:', err);
        removeSkeletons();
        showLimitPopup('Could not load videos', 'Check your internet connection and try again.');
    }
}

loadMixedFeed();

async function performSearch(query, { saveHistory = true } = {}) {
    const clean = String(query || '').trim();
    if (!clean) return;
    if (typeof dismissWatchToMini === 'function') dismissWatchToMini();
    else if (playerOpen()) closePlayer();

    const token = ++activeSearchToken;
    if (typeof clearChannelHomeCache === 'function') clearChannelHomeCache();
    if (typeof cleanupHomeShelves === 'function') cleanupHomeShelves();
    lastSearchQuery = clean;
    isSearchActive = true;
    channelMode = null;
    channelPageEl = null;
    limitPopupShown = false;
    feedExhausted = false;

    document.querySelector('.search-form').classList.add('highlight-active');
    document.querySelector('.mobile-search-trigger').classList.add('highlight-active');

    const videoBox = document.getElementById('video-grid');
    videoBox.scrollTop = 0;
    videoBox.innerHTML = '';
    displayVideo.clear();
    hideSuggestions();
    if (saveHistory && typeof saveRecentSearch === 'function') saveRecentSearch(clean);
    renderSearchFilters();
    showSkeletons(12);

    try {
        const videos = await window.api.search(clean, searchFilters);
        if (token !== activeSearchToken || !isSearchActive) return;
        removeSkeletons();
        if (videos.length === 0) addChannelNote('No results for these filters.');
        appendItems(videos);
    } catch (err) {
        console.error('Search error:', err);
        if (token !== activeSearchToken || !isSearchActive) return;
        removeSkeletons();
        showLimitPopup('Search failed', 'Could not load results. Please try again.');
    }
}

searchForm.addEventListener('submit', function (e) {
    e.preventDefault();
    const query = searchInput.value.trim();
    if (!query) return;
    performSearch(query, { saveHistory: true });
});

function renderSearchFilters() {
    if (typeof renderEnhancedSearchFilters === 'function') {
        renderEnhancedSearchFilters(gridCards, searchFilters, (next) => {
            searchFilters = next;
            const q = searchInput.value.trim() || lastSearchQuery;
            if (!q) return;
            if (!searchInput.value.trim()) searchInput.value = q;
            performSearch(q, { saveHistory: false });
        });
        return;
    }
}

const suggestBox = document.createElement('ul');
suggestBox.id = 'suggest-box';
suggestBox.hidden = true;
document.body.appendChild(suggestBox);
let suggestTimer = null;
let suggestToken = 0;
let suggestIndex = -1;

function hideSuggestions() {
    suggestBox.hidden = true;
    suggestBox.innerHTML = '';
    suggestIndex = -1;
}

function chooseSuggestion(text) {
    searchInput.value = text;
    hideSuggestions();
    searchForm.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
}

function placeSuggestions() {
    const r = searchForm.getBoundingClientRect();
    suggestBox.style.left = r.left + 'px';
    suggestBox.style.top = (r.bottom + 4) + 'px';
    suggestBox.style.width = r.width + 'px';
}
window.addEventListener('resize', hideSuggestions);

function showSuggestions(list, query = searchInput.value.trim()) {
    let count = 0;
    if (typeof renderSearchDropdown === 'function') {
        count = renderSearchDropdown(suggestBox, {
            query,
            suggestions: list,
            onChoose: chooseSuggestion,
            onRefreshDropdown: () => {
                const cur = searchInput.value.trim();
                showSuggestions(cur ? list : [], cur);
            },
        });
    } else {
        suggestBox.innerHTML = '';
        list.forEach(text => {
            const li = document.createElement('li');
            li.dataset.query = text;
            li.textContent = text;
            li.addEventListener('mousedown', (e) => { e.preventDefault(); chooseSuggestion(text); });
            suggestBox.appendChild(li);
        });
        count = list.length;
    }
    suggestIndex = -1;
    placeSuggestions();
    suggestBox.hidden = count === 0;
}

searchInput.addEventListener('focus', () => {
    if (typeof dismissWatchToMini === 'function' && playerOpen() && !(typeof isMinimizedPlayer === 'function' && isMinimizedPlayer())) {
        dismissWatchToMini();
    }
    const q = searchInput.value.trim();
    if (!q) {
        showSuggestions([], '');
    } else {
        searchInput.dispatchEvent(new Event('input'));
    }
});

searchInput.addEventListener('input', () => {
    clearTimeout(suggestTimer);
    const q = searchInput.value.trim();
    if (!q) {
        suggestToken++;
        showSuggestions([], '');
        return;
    }
    showSuggestions([], q);
    suggestTimer = setTimeout(async () => {
        const token = ++suggestToken;
        try {
            const list = await window.api.suggest(q);
            if (token !== suggestToken || searchInput.value.trim() !== q) return;
            showSuggestions(list, q);
        } catch (e) { showSuggestions([], q); }
    }, 200);
});

searchInput.addEventListener('keydown', (e) => {
    const items = [...suggestBox.querySelectorAll('li[data-query]')];
    if (e.key === 'Escape') { hideSuggestions(); return; }
    if (suggestBox.hidden || items.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        suggestIndex = (suggestIndex + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach((li, i) => li.classList.toggle('active', i === suggestIndex));
        searchInput.value = items[suggestIndex].dataset.query || '';
    }
});
searchInput.addEventListener('blur', hideSuggestions);

let pipVideo = null;
let pipTimer = null;
let pipCleanup = null;

function drawCaption(ctx, text, cw, ch) {
    const size = Math.round(ch * 0.055);
    ctx.font = `600 ${size}px Roboto, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = Math.max(3, size / 6);
    ctx.lineJoin = 'round';
    const maxW = cw * 0.9;
    const lines = [];
    for (const para of text.split('\n')) {
        let line = '';
        for (const word of para.split(/\s+/)) {
            const test = line ? line + ' ' + word : word;
            if (line && ctx.measureText(test).width > maxW) { lines.push(line); line = word; }
            else line = test;
        }
        if (line) lines.push(line);
    }
    let y = ch - size * 0.8;
    for (let i = lines.length - 1; i >= 0; i--) {
        ctx.strokeStyle = '#000';
        ctx.strokeText(lines[i], cw / 2, y);
        ctx.fillStyle = '#fff';
        ctx.fillText(lines[i], cw / 2, y);
        y -= size * 1.25;
    }
}

function drawPiPFrame(main, ctx, cw, ch) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, cw, ch);
    if (main.videoWidth) {
        const s = Math.min(cw / main.videoWidth, ch / main.videoHeight);
        const w = main.videoWidth * s;
        const h = main.videoHeight * s;
        ctx.drawImage(main, (cw - w) / 2, (ch - h) / 2, w, h);
    }
    const track = [...main.textTracks].find(t => t.mode === 'showing');   // only when captions are ON
    const cues = track?.activeCues ? [...track.activeCues] : [];
    const text = cues.map(c => (c.text || '').replace(/<[^>]+>/g, '')).join('\n').trim();
    if (text) drawCaption(ctx, text, cw, ch);
}

async function startCanvasPiP(main) {
    const cw = 1280, ch = 720;
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    drawPiPFrame(main, ctx, cw, ch);

    const pv = document.createElement('video');
    pv.muted = true;
    pv.playsInline = true;
    pv.srcObject = canvas.captureStream(30);
    pv.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none;';
    document.body.appendChild(pv);
    await pv.play();

    pipTimer = setInterval(() => drawPiPFrame(main, ctx, cw, ch), 33);

    const onMainPlay = () => {
        pv.play().catch(() => {});
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    };
    const onMainPause = () => {
        pv.pause();
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    };
    
    const onPvPlay = () => { if (main.paused) main.play().catch(() => {}); };
    const onPvPause = () => { if (!main.paused) main.pause(); };
    main.addEventListener('play', onMainPlay);
    main.addEventListener('pause', onMainPause);
    pv.addEventListener('play', onPvPlay);
    pv.addEventListener('pause', onPvPause);

    const updatePosition = () => {
        if (!('mediaSession' in navigator)) return;
        if (!Number.isFinite(main.duration) || main.duration <= 0) return;
        try {
            navigator.mediaSession.setPositionState({
                duration: main.duration,
                playbackRate: main.playbackRate || 1,
                position: Math.min(main.currentTime, main.duration),
            });
        } catch (e) { console.warn('PositionState failed:', e); }
    };
    main.addEventListener('timeupdate', updatePosition);
    main.addEventListener('ratechange', updatePosition);
    updatePosition();

    if ('mediaSession' in navigator) {
        navigator.mediaSession.setActionHandler('play', () => main.play());
        navigator.mediaSession.setActionHandler('pause', () => main.pause());
        navigator.mediaSession.setActionHandler('seekbackward', () => skipBy(-10));
        navigator.mediaSession.setActionHandler('seekforward', () => skipBy(10));
                navigator.mediaSession.setActionHandler('seekto', (d) => {
            if (Number.isFinite(d.seekTime)) main.currentTime = d.seekTime;
        });
    }
    let note = null;
    pipCleanup = () => {
        main.style.visibility = '';
        note?.remove();
        clearInterval(pipTimer);
        pipTimer = null;
        main.removeEventListener('play', onMainPlay);
        main.removeEventListener('pause', onMainPause);
        pv.removeEventListener('play', onPvPlay);
        pv.removeEventListener('pause', onPvPause);
        pv.srcObject?.getTracks().forEach(t => t.stop());
        pv.remove();
        if ('mediaSession' in navigator) {
            ['play', 'pause', 'seekbackward', 'seekforward', 'seekto'].forEach(a => navigator.mediaSession.setActionHandler(a, null));
            try { navigator.mediaSession.setPositionState(); } catch (e) { }
        }
        pipVideo = null;
        pipCleanup = null;
        if (typeof syncMinimizeButtonVisibility === 'function') syncMinimizeButtonVisibility();
    };
    pv.addEventListener('leavepictureinpicture', () => pipCleanup?.(), { once: true });
    pipVideo = pv;
    if (typeof exitFloatingPlayer === 'function') exitFloatingPlayer(false);
    if (typeof syncMinimizeButtonVisibility === 'function') syncMinimizeButtonVisibility();

    try {
        await pv.requestPictureInPicture();
        if (typeof syncMinimizeButtonVisibility === 'function') syncMinimizeButtonVisibility();
        if (main.paused) pv.pause();  
        main.style.visibility = 'hidden';
        note = showPiPNote(); 
    } catch (err) {
        pipCleanup?.();
        throw err;
    }
}

function closePiP() {
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    pipCleanup?.();
}

async function togglePiP() {
    const v = getVideo();
    if (!v) return;
    try {
        if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return; }
        await startCanvasPiP(v);
    } catch (e) { console.warn('PiP failed:', e); }
}

function stepSpeed(dir) {
    const v = document.getElementById('main-video');
    if (!v) return;
    let i = SPEEDS.indexOf(preferredSpeed);
    if (i === -1) i = SPEEDS.indexOf(1);
    v.playbackRate = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, i + dir))];
}

function skipBy(seconds) {
    const v = document.getElementById('main-video');
    if (!v) return;
    const end = Number.isFinite(v.duration) ? v.duration : Infinity;
    v.currentTime = Math.max(0, Math.min(end, v.currentTime + seconds));
}

const getVideo = () => document.getElementById('main-video');

const SKIP_CHAIN_MS = 700;
const skipChain = { side: 0, total: 0, timer: null };

function resetSkipChain() {
    clearTimeout(skipChain.timer);
    skipChain.side = 0;
    skipChain.total = 0;
}

function skipTap(side) {
    if (skipChain.side !== side) skipChain.total = 0;
    skipChain.side = side;
    skipChain.total += 10;
    skipBy(side * 10);
    flashSkip(side, skipChain.total);
    clearTimeout(skipChain.timer);
    skipChain.timer = setTimeout(resetSkipChain, SKIP_CHAIN_MS);
}

function flashSkip(side, total = 10) {
    const box = document.getElementById('iframe-container');
    let el = box.querySelector('.skip-flash');
    if (!el) {
        el = document.createElement('div');
        box.appendChild(el);
    }
    el.className = `skip-flash ${side < 0 ? 'left' : 'right'}`;
    el.textContent = side < 0 ? `⟲ ${total} sec` : `${total} sec ⟳`;
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
}

const SKIP_ZONE = { base: 0.25, bulge: 0.3 };

function skipZone(e, video) {
    const r = video.getBoundingClientRect();
    if (e.clientY > r.bottom - 56) return null;
    const u = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    const w = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const edge = SKIP_ZONE.base + SKIP_ZONE.bulge * (1 - w * w);
    if (Math.abs(u) <= edge) return 0;
    return u < 0 ? -1 : 1;
}

function toggleFullscreen() {
    const box = document.getElementById('iframe-container');
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else box.requestFullscreen().catch((err) => console.warn('Fullscreen failed:', err));
}

const playerOpen = () => document.getElementById('video-player-modal').style.display === 'flex';

document.addEventListener('change', (e) => {
    if (playerOpen() && e.target.tagName === 'SELECT') e.target.blur();
});

document.addEventListener('click', (e) => {
    const b = e.target.closest?.('button');
    if (playerOpen() && b && !(typeof isMinimizedPlayer === 'function' && isMinimizedPlayer())) b.blur();
});

document.addEventListener('keydown', (e) => {
    if (!playerOpen() || e.ctrlKey || e.altKey || e.metaKey) return;
    if (typeof isShortsMode === 'function' && isShortsMode()) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    const minimizedNow = typeof isMinimizedPlayer === 'function' && isMinimizedPlayer();
    if (minimizedNow) {
        const miniBox = document.getElementById('iframe-container');
        if (!miniBox || !miniBox.contains(document.activeElement)) return;
        if (e.key === 'f' || e.key === 'F') return;
    }
    const v = document.getElementById('main-video');
    if (!v) return;

    const seek = skipBy;
    let handled = true;
    switch (e.key) {
        case ' ': case 'k': typeof togglePlayPause === 'function' ? togglePlayPause(v) : (v.paused ? v.play() : v.pause()); break;
        case 'ArrowLeft': seek(-5); break;
        case 'ArrowRight': seek(5); break;
        case 'j': seek(-10); break;
        case 'l': seek(10); break;
        case 'ArrowUp': v.volume = Math.min(1, v.volume + 0.05); break;
        case 'ArrowDown': v.volume = Math.max(0, v.volume - 0.05); break;
        case 'm': v.muted = !v.muted; break;
        case 'f': toggleFullscreen(); break;
        case 'p': togglePiP(); break;
        case '>': stepSpeed(1); break;
        case '<': stepSpeed(-1); break;
        case 'c': toggleCaptions(); break;
        default:
            if (/^[0-9]$/.test(e.key) && Number.isFinite(v.duration)) v.currentTime = v.duration * Number(e.key) / 10;
            else handled = false;
    }
    if (handled) e.preventDefault();
    if (handled && !minimizedNow) showPlayerUI();
});

let currentPopupKey = null;

function showLimitPopup(title, message, prefKey = null) {
    if (prefKey) {
        try {
            if (localStorage.getItem('mytube_hide_' + prefKey) === 'true') return;
        } catch (e) { }
    }
    currentPopupKey = prefKey;

    let popupOverlay = document.getElementById('limit-popup');
    if (popupOverlay) {
        document.getElementById('popup-title').innerText = title;
        document.getElementById('popup-desc').innerText = message;
        const pref = document.getElementById('popup-pref');
        pref.value = 'always';
        pref.style.display = prefKey ? 'block' : 'none';
        popupOverlay.style.display = 'flex';
        return;
    }

    popupOverlay = document.createElement('div');
    popupOverlay.id = 'limit-popup';
    popupOverlay.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.8); z-index: 9999; display: flex; align-items: center; justify-content: center;';

    popupOverlay.innerHTML = `
        <div style="background: #212121; padding: 30px; border-radius: 12px; text-align: center; max-width: 350px; border: 1px solid #333; color: white;">
            <h2 id="popup-title" style="margin-top: 0; font-size: 20px;">${title}</h2>
            <p id="popup-desc" style="color: #aaa; line-height: 1.5; margin-bottom: 20px; font-size: 14px;">${message}</p>
            <div class="popup-actions">
                <select id="popup-pref" class="popup-select" style="display: ${prefKey ? 'block' : 'none'};" aria-label="Popup preference">
                    <option value="always">Always show this popup</option>
                    <option value="never">Don't show this again</option>
                </select>
                <button id="close-limit-btn" style="background: #3ea6ff; color: #0f0f0f; border: none; padding: 10px 24px; font-size: 16px; font-weight: bold; border-radius: 18px; cursor: pointer;">Okay</button>
            </div>
        </div> 
    `;

    document.body.appendChild(popupOverlay);
    document.getElementById('close-limit-btn').addEventListener('click', () => {
        if (currentPopupKey && document.getElementById('popup-pref').value === 'never') {
            try { localStorage.setItem('mytube_hide_' + currentPopupKey, 'true'); } catch (e) { }
        }
        popupOverlay.style.display = 'none';
    });
}

gridCards.addEventListener('scroll', async () => {
    if (gridCards.scrollTop === 0 && gridCards.scrollHeight > gridCards.clientHeight) return;

    const currentScrollY = gridCards.scrollTop;
    if (window.innerWidth <= 768) {
        if (currentScrollY > lastScrollY && currentScrollY > 50) {
            topNav.classList.add('nav-hidden');
            bottomNav.classList.add('nav-hidden');
        } else {
            topNav.classList.remove('nav-hidden');
            bottomNav.classList.remove('nav-hidden');
        }
    }
    lastScrollY = currentScrollY;

    const isAtBottom = gridCards.scrollTop + gridCards.clientHeight >= gridCards.scrollHeight - 200;

    if (isAtBottom && !isFetchingMore && !feedExhausted) {

        if (displayVideo.size >= 120 && !channelMode) {
            if (!limitPopupShown) {
                console.log(`[${isSearchActive ? 'SEARCH' : 'FEED'}] reached the end: ${displayVideo.size} cards printed in total`);
                if (isSearchActive) {
                    showLimitPopup("End of Search Results", "That's all the results we got for you if you still didn't find the video. Try a different search term!", 'search-end');
                } else {
                    showLimitPopup("You've seen them all!", "We've loaded 120 popular videos for you. If you are looking for something specific, please use the search bar at the top!", 'feed-end');
                }
                limitPopupShown = true;
            }
            return;
        }

        if (channelMode === 'home') return;

        if (channelMode === 'shorts' && typeof loadMoreChannelShorts === 'function') {
            isFetchingMore = true;
            try { await loadMoreChannelShorts(channelToken); }
            finally { isFetchingMore = false; }
            return;
        }

        isFetchingMore = true;
        showSkeletons(6);



        try {
            let newVideos;
            if (channelMode) {
                const more = await window.api.channelMore();
                newVideos = more.items;
                if (!more.hasMore) feedExhausted = true;
            } else {
                newVideos = isSearchActive
                    ? await window.api.searchMore(6)
                    : await window.api.feedMore(9);
            }
            removeSkeletons();
            const fresh = newVideos.filter(video => !displayVideo.has(video.id));
            const uniqueVideos = fresh.filter(video => !isBlocked(video));
            fresh.forEach(v => { if (isBlocked(v)) displayVideo.add(v.id); });

            if (fresh.length === 0) {
                feedExhausted = true;
                console.log(`[${isSearchActive ? 'SEARCH' : 'FEED'}] ran out of results: ${displayVideo.size} cards printed in total`);
                if (!limitPopupShown) {
                    if (isSearchActive && !channelMode) {
                        showLimitPopup("End of Search Results", "That's all the results for this search. Try a different search term!", 'search-end');
                        limitPopupShown = true;
                    }
                }
            } else {
                appendItems(uniqueVideos);
            }

        } catch (err) {
            console.error('Load more error:', err);
            removeSkeletons();
        } finally {
            isFetchingMore = false;
            setTimeout(() => gridCards.dispatchEvent(new Event('scroll')), 0);
        }
    }
});

menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (document.body.classList.contains('watching') && window.innerWidth > 768) {
        document.body.classList.toggle('rail-open');
        return;
    }
    sidebar.classList.toggle('active');
});

document.getElementById('rail-scrim').addEventListener('click', () => {
    document.body.classList.remove('rail-open');
});

document.addEventListener('click', (e) => {
    if (window.innerWidth <= 768) {
        if (sidebar.classList.contains('active') && !sidebar.contains(e.target) && !menuBtn.contains(e.target)) {
            sidebar.classList.remove('active');
        }
    }
});

function renderHistory() {
    searchHistoryList.innerHTML = '';
    searchHistory.forEach(term => {
        const div = document.createElement('div');
        div.className = 'history-item';
        const icon = document.createElement('i');
        icon.className = 'uil uil-history';
        const label = document.createElement('span');
        label.textContent = term;
        div.append(icon, label);
        div.addEventListener('click', () => executeMobileSearch(term));
        searchHistoryList.appendChild(div);
    });
}

mobileSearchTrigger.addEventListener('click', () => {
    if (typeof dismissWatchToMini === 'function' && playerOpen() && !(typeof isMinimizedPlayer === 'function' && isMinimizedPlayer())) {
        dismissWatchToMini();
    }
    searchOverlay.classList.add('active');
    renderHistory();
    setTimeout(() => mobileSearchInput.focus(), 300);
});

closeSearchBtn.addEventListener('click', () => {
    searchOverlay.classList.remove('active');
});

mobileSearchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const term = mobileSearchInput.value.trim();
    if (term) executeMobileSearch(term);
});

function executeMobileSearch(term) {
    if (typeof getSetting !== 'function' || getSetting('saveSearchHistory') !== false) {
        searchHistory = searchHistory.filter(t => t !== term);
        searchHistory.unshift(term);
        if (searchHistory.length > 10) searchHistory.pop();

        try {
            localStorage.setItem('mytube_recent_searches', JSON.stringify(searchHistory));
        } catch (e) { console.warn('searchHistory save error:', e); }
    }

    document.getElementById('search').value = term;
    searchOverlay.classList.remove('active');

    searchForm.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
}
