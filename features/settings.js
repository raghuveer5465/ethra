const SETTINGS_STORAGE_KEY = 'mytube_settings';

const SETTINGS_DEFAULTS = {
  defaultQuality: 'auto',
  autoplayNext: true,
  defaultSpeed: 1,
  resumePlayback: true,
  miniPlayerEnabled: true,
  theme: 'dark',
  accentColor: 'blue',
  homeCardSize: 'large',
  notifIntervalMinutes: 15,
  saveSearchHistory: true,
  sponsorBlockEnabled: true,
  sb_sponsor: 'skip',
  sb_selfpromo: 'skip',
  sb_interaction: 'skip',
  sb_intro: 'show',
  sb_outro: 'show',
  sb_music_offtopic: 'off',
  shortsEndMode: 'loop',
};

const ACCENT_PALETTES = {
  red: { color: '#ff0000', hover: '#ff3333', soft: 'rgba(255, 0, 0, 0.18)', text: '#ffffff' },
  blue: { color: '#3ea6ff', hover: '#65b8ff', soft: 'rgba(62, 166, 255, 0.16)', text: '#0f0f0f' },
  green: { color: '#2ba640', hover: '#3ec756', soft: 'rgba(43, 166, 64, 0.18)', text: '#ffffff' },
  purple: { color: '#a855f7', hover: '#c084fc', soft: 'rgba(168, 85, 247, 0.18)', text: '#ffffff' },
  orange: { color: '#ff8c1a', hover: '#ffa347', soft: 'rgba(255, 140, 26, 0.18)', text: '#0f0f0f' },
};

const QUALITY_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: '1080', label: '1080p' },
  { value: '720', label: '720p' },
  { value: '480', label: '480p' },
  { value: '360', label: '360p' },
];

const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const NOTIF_INTERVAL_OPTIONS = [5, 15, 30, 60];

function readSettingsObject() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY));
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      return { ...SETTINGS_DEFAULTS, ...raw };
    }
  } catch (e) {
    console.warn('readSettingsObject failed:', e);
  }
  return { ...SETTINGS_DEFAULTS };
}

function writeSettingsObject(obj) {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(obj));
    return true;
  } catch (e) {
    console.warn('writeSettingsObject failed:', e);
    return false;
  }
}

function getSetting(key) {
  if (key === 'desktopNotifications') {
    if (typeof getNotifSettings === 'function') return getNotifSettings().desktop;
    try {
      const raw = JSON.parse(localStorage.getItem('mytube_notif_settings'));
      return raw && typeof raw === 'object' ? raw.desktop !== false : true;
    } catch (e) {
      console.warn('getSetting(desktopNotifications) failed:', e);
      return true;
    }
  }
  const all = readSettingsObject();
  return Object.prototype.hasOwnProperty.call(all, key) ? all[key] : SETTINGS_DEFAULTS[key];
}

function setSetting(key, value) {
  if (key === 'desktopNotifications') {
    const enabled = Boolean(value);
    if (typeof saveNotifSettings === 'function') {
      saveNotifSettings({ desktop: enabled });
    } else {
      try {
        localStorage.setItem('mytube_notif_settings', JSON.stringify({ desktop: enabled }));
      } catch (e) {
        console.warn('setSetting(desktopNotifications) failed:', e);
      }
    }
    const bellToggle = document.getElementById('notif-desktop-toggle');
    if (bellToggle) bellToggle.checked = enabled;
    window.dispatchEvent(new CustomEvent('mytube-settings-changed', { detail: { key, value: enabled } }));
    return enabled;
  }

  const next = readSettingsObject();
  next[key] = value;
  writeSettingsObject(next);

  if (key === 'theme' || key === 'accentColor' || key === 'homeCardSize') applyAppearanceSettings();
  if (key === 'homeCardSize') requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  if (key === 'defaultSpeed') {
    const spd = Number(value) || 1;
    if (typeof preferredSpeed !== 'undefined') preferredSpeed = spd;
    try { localStorage.setItem('mytube_speed', String(spd)); } catch (e) { console.warn('speed sync error:', e); }
    const v = document.getElementById('main-video');
    if (v) v.playbackRate = spd;
  }
  if (key === 'defaultQuality' && typeof isManualOverride !== 'undefined') {
    isManualOverride = false;
  }

  window.dispatchEvent(new CustomEvent('mytube-settings-changed', { detail: { key, value } }));
  return value;
}

