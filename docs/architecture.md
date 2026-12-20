# Architecture — Same Couch (`same-couch`)

Zero-build Manifest V3 Chrome extension for `https://app.plex.tv/*` with strict CSP isolation, non-destructive Plex layout docking, and zero-server 2-person WebRTC via PeerJS.

## Target Directory Structure

```text
extension/
├── manifest.json           # MV3 manifest (content script, web_accessible_resources, storage)
├── content.js              # Host controller on https://app.plex.tv/*
├── content.css             # Docking width rules, iframe shell, PiP chrome, collapsed pill
├── sidebar.html            # Extension iframe UI entry (CSP-safe, external JS/CSS only)
├── sidebar.css             # Cozy dark sakura theme + sidebar/PiP responsive layout
├── sidebar.js              # UI state, getUserMedia, PeerJS room pairing, DataChannel chat
├── permissions.html        # One-time camera/mic grant tab for extension origin fallback
├── permissions.js          # Calls getUserMedia, stops tracks, notifies sidebar/storage
├── vendor/
│   └── peerjs.min.js       # Locally vendored PeerJS bundle (connects to 0.peerjs.com)
├── assets/
│   ├── sakura-loop.mp4     # Downscaled, muted ambient Minecraft sakura loop (< 1.5 MB)
│   └── sakura-poster.jpg   # Static poster & prefers-reduced-motion fallback
└── icons/
    ├── icon-16.png
    ├── icon-48.png
    └── icon-128.png
```

## Host vs. Extension Iframe Split

```mermaid
flowchart LR
  subgraph Plex["https://app.plex.tv/* (Host Page)"]
    HostDOM["Plex Player DOM"]
    Content["content.js + content.css"]
    Pill["Collapsed Pill / PiP Drag Chrome"]
  end

  subgraph Ext["chrome-extension://<id> (Isolated Iframe)"]
    Sidebar["sidebar.html + sidebar.css + sidebar.js"]
    PeerJS["vendor/peerjs.min.js"]
    Media["getUserMedia + RTCDataChannel"]
  end

  Signaling["0.peerjs.com (Public Signaling)"]
  Partner["Partner Browser (WebRTC P2P + STUN)"]

  Content -->|"resizes root width"| HostDOM
  Content -->|"shows/hides"| Pill
  Content <-->|"postMessage (origin-checked)"| Sidebar
  Sidebar --> PeerJS
  Sidebar --> Media
  PeerJS <--> Signaling
  Media <-->|"direct P2P audio/video/chat"| Partner
```

### `content.js` (Host Context)

- Guards against double-injection on SPA navigations inside `app.plex.tv`.
- Injects a single root shell element containing:
  - The extension `<iframe>` (`src = chrome.runtime.getURL('sidebar.html')`, `allow="camera; microphone; autoplay; clipboard-write"`).
  - Lightweight host-side **PiP drag bar and resize handle** (shown only in `pip` mode).
  - Lightweight host-side **Collapsed pill** (`Cams & Chat`, live connection status dot, unread count badge) shown only in `collapsed` mode.
- Manages 3 mutually exclusive layout modes plus 1 orthogonal fullscreen flag:
  - **`docked` (default):** Adds a body class (e.g. `same-couch-docked`) that constrains Plex's main container to `width: calc(100% - 320px)` and docks the iframe at `right: 0; top: 0; width: 320px; height: 100vh`.
  - **`pip`:** Removes the docked width override (Plex returns to `100%`), floats the iframe at saved/default bounds (`320×440`, min `260×320`, viewport-clamped), and enables drag/resize.
  - **`collapsed`:** Restores Plex to `100%`, hides the iframe off-flow (never unmounts it so the WebRTC call stays alive), and reveals the floating pill.
  - **`cinemaFullscreen`:** Toggles `document.documentElement.requestFullscreen()` / `document.exitFullscreen()` so both Plex and Same Couch remain visible together.
- During PiP drag or resize gestures, adds a CSS state that sets `pointer-events: none` on the `<iframe>` until `pointerup`/`pointercancel` so fast drags never get swallowed by the iframe.
- Watches `fullscreenchange` and `resize` (clamping PiP bounds back inside the viewport) and relays state changes to the iframe.
- Uses `chrome.storage.local` to persist `mode` and `pipBounds` across reloads.

### `sidebar.html` / `sidebar.js` (Extension Context)

- Owns all interactive UI: header bar, room join form, 2 webcam tiles, mic/cam/bg/mode controls, connection status indicator, and chat thread.
- Owns `getUserMedia` camera & microphone streams and toggles them with `track.enabled` (no SDP renegotiation).
- Owns PeerJS signaling, WebRTC media calls, `RTCDataChannel` messaging, and automatic reconnect backoff.
- Tracks unread chat messages while collapsed and sends counts to `content.js` for the pill badge.
- Sends zero DOM queries into `app.plex.tv`; communicates exclusively via origin-checked `window.postMessage`.

## Host ↔ Iframe `postMessage` Contract

Both sides validate `event.origin` (and `event.source` where available) before handling any message:

- Inside `sidebar.js`: accept only `event.origin === 'https://app.plex.tv'`.
- Inside `content.js`: accept only `event.origin === new URL(chrome.runtime.getURL('')).origin`.

Every message uses the envelope `{ source: 'same-couch', type: string, payload?: object }`:

