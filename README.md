<div align="center">
  <img src="assets/ethra-logo.svg" alt="Ethra Logo" width="96" height="96" />
  <h1>Ethra</h1>
  <p><strong>An ad-free desktop YouTube viewer built with Electron, Shaka Player, and youtubei.js.</strong></p>

  <p>
    <a href="https://github.com/raghuveer5465/ethra/releases/latest">
      <img src="https://img.shields.io/badge/version-0.1.0-6D5DF6?style=for-the-badge" alt="Version 0.1.0" />
    </a>
    <img src="https://img.shields.io/badge/Electron-45-47848F?style=for-the-badge&logo=electron&logoColor=white" alt="Electron" />
    <img src="https://img.shields.io/badge/Shaka_Player-5.3-14B8A6?style=for-the-badge" alt="Shaka Player" />
    <img src="https://img.shields.io/badge/Platform-Windows_x64-0078D6?style=for-the-badge&logo=windows&logoColor=white" alt="Windows x64" />
  </p>

  <p>
    <a href="https://github.com/raghuveer5465/ethra/releases/latest"><strong>⬇ Download Latest Windows Installer (.exe)</strong></a>
  </p>
</div>

---

## Why I Made It

I'm a BCA student learning to be a developer. I built Ethra because I wanted a clean, ad-free desktop viewer and wanted to understand how YouTube streaming, SABR, BotGuard PoTokens, and Electron IPC work under the hood—without relying on heavy frontend frameworks.

---

## Download (Windows)