function applyAppearanceSettings() {
  const root = document.documentElement;
  const theme = getSetting('theme') === 'black' ? 'black' : 'dark';
  root.setAttribute('data-theme', theme);

  const accentKey = ACCENT_PALETTES[getSetting('accentColor')] ? getSetting('accentColor') : 'blue';
  const pal = ACCENT_PALETTES[accentKey];
  root.style.setProperty('--accent-color', pal.color);
  root.style.setProperty('--accent-hover', pal.hover);
  root.style.setProperty('--accent-soft', pal.soft);
  root.style.setProperty('--accent-text', pal.text);

  const rawSize = getSetting('homeCardSize');
  const cardSize = (rawSize === 'small' || rawSize === 'medium') ? rawSize : 'large';
  root.setAttribute('data-home-card-size', cardSize);
}

function resetAllSettings() {
  writeSettingsObject({ ...SETTINGS_DEFAULTS });
  setSetting('desktopNotifications', true);
  setSetting('defaultSpeed', SETTINGS_DEFAULTS.defaultSpeed);
  applyAppearanceSettings();
  Object.keys(SETTINGS_DEFAULTS).forEach((key) => {
    window.dispatchEvent(new CustomEvent('mytube-settings-changed', { detail: { key, value: SETTINGS_DEFAULTS[key] } }));
  });
}

function clearSearchHistoryFromSettings() {
  if (typeof searchHistory !== 'undefined' && Array.isArray(searchHistory)) {
    searchHistory.length = 0;
  }
  if (typeof renderHistory === 'function') {
    try { renderHistory(); } catch (e) { console.warn('renderHistory error:', e); }
  }
  try {
    localStorage.removeItem('mytube_recent_searches');
    const raw = JSON.parse(localStorage.getItem('mytube_history'));
    if (Array.isArray(raw)) {
      const watchOnly = raw.filter((item) => item && typeof item === 'object' && item.id);
      localStorage.setItem('mytube_history', JSON.stringify(watchOnly));
    }
  } catch (e) {
    console.warn('clearSearchHistoryFromSettings failed:', e);
  }
}

function createToggleRow(label, desc, checked, id, onChange) {
  const row = document.createElement('div');
  row.className = 'settings-row';
  row.innerHTML = `
    <div class="settings-row-info">
      <label class="settings-row-label" for="${id}">${label}</label>
      ${desc ? `<div class="settings-row-desc">${desc}</div>` : ''}
    </div>
    <div class="settings-row-ctrl">
      <label class="settings-switch">
        <input type="checkbox" id="${id}">
        <span class="settings-slider"></span>
      </label>
    </div>`;
  const cb = row.querySelector('input');
  cb.checked = Boolean(checked);
  cb.addEventListener('change', () => onChange(cb.checked));
  return row;
}

function createSelectRow(label, desc, options, value, id, onChange) {
  const row = document.createElement('div');
  row.className = 'settings-row';
  row.innerHTML = `
    <div class="settings-row-info">
      <label class="settings-row-label" for="${id}">${label}</label>
      ${desc ? `<div class="settings-row-desc">${desc}</div>` : ''}
    </div>
    <div class="settings-row-ctrl">
      <select class="settings-select" id="${id}"></select>
    </div>`;
  const sel = row.querySelector('select');
  options.forEach((opt) => {
    const o = document.createElement('option');
    o.value = String(opt.value);
    o.textContent = opt.label;
    sel.appendChild(o);
  });
  sel.value = String(value);
  sel.addEventListener('change', () => onChange(sel.value));
  return row;
}

