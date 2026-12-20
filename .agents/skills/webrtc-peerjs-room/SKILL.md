---
name: webrtc-peerjs-room
description: >-
  Guides implementing and debugging zero-server 2-person WebRTC video, audio, and
  RTCDataChannel live chat using a locally vendored PeerJS bundle connected to
  0.peerjs.com. Use when editing PeerJS signaling, room code pairing, ICE/STUN
  config, media track toggles, chat message envelopes, or reconnect logic.
---

# WebRTC PeerJS Room (Zero-Server)

Follow this procedure when implementing or troubleshooting peer-to-peer rooms in `extension/sidebar.js` and `extension/vendor/`.

## 1. Vendor PeerJS Locally

- Download the pinned PeerJS browser UMD/ES build (e.g. from the official `peerjs` npm package or release) into `extension/vendor/peerjs.min.js`.
- Never load PeerJS from `unpkg.com` or any CDN — MV3 CSP blocks remote scripts.
- Load `vendor/peerjs.min.js` before `sidebar.js` in `sidebar.html`.

## 2. Configure Public Signaling & STUN

- Omit custom `host`/`port`/`path` so PeerJS uses its default public signaling server (`0.peerjs.com`).
- Pass public STUN servers inside `config.iceServers`:
  ```js
  const peerOptions = {
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
      ],
    },
  };
  ```
- Remember there is no TURN server in zero-server mode: if ICE gets stuck on `failed` or `disconnected` between strict symmetric NATs, surface a clear user-facing note (e.g., "Direct connection blocked by network/firewall — try another network or disable strict VPN").

## 3. Deterministic 2-Slot Room Pairing

1. Normalize the room code: `code.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 32)`. Reject empty results.
2. Construct the two slot IDs:
   - `slot1 = \`samecouch-${room}-1\``
   - `slot2 = \`samecouch-${room}-2\``
3. Attempt `new Peer(slot1, peerOptions)`:
   - On `open`: wait for an inbound `call` and `connection`. If none arrives after a short grace period (e.g. `1500ms`), probe `slot2` in case Slot 2 stayed open across a Slot 1 refresh.
   - On `error` with `err.type === 'unavailable-id'`: destroy the failed peer and immediately retry as `new Peer(slot2, peerOptions)`.
4. When `slot2` opens:
   - Initiate `peer.call(slot1, localStream)` for audio/video.
   - Initiate `peer.connect(slot1, { reliable: true })` for chat and media state.
5. **Glare avoidance:** If a call or data connection is already `open` or actively establishing, ignore redundant incoming attempts or replace only if the existing one is closed/failed.
6. Handle `peer-unavailable` cleanly when probing an empty slot (stay in `Waiting for partner` state rather than showing a hard error).

## 4. Media Stream & Track Toggling

- Acquire local media with `{ video: true, audio: true }`, falling back gracefully if only a mic or camera exists (or if the user wants chat-only after denying permission).
- Toggle mute and camera off via `track.enabled = !track.enabled` on the existing `MediaStreamTrack`s — never stop/re-add tracks or renegotiate SDP during normal muting.
- Send a `media-state` data message immediately after toggling so the partner tile updates its mic-muted / camera-off badges instantly.
- Mirror only the local `<video>` preview (`transform: scaleX(-1)`), keep local `<video muted playsinline autoplay>` to prevent echo, and ensure remote `<video playsinline autoplay>` is unmuted.

## 5. `RTCDataChannel` Messaging

- Send JSON envelopes:
  - `chat`: `{ type: 'chat', id, sender, text, ts }`
  - `media-state`: `{ type: 'media-state', audioEnabled, videoEnabled, displayName, ts }`
  - `typing`: `{ type: 'typing', isTyping, ts }`
  - `ping` / `pong`: `{ type: 'ping', ts }`
- Always validate parsed JSON shape and render `sender`/`text` using `textContent` (never `innerHTML`).
- Only increment the collapsed unread badge for incoming `chat` messages while the panel is collapsed.

## 6. Teardown & Reconnect

- On **Leave Room** and `beforeunload`: close `dataConn`, close `mediaCall`, stop every local `MediaStreamTrack` (`track.stop()`), clear timers, and call `peer.destroy()`.
- On `peer.on('disconnected')`: retry `peer.reconnect()` with bounded exponential backoff while the user is still in a room.

## Verification Workflow (2-Tab / 2-Profile Test)

1. Open two Chrome windows (or regular + Incognito profile with the extension enabled) on `https://app.plex.tv`.
2. Join the **same** room code in both: verify the first claims `-1`, the second falls back to `-2` on `unavailable-id`, and status transitions `Connecting` → `Connected`.
3. Verify bidirectional video/audio (and no self-echo), mic mute badge sync, and camera-off placeholder sync.
4. Send chat messages both ways, including special characters like `<img src=x onerror=alert(1)>`, and verify they render safely as plain text.
5. Refresh tab 1 (Slot 1) and rejoin the same room code; confirm Slot 1 reconnects to Slot 2 cleanly without duplicate video streams.
6. Click **Leave Room** and verify the browser camera/mic indicator light turns off immediately.
