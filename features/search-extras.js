const RECENT_SEARCHES_KEY = 'mytube_recent_searches';
const RECENT_SEARCHES_MAX = 15;

const SEARCH_FILTER_LABELS = {
  upload_date: {
    today: 'Upload date: Today',
    week: 'Upload date: This week',
    month: 'Upload date: This month',
    year: 'Upload date: This year',
  },
  type: {
    video: 'Type: Video',
    shorts: 'Type: Shorts',
    channel: 'Type: Channel',
    playlist: 'Type: Playlist',
    movie: 'Type: Movie',
  },
  duration: {
    under_three_mins: 'Duration: Under 3 min',
    three_to_twenty_mins: 'Duration: 3–20 min',
    over_twenty_mins: 'Duration: Over 20 min',
  },
  prioritize: {
    popularity: 'Sort by: Popularity',
  },
  features: {
    hd: 'HD',
    subtitles: 'Subtitles',
    live: 'Live',
    '4k': '4K',
    creative_commons: 'Creative Commons',
  },
};

const SEARCH_FEATURE_OPTIONS = [
  { value: 'hd', label: 'HD' },
  { value: 'subtitles', label: 'Subtitles' },
  { value: 'live', label: 'Live' },
  { value: '4k', label: '4K' },
  { value: 'creative_commons', label: 'Creative Commons' },
];

let searchFiltersPanelOpen = false;

function getDefaultSearchFilters() {
  return {
    upload_date: 'all',
    type: 'all',
    duration: 'all',
    prioritize: 'relevance',
    features: [],
  };
}

function getRecentSearches() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY));
    if (!Array.isArray(raw)) return [];
    return raw.filter((s) => typeof s === 'string' && s.trim()).slice(0, RECENT_SEARCHES_MAX);
  } catch (e) {
    console.warn('getRecentSearches failed:', e);
    return [];
  }
}

function saveRecentSearchesList(list) {
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list.slice(0, RECENT_SEARCHES_MAX)));
    return true;
  } catch (e) {
    console.warn('saveRecentSearchesList failed:', e);
    return false;
  }
}

function saveRecentSearch(query) {
  if (typeof getSetting === 'function' && getSetting('saveSearchHistory') === false) return;
  const clean = String(query || '').trim();
  if (!clean) return;
  const lower = clean.toLowerCase();
  const next = [clean, ...getRecentSearches().filter((s) => s.toLowerCase() !== lower)];
  saveRecentSearchesList(next.slice(0, RECENT_SEARCHES_MAX));
}

function removeRecentSearch(query) {
  const lower = String(query || '').trim().toLowerCase();
  const next = getRecentSearches().filter((s) => s.toLowerCase() !== lower);
  saveRecentSearchesList(next);
}

function clearRecentSearches() {
  saveRecentSearchesList([]);
}

function getMatchingRecentSearches(prefix = '') {
  const recent = getRecentSearches();
  const clean = String(prefix || '').trim().toLowerCase();
  if (!clean) return recent;
  return recent.filter((s) => s.toLowerCase().includes(clean));
}

function getActiveSearchFilterCount(filters) {
  if (!filters) return 0;
  let count = 0;
  if (filters.upload_date && filters.upload_date !== 'all') count++;
  if (filters.type && filters.type !== 'all') count++;
  if (filters.duration && filters.duration !== 'all') count++;
  if (filters.prioritize && filters.prioritize !== 'relevance') count++;
  if (Array.isArray(filters.features)) count += filters.features.length;
  return count;
}