function createConfirmActionRow(label, desc, buttonText, confirmText, idPrefix, onConfirm) {
  const row = document.createElement('div');
  row.className = 'settings-row';
  row.innerHTML = `
    <div class="settings-row-info">
      <div class="settings-row-label">${label}</div>
      ${desc ? `<div class="settings-row-desc">${desc}</div>` : ''}
    </div>
    <div class="settings-row-ctrl">
      <button type="button" class="settings-btn danger" id="${idPrefix}-btn">${buttonText}</button>
      <div class="history-confirm" id="${idPrefix}-confirm" hidden>
        <span>${confirmText}</span>
        <button type="button" class="history-confirm-yes" id="${idPrefix}-yes">Confirm</button>
        <button type="button" class="history-confirm-no" id="${idPrefix}-no">Cancel</button>
      </div>
      <span class="settings-status" id="${idPrefix}-status" hidden>Done</span>
    </div>`;
  const btn = row.querySelector(`#${idPrefix}-btn`);
  const confirmEl = row.querySelector(`#${idPrefix}-confirm`);
  const statusEl = row.querySelector(`#${idPrefix}-status`);
  btn.addEventListener('click', () => {
    btn.hidden = true;
    statusEl.hidden = true;
    confirmEl.hidden = false;
  });
  row.querySelector(`#${idPrefix}-no`).addEventListener('click', () => {
    confirmEl.hidden = true;
    btn.hidden = false;
  });
  row.querySelector(`#${idPrefix}-yes`).addEventListener('click', () => {
    onConfirm();
    confirmEl.hidden = true;
    btn.hidden = false;
    statusEl.hidden = false;
    setTimeout(() => { if (statusEl.isConnected) statusEl.hidden = true; }, 2200);
  });
  return row;
}