1. Download **`Ethra Setup 0.1.0.exe`** from the [**Latest Release**](https://github.com/raghuveer5465/ethra/releases/latest).
2. Double-click the installer to run it.
3. If Windows shows a **"Windows protected your PC"** popup, click **More info** and then **Run anyway**.

---

### Updates
Ethra is actively maintained and will continue receiving updates, new features, and fixes.

- **Get notified:** Click **Watch → Custom → Releases** at the top of this page to get notified whenever a new version is uploaded.
- **How to update:** Download and run the newest `.exe` installer from [**Releases**](https://github.com/raghuveer5465/ethra/releases/latest). Your watch history, subscriptions, playlists, and settings stay intact across updates.

---


> [!NOTE]
> **Why does Windows show a warning?**
> Ethra is an open-source student project and is not signed with a paid Microsoft code-signing certificate, so Windows SmartScreen flags it by default. After clicking **More info → Run anyway**, the app installs and runs normally. You can also inspect the full source code here or build it yourself using the steps below.

---

## Features

### Playback & Streaming
- **Custom Shaka Player** with SABR streaming, PoToken generation, and automatic fallback/recovery
- **Quality, Audio & Captions:** Manual or adaptive quality (144p–1080p), multi-language audio track switching, VTT captions, and playback speed (0.25x–2x)
- **SponsorBlock Integration:** Automatically skips or prompts on sponsor, self-promo, interaction, intro, outro, and non-music segments (sends only a 4-character SHA-256 hash prefix to `sponsor.ajay.app`)
- **Chapters & Timestamps:** Seekbar chapter markers, collapsible chapter list, and clickable timestamps in descriptions and comments
- **Up Next & Auto-Reload:** 5-second Up Next countdown screen and configurable automatic/manual reload on stream errors

### Multitasking
- **Mini Player:** Draggable, snap-to-corner mini player when navigating away or scrolling down the watch page
- **Picture-in-Picture (PiP):** Canvas-based PiP window with burned-in captions and OS media controls

### Browsing & Discovery
- **Home Shelves:** Continue watching, Previously watched, New from subscriptions, Popular, Gaming, Music, Podcasts, and infinite recommendations
- **Search:** Live suggestions, recent search history, and filters for upload date, type, duration, sort order, and features (HD, 4K, Subtitles, Live, Creative Commons)
- **Channel Pages:** Full support for Home, Videos, Shorts, Live, Playlists, and About tabs
- **Shorts Viewer:** Dedicated 9:16 vertical viewer with stream prefetching, Loop / Auto-next toggle, and slide-out comments

### Personalization & Privacy (100% Local)
- **Subscriptions & Notifications:** Chronological subscriptions feed fetched via YouTube RSS feeds, plus in-app and OS desktop notifications for new uploads
- **Watch History & Resume:** Searchable history grouped by day, pause/clear controls, thumbnail progress bars, and automatic resume where you left off
- **Custom Playlists:** Create playlists with topic/genre tags, auto-generated names, manual drag-and-drop ordering, and shuffle/play-all support
- **Content Filters & Themes:** Hide videos by keyword or channel, switch between **Dark** and **OLED Black** themes, pick from 5 accent colors, and adjust Home card density

---

## Keyboard Shortcuts

### Video Player
| Key | Action |
| :--- | :--- |
| `Space` / `K` | Play / Pause |
| `←` / `→` | Seek backward / forward 5s |
| `J` / `L` | Seek backward / forward 10s |
| `↑` / `↓` | Volume up / down 5% |
| `M` | Mute / Unmute |
| `F` | Toggle Fullscreen |
| `P` | Toggle Picture-in-Picture |
| `C` | Toggle Captions |
| `<` / `>` | Decrease / Increase playback speed |
| `0` – `9` | Jump to 0% – 90% of video |

### Shorts Viewer
| Key / Gesture | Action |
| :--- | :--- |
| `↑` / `↓` / Scroll / Swipe | Previous / Next Short |
| `Space` | Play / Pause |
| `M` | Mute / Unmute |
| `Esc` | Close drawer / Exit Shorts |

---

## How It Works

```text
Electron Main Process (Node.js)                 Renderer Process (Chromium)
├── youtubei.js  → search, feeds, channels      ├── Shaka Player + googlevideo SABR adapter
├── bgutils-js   → BotGuard PoToken minting     ├── Custom player UI, Mini Player, Shorts
├── RSS & API    → channel feeds, SponsorBlock  └── localStorage → history, playlists, settings
└─────────────── Electron IPC (preload.cjs) ───────────────────────────────────────────────┘
```

- **Main process (`electron/`):** Fetches metadata, search results, and channel tabs with `youtubei.js`, mints PoTokens in an isolated offscreen `WebContentsView` using `bgutils-js`, and fetches RSS feeds and SponsorBlock segments.
- **Renderer (`index.html`, `script.js`, `features/`):** Plain HTML, CSS, and modular JavaScript playing DASH/SABR streams through Shaka Player and storing all user data locally in `localStorage`.

---

## Run from Source

Requires **Node.js 18+** (tested on Node v24).

```bash
git clone [https://github.com/raghuveer5465/ethra.git](https://github.com/raghuveer5465/ethra.git)
cd ethra
npm install
npm start
```

### Build the Windows Installer

```bash
npm run dist
```

The installer (`Ethra Setup 0.1.0.exe`) and unpacked build are generated inside `release/`.

---

## Known Limitations

- Members-only videos cannot be played.
- No YouTube sign-in or cloud syncing—all data stays on your machine.
- The **Create** and **You** buttons are placeholders and not implemented yet.
- Relies on YouTube's internal API, so playback or browsing can break when YouTube updates its endpoints.
- Tested on Windows (x64) only.

---

## Disclaimer

Ethra is an unofficial, independent project and is not affiliated with or endorsed by YouTube or Google. It uses YouTube's internal API for personal and educational purposes. Use at your own risk.

## Credits

- [youtubei.js](https://github.com/LuanRT/YouTube.js)
- [Shaka Player](https://github.com/shaka-project/shaka-player)
- [bgutils-js](https://github.com/LuanRT/BgUtils)
- [googlevideo](https://github.com/LuanRT/googlevideo)
- [SponsorBlock](https://sponsor.ajay.app/)

## License

All rights reserved (license not decided yet).
