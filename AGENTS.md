# AGENTS.md — Same Couch (`same-couch`)

Project rules for the `same-couch` Manifest V3 Chrome extension targeting `https://app.plex.tv/*`.

## Stack & Repository Layout

- **Zero-build stack:** Vanilla HTML, CSS, and ES Modules JS inside `extension/`. Do not add bundlers, transpilers, TypeScript builds, or package managers unless explicitly requested.
- **Unpacked root:** All Chrome extension runtime files live under `extension/` so Chrome **Load unpacked** excludes `docs/`, `.agents/`, and git metadata.
- **Vendored dependencies:** Vendor third-party libraries locally in `extension/vendor/` (for example `extension/vendor/peerjs.min.js`).

## Manifest V3 & CSP Hard Rules

- **No remote code or remote stylesheets:** Never add CDN `<script>` tags, remote CSS, or Google Fonts `<link>` tags in extension pages.
- **No inline JS:** Never use inline `<script>` blocks or inline event handler attributes (`onclick=`, `onchange=`, etc.) in `sidebar.html` or `permissions.html`. Load external module/script files only.
- **Iframe isolation:** Run all UI rendering, `getUserMedia`, PeerJS signaling, WebRTC media calls, and `RTCDataChannel` chat strictly inside `chrome-extension://<id>/sidebar.html`. Expose only required assets via `web_accessible_resources` scoped to `["https://app.plex.tv/*"]`.
- **Iframe permissions attribute:** Always set `allow="camera; microphone; autoplay; clipboard-write"` on the injected `<iframe>`.
- **Strict `postMessage` origin checks:** Every `window.addEventListener('message', ...)` handler must validate `event.origin` (accept only `https://app.plex.tv` inside the iframe and the exact `chrome-extension://<id>` origin inside `content.js`) and validate `event.source` where applicable.
- **Permission fallback:** Handle `NotAllowedError` from `getUserMedia` inside the cross-origin iframe gracefully by offering to open `permissions.html` in an extension tab so camera/mic permissions can be granted cleanly for the extension origin.

## Plex Host Safety Rules

- **Non-destructive docking:** Never remove, clone, or rewrite Plex internal DOM nodes. Dock by applying a host CSS class/variable rule that resizes Plex's root container to `calc(100% - 320px)`, and cleanly restore `100%` when switching to PiP, Collapsed, or unloading.
- **Drag/resize pointer safety:** During active Floating PiP drag or resize gestures in `content.js`, set `pointer-events: none` on the `<iframe>` (and restore it on `pointerup` / `pointercancel`) so cursor movement across the frame never drops the gesture.
- **Fullscreen scope:** Implement Cinema Fullscreen by requesting fullscreen on `document.documentElement`, not Plex's `<video>` element, so both the Plex player and Same Couch stay visible together. Listen to `fullscreenchange` and resync state with the iframe.
- **Minimal permissions:** Request only `storage` (and `host_permissions` only if strictly needed). Do not add broad `<all_urls>` permissions.

## WebRTC & PeerJS Rules

- Use **PeerJS default public signaling (`0.peerjs.com`)** and public STUN servers (`stun:stun.l.google.com:19302`, `stun:stun1.l.google.com:19302`) — no custom backend URLs.
- Keep room pairing deterministic and 2-slot (`samecouch-<room>-1` and `samecouch-<room>-2`) with `unavailable-id` fallback and glare avoidance on reconnect.
- Toggle mic/cam via `MediaStreamTrack.enabled` rather than renegotiating the `RTCPeerConnection`.
- Cleanly stop media tracks and destroy the `Peer` instance on leave and `beforeunload`.
- Never log raw room codes or private chat message contents outside intentional debug flags.

## Theme & Asset Rules

- Follow the Cozy Dark Minecraft Sakura design tokens and component specs in `docs/design.md`.
- Always honor `prefers-reduced-motion: reduce` by pausing/hiding the looping background `<video>` and displaying the static `sakura-poster.jpg`.
- Provide a user-facing background toggle (animated / static / dimmed off) so the sidebar never competes with dark movie scenes.
- Keep extension media lean: do not copy uncompressed multi-megabyte raw videos into `extension/assets/`. Downscale and compress the sidebar loop to a muted short clip (`< 1.5 MB`).
- Maintain keyboard-visible focus outlines (`2px solid var(--pink-deep)`) and accessible `aria-label`s on all icon-only controls.

## Docs & Skills Map

- Product brief & decisions: `docs/brief.md`
- Architecture, `postMessage` contract & PeerJS protocol: `docs/architecture.md`
- Theme tokens, backdrop & UI specs: `docs/design.md`
- Workspace skills:
  - `.agents/skills/mv3-plex-extension/SKILL.md` — MV3 setup, Plex docking, PiP drag, fullscreen, permissions flow
  - `.agents/skills/webrtc-peerjs-room/SKILL.md` — PeerJS vendoring, 2-slot pairing, WebRTC, DataChannel chat
  - `.agents/skills/sakura-theme-assets/SKILL.md` — Cozy dark sakura tokens, `ffmpeg` asset optimization, contrast checks
