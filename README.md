# Same Couch (`same-couch`)

A lightweight, zero-build Manifest V3 Chrome extension for **Plex** (`https://app.plex.tv/*`, direct/local Plex) and **Netflix** (`https://www.netflix.com/*`) that adds a 2-person webcam and live rich chat virtual couch right beside your movie — including peer-to-peer Play/Pause/Seek sync on Netflix.

No hosted website, backend server, or build step is required.

## Features

- **Integrated Layout Modes (toggleable)**
  - **Docked Sidebar (default):** Resizes Plex's main container (`calc(100% - 320px)`) and docks a `320px` sidebar on the right (2 webcam tiles + mic/cam toggles on top, live chat below).
  - **Floating PiP:** Draggable and resizable corner overlay over the Plex player.
  - **Collapsed:** Minimal floating pill (`Cams & Chat`) with live status dot and unread badge to reopen.
  - **Cinema Fullscreen:** Optional fullscreen toggle on `document.documentElement` so both the Plex player and the sidebar remain visible together.
- **CSP-Safe Architecture**
  - `content.js` manages layout, docking, drag/resize chrome, and container visibility on `https://app.plex.tv/*`.
  - All UI, camera/mic capture, and WebRTC logic live inside an extension `<iframe>` (`chrome-extension://<id>/sidebar.html`) exposed via `web_accessible_resources`.
- **Zero-Server 2-Person WebRTC Video/Audio + Chat**
  - Simple shared room code join (`samecouch-<room>-1` / `samecouch-<room>-2`).
  - Peer-to-peer video and audio via `getUserMedia` + WebRTC with public STUN servers (`stun:stun.l.google.com:19302`, `stun:stun1.l.google.com:19302`) and **PeerJS's default public signaling server (`0.peerjs.com`)**.
  - Peer-to-peer live text chat and media-state sync over `RTCDataChannel`.
  - Mic mute, camera on/off, connection status indicator, and a cozy dark Minecraft sakura backdrop.

## Cozy Dark Sakura Theme

Cozy dark Minecraft sakura aesthetic: twilight plum-black surfaces (`#171117` / `#241a22`), sakura petal pink accents (`#e58bae` / `#f0a2c1`), frosted rose-plum glass controls, and a dimmed looping sakura pond video background with a static poster fallback for `prefers-reduced-motion` and a quick toggle.

## Repository Layout

```text
same-couch/
├── AGENTS.md                        # Project rules and architectural guardrails
├── README.md
├── .gitignore
├── docs/
│   ├── brief.md                     # Original product brief, theme direction, and decisions
│   ├── architecture.md              # MV3 iframe split, postMessage contract, PeerJS protocol
│   └── design.md                    # Cozy dark sakura tokens, backdrop spec, component specs
├── .agents/
│   └── skills/
│       ├── mv3-plex-extension/      # Chrome MV3, Plex docking, PiP drag, permissions flow
│       ├── webrtc-peerjs-room/      # Zero-server PeerJS pairing, WebRTC, DataChannel chat
│       └── sakura-theme-assets/     # Sakura tokens, ffmpeg backdrop optimization, contrast
├── tests/                           # Zero-dependency Node unit & MV3 CSP tests
│   ├── protocol.test.js
│   ├── rtc.test.js
│   └── manifest-csp.test.js
└── extension/                       # Zero-build Chrome "Load unpacked" root
    ├── manifest.json
    ├── background.js
    ├── content.js
    ├── content.css
    ├── netflix-bridge.js            # Main-world Netflix player seek/play/pause bridge
    ├── sidebar.html
    ├── sidebar.css
    ├── sidebar.js
    ├── permissions.html
    ├── permissions.js
    ├── js/
    │   ├── protocol.js
    │   └── rtc.js
    ├── vendor/peerjs.min.js         # PeerJS 1.5.5 (vendored locally)
    ├── assets/
    │   ├── sakura-loop.mp4          # Muted ambient loop (672 KB)
    │   └── sakura-poster.jpg        # Static / reduced-motion poster (31 KB)
    └── icons/
        ├── icon-16.png
        ├── icon-48.png
        └── icon-128.png
```

## Documentation

- [Project Brief](docs/brief.md)
- [Architecture](docs/architecture.md)
- [Design & Theme Guide](docs/design.md)
- [Agent Rules](AGENTS.md)

## Loading in Chrome

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `same-couch/extension/` folder (not the repo root, so docs, tests, and agent metadata stay excluded).
4. Open `https://app.plex.tv`, join a Watch Together session, enter a shared room code in the Same Couch sidebar, and enjoy the movie.

## Automated Checks

```bash
node --check extension/content.js extension/sidebar.js extension/permissions.js extension/js/protocol.js extension/js/rtc.js extension/vendor/peerjs.min.js
node --test tests/*.test.js
```
