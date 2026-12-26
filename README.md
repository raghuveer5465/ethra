# Ethra

Ethra is an ad-free desktop YouTube viewer built with Electron, plain HTML, CSS, and JavaScript.

## Why I made it

I am a BCA student learning to be a developer. I built this because I wanted an ad-free desktop viewer and wanted to learn how YouTube streaming, SABR, and Electron IPC work under the hood.

## What it does

- Custom video player powered by Shaka Player with quality, audio track, caption, and speed controls
- SABR streaming and PoToken generation in the main process
- Search with suggestions, recent searches, and filters
- Home feed with shelves and content/channel filters
- Subscriptions feed loaded from channel RSS feeds
- Local watch history, search history, playlists, and liked/disliked videos
- Desktop and in-app notifications for subscribed channels
- Shorts viewer, channel tabs, mini player, and SponsorBlock segment skipping
- Settings page for playback, theme accent, and data management

## Running it

Requires Node.js 18 or newer (tested on Node v24.20.0).

```bash
git clone https://github.com/raghuveer5465/ethra.git
cd ethra
npm install
npm start
```

## Building the installer

```bash
npm run dist
```

The installer and unpacked build are written to the `release/` folder.

## How it works

The Electron main process fetches video metadata and channel data using `youtubei.js` and generates PoTokens with `bgutils-js`. It returns stream manifests or SABR metadata over IPC to the renderer. The renderer plays streams using Shaka Player and `googlevideo`'s SABR adapter, while storing user preferences, history, and playlists in `localStorage`.

## Known limitations

- Members-only videos do not play.
- No YouTube sign-in or account syncing.
- The Create and You buttons are not built yet.
- Depends on YouTube's internal API, so playback or browsing can break when YouTube changes things.
- Windows is the only platform I tested.

## Disclaimer

This is an unofficial project and is not affiliated with or endorsed by YouTube or Google. It uses YouTube's internal API for personal and educational use. Use it at your own risk.

## Credits

- [youtubei.js](https://github.com/LuanRT/YouTube.js)
- [Shaka Player](https://github.com/shaka-project/shaka-player)
- [bgutils-js](https://github.com/LuanRT/BgUtils)
- [googlevideo](https://github.com/LuanRT/googlevideo)
- [SponsorBlock](https://sponsor.ajay.app/)

## License

Not decided yet.
