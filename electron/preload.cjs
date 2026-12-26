const  { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
    search: (q)=> ipcRenderer.invoke('search', q),
    searchMore: (count) => ipcRenderer.invoke('search-more', count),
    feed: () => ipcRenderer.invoke('feed'),
    feedMore: (count) => ipcRenderer.invoke('feed-more', count),
    getStream: (id, avoid) => ipcRenderer.invoke('get-stream', id, avoid),
    mintPoToken: (id) => ipcRenderer.invoke('mint-potoken', id),
    reloadStream: (id, client, ctx) => ipcRenderer.invoke('reload-stream', id, client, ctx),
    channel: (id, name, logo) => ipcRenderer.invoke('channel', id, name, logo),
    channelOpen: (id) => ipcRenderer.invoke('channel-open', id),
    channelTab: (tab) => ipcRenderer.invoke('channel-tab', tab),
    channelMore: () => ipcRenderer.invoke('channel-more'),
    channelShorts: (id) => ipcRenderer.invoke('channel-shorts', id),
    channelShortsMore: (feedId) => ipcRenderer.invoke('channel-shorts-more', feedId),
    getChannelHome: (channelId) => ipcRenderer.invoke('get-channel-home', channelId),
    getChannelHomeMore: (feedId) => ipcRenderer.invoke('get-channel-home-more', feedId),
    getHomeShelf: (shelfId) => ipcRenderer.invoke('get-home-shelf', shelfId),
    getShortsFeed: () => ipcRenderer.invoke('get-shorts-feed'),
    getShortsMore: (feedId) => ipcRenderer.invoke('get-shorts-more', feedId),
    prefetchShortStream: (videoId) => ipcRenderer.invoke('prefetch-short-stream', videoId),
    playlist: (id) => ipcRenderer.invoke('playlist', id),
    search: (q, filters) => ipcRenderer.invoke('search', q, filters),
    suggest: (q) => ipcRenderer.invoke('suggest', q),
    watchInfo: (id) => ipcRenderer.invoke('watch-info', id),
    relatedMore: () => ipcRenderer.invoke('watch-related-more'),
    commentsOpen: (id) => ipcRenderer.invoke('comments-open', id),
    commentsMore: () => ipcRenderer.invoke('comments-more'),
    fetchChannelFeeds: (ids) => ipcRenderer.invoke('fetch-channel-feeds', ids),
    fetchSponsorSegments: (videoId) => ipcRenderer.invoke('fetch-sponsor-segments', videoId),
    showDesktopNotification: (payload) => ipcRenderer.invoke('show-desktop-notification', payload),
    onNotificationClick: (callback) => {
        if (typeof callback !== 'function') return () => {};
        const listener = (_event, videoId) => callback(videoId);
        ipcRenderer.on('notification-clicked', listener);
        return () => ipcRenderer.removeListener('notification-clicked', listener);
    },
});