| Direction | `type` | `payload` | Purpose |
| --- | --- | --- | --- |
| Host → Iframe | `same-couch:init` | `{ mode, cinemaFullscreen }` | Initial state handshake on iframe `load` |
| Host → Iframe | `same-couch:host-state` | `{ mode, cinemaFullscreen }` | Syncs layout/fullscreen changes (e.g. Esc exiting fullscreen or pill reopen) |
| Iframe → Host | `same-couch:set-mode` | `{ mode: 'docked' \| 'pip' \| 'collapsed' }` | Requests switching layout mode |
| Iframe → Host | `same-couch:toggle-fullscreen` | `{}` | Requests toggling Cinema Fullscreen on `document.documentElement` |
| Iframe → Host | `same-couch:unread` | `{ count: number }` | Updates unread chat badge on collapsed pill |
| Iframe → Host | `same-couch:call-status` | `{ status: 'idle' \| 'connecting' \| 'connected' \| 'error' }` | Updates status dot on collapsed pill |
| Iframe → Host | `same-couch:open-permissions` | `{}` | Asks host (or opens via `chrome.runtime` link/tab) to launch `permissions.html` |

## Zero-Server 2-Person PeerJS Room Protocol

### Room ID Normalization & 2-Slot Pairing

1. Normalize the user-entered room code: trim, lowercase, collapse whitespace to `-`, strip characters outside `[a-z0-9-]`, truncate to a safe length (e.g. 32 chars). Reject empty codes.
2. Derive two deterministic PeerJS IDs scoped to Same Couch:
   - Slot 1: `samecouch-<normalizedRoom>-1`
   - Slot 2: `samecouch-<normalizedRoom>-2`
3. Join sequence:
   - First, try creating `new Peer(slot1, peerOptions)` using PeerJS's default public signaling server (`0.peerjs.com`).
   - If PeerJS emits `error` with `err.type === 'unavailable-id'`, immediately destroy that attempt and claim `slot2`.
   - Once **Slot 2** opens, it initiates both:
     - `peer.call(slot1, localStream)` (media)
     - `peer.connect(slot1, { reliable: true })` (data channel)
   - If **Slot 1** opens after a refresh while Slot 2 is already seated, Slot 1 probes Slot 2 after a brief grace window if no inbound call/connection arrives.
4. **Glare avoidance:** Each peer tracks its active/connecting `mediaCall` and `dataConn`. If a duplicate inbound call or data connection arrives while an open/healthy one already exists, reject or replace deterministically (prefer the connection initiated by Slot 2 unless the existing connection is closed/disconnected).
5. **NAT / ICE config:**
   ```js
   const iceServers = [
     { urls: 'stun:stun.l.google.com:19302' },
     { urls: 'stun:stun1.l.google.com:19302' },
   ];
   ```
   > **Caveat (No TURN Server):** Because Same Couch runs zero-server with public STUN only, peers behind strict symmetric NATs or restrictive corporate firewalls may fail to establish direct media. Document this clearly in troubleshooting UI when ICE stays stuck on `connecting`/`failed`.

### `RTCDataChannel` Message Schema

All payloads are JSON-encoded strings with `{ type, ts, ... }`:

| `type` | Fields | Description |
| --- | --- | --- |
| `chat` | `{ id, sender, text, ts }` | Plain-text chat message (rendered via `textContent`, never `innerHTML`) |
| `media-state` | `{ audioEnabled, videoEnabled, displayName, ts }` | Remote mic/cam mute badges & label sync |
| `typing` | `{ isTyping, ts }` | Optional soft typing indicator |
| `ping` / `pong` | `{ ts }` | Lightweight keepalive / connection health check |

### Cleanup & Reconnect

- On **Leave Room** or `beforeunload`: close `dataConn` and `mediaCall`, stop all local `MediaStreamTrack`s, and call `peer.destroy()`.
- On transient signaling disconnect (`peer.on('disconnected')`): attempt `peer.reconnect()` with bounded backoff.

## Camera & Mic Permission Flow (Cross-Origin Iframe Gotcha)

In Chrome, calling `navigator.mediaDevices.getUserMedia()` directly inside a `chrome-extension://<id>` iframe embedded on `https://app.plex.tv` can throw `NotAllowedError` if the user has not yet granted media permission for the extension origin.

Fallback flow:
1. `sidebar.js` calls `getUserMedia({ video: true, audio: true })` (with a sensible fallback to audio-only or receive-only if a device is missing or denied).
2. If it throws `NotAllowedError` (or `PermissionDismissedError`), show a friendly cozy card with a **"Grant Camera & Mic"** button.
3. Clicking opens `chrome-extension://<id>/permissions.html` in a focused extension tab.
4. `permissions.js` calls `getUserMedia`, immediately stops the preview tracks once granted, writes a timestamp flag to `chrome.storage.local`, and invites the user to close the tab and return to Plex.
5. `sidebar.js` listens to `chrome.storage.onChanged` (or a retry click) and automatically re-acquires the stream.

## `chrome.storage.local` Schema

```json
{
  "mode": "docked",
  "pipBounds": { "x": 24, "y": 24, "width": 320, "height": 440 },
  "roomCode": "",
  "displayName": "",
  "bgMode": "animated",
  "permissionsGrantedAt": 0
}
```

- `mode`: `'docked' | 'pip' | 'collapsed'` (default `'docked'`).
- `bgMode`: `'animated' | 'static' | 'solid'` (default `'animated'`, overridden to static automatically when `prefers-reduced-motion: reduce` is active).
