# Project Brief: Same Couch (`same-couch`)

Repo: `https://github.com/reikon/same-couch.git`

## Goal

Build a lightweight Manifest V3 Chrome extension for `https://app.plex.tv/*` that adds a 2-person webcam + live chat overlay alongside Plex's native Watch Together player. No hosted website or backend server is required.

## Core Features

1. **Integrated Layout Modes (toggleable):**
   - **Docked Sidebar (default):** Resizes Plex's main container (`calc(100% - 320px)`) and docks a `320px` sidebar on the right (2 webcam tiles + mic/cam toggles on top, live chat below).
   - **Floating PiP:** Draggable/resizable corner overlay over the player.
   - **Collapsed:** Minimal floating pill (`Cams & Chat`) to reopen.
   - **Cinema Fullscreen:** Optional fullscreen toggle on `document.documentElement` so both the Plex player and the sidebar stay visible together.
2. **CSP-Safe Architecture:**
   - `content.js` manages the layout & container on `app.plex.tv`.
   - The actual UI + WebRTC logic runs inside an extension `<iframe>` (`chrome-extension://<id>/sidebar.html`) via `web_accessible_resources` so it bypasses `app.plex.tv` CSP and keeps camera/mic permissions scoped to the extension.
3. **2-Person WebRTC Video/Audio + Chat (Zero-Server):**
   - Simple room code join (e.g. both users enter the same room ID).
   - Peer-to-peer video & audio (`getUserMedia` + WebRTC with public STUN servers like `stun:stun.l.google.com:19302`), using **PeerJS's default public signaling server (`0.peerjs.com`)** so no custom backend/URL is needed.
   - Built-in live text chat using WebRTC `RTCDataChannel` (peer-to-peer, no server).
   - Mic mute, camera off/on, and connection status indicator.

## Theme & Background Guidance

**Cozy Dark Minecraft Sakura** — twilight plum-black surfaces, editorial serif headings, frosted rose-plum controls, and a dimmed ambient sakura pond loop.

- **Palette:** Deep twilight plum-black (`#171117` / `#241a22`) paired with warm blush text (`#f8edf3`), soft dusty mauve secondary ink (`#c5aeba`), sakura blossom pinks (`#e58bae` / `#f0a2c1`), and frosted rose-plum glass surfaces (`#633b4e` with dusk lavender `#30283d` hover states).
- **Ambient Background:** A muted, softly dimmed looping Minecraft sakura pond video tucked behind a deep twilight gradient scrim so the couch feels warm and cozy without pulling focus away from the Plex movie.
- **Comfort & Accessibility:** Automatic static `sakura-poster.jpg` fallback when `prefers-reduced-motion: reduce` is active, plus an in-sidebar background toggle (animated / static / solid dark) for dark movie scenes.

See [design.md](design.md) for the full design token sheet and component specs.

## Technical Decisions

| Decision | Choice | Rationale |
| --- | --- | --- |
| Stack | Zero-build Vanilla HTML, CSS, and ES Modules JS | Instant Chrome **Load unpacked**, zero build tooling, tiny footprint |
| Extension Root | `extension/` subdirectory | Keeps `docs/`, `.agents/`, and `.git/` out of the unpacked extension |
| Signaling Library | Locally vendored `extension/vendor/peerjs.min.js` | Satisfies MV3 CSP (no remote `<script>` tags) while using `0.peerjs.com` |
| Persistence | `chrome.storage.local` | Saves layout mode, PiP bounds, last room code, display name, and bg mode |
| Permission Recovery | `extension/permissions.html` tab fallback | Cleanly grants camera/mic permission for the extension origin if iframe prompt is blocked |