function renderSearchDropdown(suggestBox, { query = '', suggestions = [], onChoose, onRefreshDropdown }) {
  const cleanQ = String(query || '').trim();
  const recentMatches = getMatchingRecentSearches(cleanQ);
  const seenLower = new Set(recentMatches.map((s) => s.toLowerCase()));
  const apiFiltered = cleanQ
    ? (suggestions || []).filter((s) => typeof s === 'string' && s.trim() && !seenLower.has(s.trim().toLowerCase()))
    : [];

  suggestBox.innerHTML = '';

  const buildRow = (text, isRecent) => {
    const li = document.createElement('li');
    li.className = 'suggest-item' + (isRecent ? ' suggest-recent' : '');
    li.dataset.query = text;

    const icon = document.createElement('i');
    icon.className = 'suggest-icon uil ' + (isRecent ? 'uil-history' : 'uil-search');

    const label = document.createElement('span');
    label.className = 'suggest-text';
    label.textContent = text;

    li.append(icon, label);

    if (isRecent) {
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'suggest-remove';
      rmBtn.title = 'Remove from recent searches';
      rmBtn.setAttribute('aria-label', 'Remove from recent searches');
      rmBtn.textContent = '✕';
      rmBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        removeRecentSearch(text);
        if (typeof onRefreshDropdown === 'function') onRefreshDropdown();
      });
      li.appendChild(rmBtn);
    }

    li.addEventListener('mousedown', (e) => {
      if (e.target.closest('.suggest-remove')) return;
      e.preventDefault();
      if (typeof onChoose === 'function') onChoose(text);
    });

    suggestBox.appendChild(li);
  };

  recentMatches.forEach((item) => buildRow(item, true));
  apiFiltered.forEach((item) => buildRow(item, false));

  const selectableCount = recentMatches.length + apiFiltered.length;
  if (cleanQ === '' && recentMatches.length > 0) {
    const clearRow = document.createElement('li');
    clearRow.className = 'suggest-clear-row';
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'suggest-clear-btn';
    clearBtn.textContent = 'Clear all';
    clearBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearRecentSearches();
      if (typeof onRefreshDropdown === 'function') onRefreshDropdown();
    });
    clearRow.appendChild(clearBtn);
    suggestBox.appendChild(clearRow);
  }

  return selectableCount;
}