function openSettings() {
  if (typeof dismissWatchToMini === 'function') dismissWatchToMini();
  else if (playerOpen()) closePlayer();
  isSearchActive = true;
  limitPopupShown = false;
  feedExhausted = true;
  channelMode = null;
  channelPageEl = null;

  document.querySelector('.search-form')?.classList.remove('highlight-active');
  document.querySelector('.mobile-search-trigger')?.classList.remove('highlight-active');
  document.querySelector('.brack')?.classList.remove('active');
  topNav?.classList.remove('nav-hidden');
  bottomNav?.classList.remove('nav-hidden');

  gridCards.scrollTop = 0;
  gridCards.innerHTML = '';
  displayVideo.clear();

  const page = document.createElement('section');
  page.className = 'settings-page';
  page.id = 'settings-page';

  page.innerHTML = `
    <div class="settings-header">
      <h1 class="settings-title">Settings</h1>
      <div class="settings-row-ctrl">
        <button type="button" class="settings-btn danger" id="settings-reset-btn">Reset to defaults</button>
        <div class="history-confirm" id="settings-reset-confirm" hidden>
          <span>Reset all settings?</span>
          <button type="button" class="history-confirm-yes" id="settings-reset-yes">Confirm</button>
          <button type="button" class="history-confirm-no" id="settings-reset-no">Cancel</button>
        </div>
      </div>
    </div>
    <div class="settings-sections" id="settings-sections"></div>`;

  const wrap = page.querySelector('#settings-sections');

  const secPlayback = document.createElement('div');
  secPlayback.className = 'settings-section';
  secPlayback.innerHTML = '<h2 class="settings-section-title">Playback</h2>';
  secPlayback.append(
    createSelectRow(
      'Default video quality',
      'Applied when opening a video (falls back to the nearest available quality)',
      QUALITY_OPTIONS,
      getSetting('defaultQuality'),
      'set-default-quality',
      (val) => setSetting('defaultQuality', val === 'auto' ? 'auto' : Number(val)),
    ),
    createToggleRow(
      'Autoplay next video',
      'Automatically start the Up next countdown when a video ends',
      getSetting('autoplayNext'),
      'set-autoplay-next',
      (checked) => setSetting('autoplayNext', checked),
    ),
    createSelectRow(
      'Default playback speed',
      'Starting playback speed for videos',
      SPEED_OPTIONS.map((s) => ({ value: s, label: s === 1 ? 'Normal (1x)' : `${s}x` })),
      getSetting('defaultSpeed'),
      'set-default-speed',
      (val) => setSetting('defaultSpeed', Number(val)),
    ),
    createToggleRow(
      'Resume where I left off',
      'Continue partially watched videos from their saved timestamp',
      getSetting('resumePlayback'),
      'set-resume-playback',
      (checked) => setSetting('resumePlayback', checked),
    ),
    createToggleRow(
      'Mini player',
      'Keep playing in a floating corner window when leaving or scrolling the watch page',
      getSetting('miniPlayerEnabled') !== false,
      'set-mini-player',
      (checked) => setSetting('miniPlayerEnabled', checked),
    ),
  );

  const secAppearance = document.createElement('div');
  secAppearance.className = 'settings-section';
  secAppearance.innerHTML = '<h2 class="settings-section-title">Appearance</h2>';

  const themeRow = document.createElement('div');
  themeRow.className = 'settings-row';
  themeRow.innerHTML = `
    <div class="settings-row-info">
      <div class="settings-row-label">Theme</div>
      <div class="settings-row-desc">Switch between standard dark gray and pure OLED black</div>
    </div>
    <div class="settings-row-ctrl settings-theme-pills" id="set-theme-pills"></div>`;
  const themePills = themeRow.querySelector('#set-theme-pills');
  const curTheme = getSetting('theme') === 'black' ? 'black' : 'dark';
  [
    { id: 'dark', label: 'Dark' },
    { id: 'black', label: 'Black' },
  ].forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'settings-swatch' + (curTheme === t.id ? ' active' : '');
    b.dataset.themeChoice = t.id;
    b.textContent = t.label;
    b.addEventListener('click', () => {
      setSetting('theme', t.id);
      themePills.querySelectorAll('.settings-swatch').forEach((el) => el.classList.toggle('active', el.dataset.themeChoice === t.id));
    });
    themePills.appendChild(b);
  });

  const accentRow = document.createElement('div');
  accentRow.className = 'settings-row';
  accentRow.innerHTML = `
    <div class="settings-row-info">
      <div class="settings-row-label">Accent color</div>
      <div class="settings-row-desc">Used for progress bars, active highlights, and focus rings</div>
    </div>
    <div class="settings-row-ctrl settings-swatches" id="set-accent-swatches"></div>`;

  const cardSizeRow = document.createElement('div');
  cardSizeRow.className = 'settings-row';
  cardSizeRow.innerHTML = `
    <div class="settings-row-info">
      <div class="settings-row-label">Card size</div>
      <div class="settings-row-desc">Size of video cards on the Home page</div>
    </div>
    <div class="settings-row-ctrl settings-theme-pills" id="set-card-size-pills"></div>`;
  const sizePills = cardSizeRow.querySelector('#set-card-size-pills');
  const rawCardSize = getSetting('homeCardSize');
  const curCardSize = (rawCardSize === 'small' || rawCardSize === 'medium') ? rawCardSize : 'large';
  [
    { id: 'small', label: 'Small' },
    { id: 'medium', label: 'Medium' },
    { id: 'large', label: 'Large' },
  ].forEach((sz) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'settings-swatch' + (curCardSize === sz.id ? ' active' : '');
    b.dataset.sizeChoice = sz.id;
    b.textContent = sz.label;
    b.addEventListener('click', () => {
      setSetting('homeCardSize', sz.id);
      sizePills.querySelectorAll('.settings-swatch').forEach((el) => el.classList.toggle('active', el.dataset.sizeChoice === sz.id));
    });
    sizePills.appendChild(b);
  });
  const swatchWrap = accentRow.querySelector('#set-accent-swatches');
  const curAccent = ACCENT_PALETTES[getSetting('accentColor')] ? getSetting('accentColor') : 'blue';
  Object.entries(ACCENT_PALETTES).forEach(([key, pal]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'settings-swatch' + (curAccent === key ? ' active' : '');
    b.dataset.accentChoice = key;
    b.innerHTML = `<span class="settings-swatch-dot" style="background:${pal.color}"></span><span>${key[0].toUpperCase() + key.slice(1)}</span>`;
    b.addEventListener('click', () => {
      setSetting('accentColor', key);
      swatchWrap.querySelectorAll('.settings-swatch').forEach((el) => el.classList.toggle('active', el.dataset.accentChoice === key));
    });
    swatchWrap.appendChild(b);
  });
  secAppearance.append(themeRow, accentRow, cardSizeRow);

  const secNotif = document.createElement('div');
  secNotif.className = 'settings-section';
  secNotif.innerHTML = '<h2 class="settings-section-title">Notifications</h2>';
  secNotif.append(
    createSelectRow(
      'Check interval',
      'How often to check subscribed channels for new uploads',
      NOTIF_INTERVAL_OPTIONS.map((m) => ({ value: m, label: `${m} minutes` })),
      getSetting('notifIntervalMinutes'),
      'set-notif-interval',
      (val) => setSetting('notifIntervalMinutes', Number(val)),
    ),
    createToggleRow(
      'Desktop notifications',
      'Show OS alerts when subscribed channels upload new videos',
      getSetting('desktopNotifications'),
      'set-desktop-notifs',
      (checked) => setSetting('desktopNotifications', checked),
    ),
  );

  const secSponsor = document.createElement('div');
  secSponsor.className = 'settings-section';
  secSponsor.id = 'settings-sponsorblock-section';
  secSponsor.innerHTML = '<h2 class="settings-section-title">SponsorBlock</h2>';
  const sbModes = [
    { value: 'skip', label: 'Skip automatically' },
    { value: 'show', label: 'Show only' },
    { value: 'off', label: 'Off' },
  ];
  const sbCategories = [
    ['sponsor', 'Sponsor', 'Paid promotions, shoutouts, and ad reads'],
    ['selfpromo', 'Self promotion', 'Creator merch, channels, and Patreon mentions'],
    ['interaction', 'Interaction reminder', 'Subscribe, like, and notification reminders'],
    ['intro', 'Intro / intermission', 'Opening animations or intermission breaks'],
    ['outro', 'Outro / endcards', 'End screens and closing credits'],
    ['music_offtopic', 'Non-music section', 'Non-music intros or talking in music videos'],
  ];
  secSponsor.append(
    createToggleRow(
      'Enable SponsorBlock',
      'Detect and skip community-submitted video segments',
      getSetting('sponsorBlockEnabled') !== false,
      'set-sb-enabled',
      (checked) => setSetting('sponsorBlockEnabled', checked),
    ),
    ...sbCategories.map(([key, label, desc]) => createSelectRow(
      label,
      desc,
      sbModes,
      getSetting(`sb_${key}`),
      `set-sb-${key}`,
      (val) => setSetting(`sb_${key}`, val),
    )),
  );
  const sbNote = document.createElement('p');
  sbNote.className = 'settings-section-note';
  sbNote.textContent = 'Sends only the first 4 characters of a hashed video id to sponsor.ajay.app';
  secSponsor.appendChild(sbNote);

  const secPrivacy = document.createElement('div');
  secPrivacy.className = 'settings-section';
  secPrivacy.innerHTML = '<h2 class="settings-section-title">Privacy and data</h2>';
  secPrivacy.append(
    createToggleRow(
      'Save search history',
      'Remember your searches locally on this device',
      getSetting('saveSearchHistory'),
      'set-save-search',
      (checked) => setSetting('saveSearchHistory', checked),
    ),
    createConfirmActionRow(
      'Clear watch history',
      'Remove all saved watch history and resume positions',
      'Clear watch history',
      'Clear all?',
      'set-clear-watch',
      () => {
        if (typeof clearAllHistory === 'function') clearAllHistory();
      },
    ),
    createConfirmActionRow(
      'Clear search history',
      'Remove all saved search queries',
      'Clear search history',
      'Clear all?',
      'set-clear-search',
      clearSearchHistoryFromSettings,
    ),
  );

  wrap.append(secPlayback, secAppearance, secNotif, secSponsor, secPrivacy);
  gridCards.appendChild(page);

  const resetBtn = page.querySelector('#settings-reset-btn');
  const resetConfirm = page.querySelector('#settings-reset-confirm');
  resetBtn.addEventListener('click', () => {
    resetBtn.hidden = true;
    resetConfirm.hidden = false;
  });
  page.querySelector('#settings-reset-no').addEventListener('click', () => {
    resetConfirm.hidden = true;
    resetBtn.hidden = false;
  });
  page.querySelector('#settings-reset-yes').addEventListener('click', () => {
    resetAllSettings();
    openSettings();
  });
}

applyAppearanceSettings();

window.addEventListener('mytube-settings-changed', (e) => {
  if (e.detail?.key === 'desktopNotifications') {
    const toggle = document.getElementById('set-desktop-notifs');
    if (toggle) toggle.checked = Boolean(e.detail.value);
  }
});

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('sidebar-settings-btn')?.addEventListener('click', openSettings);
});