function renderEnhancedSearchFilters(container, currentFilters, onApplyFilters) {
  const f = {
    ...getDefaultSearchFilters(),
    ...currentFilters,
    features: Array.isArray(currentFilters?.features) ? [...currentFilters.features] : [],
  };
  const activeCount = getActiveSearchFilterCount(f);

  const bar = document.createElement('div');
  bar.className = 'search-extras';
  bar.id = 'search-extras-bar';
  bar.innerHTML = `
    <div class="sf-top-row">
      <button type="button" class="sf-toggle-btn${searchFiltersPanelOpen ? ' active' : ''}" id="sf-toggle-btn" aria-expanded="${searchFiltersPanelOpen}">
        <i class="uil uil-sliders-v-alt"></i>
        <span>Filters</span>
        ${activeCount > 0 ? `<span class="sf-count">${activeCount}</span>` : ''}
      </button>
      <div class="sf-active-chips" id="sf-active-chips"></div>
      ${activeCount > 0 ? '<button type="button" class="sf-clear-btn" id="sf-clear-btn">Clear filters</button>' : ''}
    </div>
    <div class="sf-panel" id="sf-panel" ${searchFiltersPanelOpen ? '' : 'hidden'}>
      <div class="sf-select-grid">
        <div class="sf-group">
          <label class="sf-group-label" for="filter-date">Upload date</label>
          <select id="filter-date" class="sf-select">
            <option value="all">Any time</option>
            <option value="today">Today</option>
            <option value="week">This week</option>
            <option value="month">This month</option>
            <option value="year">This year</option>
          </select>
        </div>
        <div class="sf-group">
          <label class="sf-group-label" for="filter-type">Type</label>
          <select id="filter-type" class="sf-select">
            <option value="all">All</option>
            <option value="video">Video</option>
            <option value="shorts">Shorts</option>
            <option value="channel">Channel</option>
            <option value="playlist">Playlist</option>
            <option value="movie">Movie</option>
          </select>
        </div>
        <div class="sf-group">
          <label class="sf-group-label" for="filter-duration">Duration</label>
          <select id="filter-duration" class="sf-select">
            <option value="all">All</option>
            <option value="under_three_mins">Under 3 min</option>
            <option value="three_to_twenty_mins">3–20 min</option>
            <option value="over_twenty_mins">Over 20 min</option>
          </select>
        </div>
        <div class="sf-group">
          <label class="sf-group-label" for="filter-prioritize">Sort by</label>
          <select id="filter-prioritize" class="sf-select">
            <option value="relevance">Relevance</option>
            <option value="popularity">Popularity</option>
          </select>
        </div>
      </div>
      <div class="sf-group">
        <span class="sf-group-label">Features</span>
        <div class="sf-features-row" id="sf-features-row"></div>
      </div>
    </div>`;

  const dateSel = bar.querySelector('#filter-date');
  const typeSel = bar.querySelector('#filter-type');
  const durSel = bar.querySelector('#filter-duration');
  const sortSel = bar.querySelector('#filter-prioritize');

  dateSel.value = f.upload_date;
  typeSel.value = f.type;
  durSel.value = f.duration;
  sortSel.value = f.prioritize;

  const commit = (next) => {
    if (typeof onApplyFilters === 'function') onApplyFilters(next);
  };

  dateSel.addEventListener('change', () => commit({ ...f, upload_date: dateSel.value }));
  typeSel.addEventListener('change', () => commit({ ...f, type: typeSel.value }));
  durSel.addEventListener('change', () => commit({ ...f, duration: durSel.value }));
  sortSel.addEventListener('change', () => commit({ ...f, prioritize: sortSel.value }));

  const featRow = bar.querySelector('#sf-features-row');
  SEARCH_FEATURE_OPTIONS.forEach((opt) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    const isSelected = f.features.includes(opt.value);
    btn.className = 'sf-feat-chip' + (isSelected ? ' selected' : '');
    btn.dataset.feature = opt.value;
    btn.textContent = opt.label;
    btn.setAttribute('aria-pressed', String(isSelected));
    btn.addEventListener('click', () => {
      const nextFeatures = isSelected
        ? f.features.filter((x) => x !== opt.value)
        : [...f.features, opt.value];
      commit({ ...f, features: nextFeatures });
    });
    featRow.appendChild(btn);
  });

  const chipsWrap = bar.querySelector('#sf-active-chips');
  const addActiveChip = (label, onRemove) => {
    const chip = document.createElement('span');
    chip.className = 'sf-active-chip';
    const text = document.createElement('span');
    text.textContent = label;
    const xBtn = document.createElement('button');
    xBtn.type = 'button';
    xBtn.className = 'sf-chip-remove';
    xBtn.title = `Remove ${label}`;
    xBtn.setAttribute('aria-label', `Remove ${label}`);
    xBtn.textContent = '✕';
    xBtn.addEventListener('click', onRemove);
    chip.append(text, xBtn);
    chipsWrap.appendChild(chip);
  };

  if (f.upload_date !== 'all') {
    addActiveChip(SEARCH_FILTER_LABELS.upload_date[f.upload_date] || f.upload_date, () => commit({ ...f, upload_date: 'all' }));
  }
  if (f.type !== 'all') {
    addActiveChip(SEARCH_FILTER_LABELS.type[f.type] || f.type, () => commit({ ...f, type: 'all' }));
  }
  if (f.duration !== 'all') {
    addActiveChip(SEARCH_FILTER_LABELS.duration[f.duration] || f.duration, () => commit({ ...f, duration: 'all' }));
  }
  if (f.prioritize !== 'relevance') {
    addActiveChip(SEARCH_FILTER_LABELS.prioritize[f.prioritize] || f.prioritize, () => commit({ ...f, prioritize: 'relevance' }));
  }
  f.features.forEach((feat) => {
    addActiveChip(SEARCH_FILTER_LABELS.features[feat] || feat, () => {
      commit({ ...f, features: f.features.filter((x) => x !== feat) });
    });
  });

  const toggleBtn = bar.querySelector('#sf-toggle-btn');
  const panel = bar.querySelector('#sf-panel');
  toggleBtn.addEventListener('click', () => {
    searchFiltersPanelOpen = !searchFiltersPanelOpen;
    panel.hidden = !searchFiltersPanelOpen;
    toggleBtn.classList.toggle('active', searchFiltersPanelOpen);
    toggleBtn.setAttribute('aria-expanded', String(searchFiltersPanelOpen));
  });

  bar.querySelector('#sf-clear-btn')?.addEventListener('click', () => {
    commit(getDefaultSearchFilters());
  });

  container.appendChild(bar);
}

function createSearchChannelCard(ch, container) {
  const card = document.createElement('div');
  card.className = 'search-channel-card';
  const fallbackAv = `https://ui-avatars.com/api/?name=${encodeURIComponent(ch.name || 'C')}&background=random&color=fff`;
  card.innerHTML = `
    <img class="search-channel-av" src="${escapeHTML(ch.avatar || fallbackAv)}" alt="" draggable="false">
    <div class="search-channel-meta">
      <h3 class="search-channel-name">${escapeHTML(ch.name || ch.title || 'Channel')}</h3>
      <div class="search-channel-sub">${escapeHTML([ch.handle, ch.subs].filter(Boolean).join(' • ') || 'Channel')}</div>
    </div>`;
  const img = card.querySelector('img');
  img.addEventListener('error', () => {
    if (img.src !== fallbackAv) img.src = fallbackAv;
  });
  card.addEventListener('click', () => {
    if (typeof openChannel === 'function') {
      openChannel({ id: ch.id, name: ch.name || ch.title, logo: ch.avatar || '' });
    }
  });
  container.appendChild(card);
}
