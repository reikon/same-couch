---
name: mv3-plex-extension
description: >-
  Guides building and modifying the zero-build Manifest V3 Chrome extension for
  https://app.plex.tv/*, including CSP-safe iframe isolation, non-destructive
  Plex docking, Floating PiP drag/resize, Cinema Fullscreen, postMessage origin
  verification, and camera/mic permissions recovery. Use when authoring or
  debugging manifest.json, content.js, content.css, sidebar.html, or
  permissions.html.
---

# MV3 Plex Extension

Follow this procedure when creating or updating the Same Couch Chrome extension inside `extension/`.

## 1. Keep `manifest.json` Minimal & CSP-Safe

- Set `"manifest_version": 3`.
- Request minimal `"permissions": ["storage"]` — do not add `<all_urls>` or unneeded host permissions.
- Inject `content.js` and `content.css` only on `"matches": ["https://app.plex.tv/*"]` with `"run_at": "document_idle"`.
- Expose only runtime UI/media/vendor files in `"web_accessible_resources"` scoped strictly to `"matches": ["https://app.plex.tv/*"]`:
  - `sidebar.html`, `sidebar.css`, `sidebar.js`
  - `vendor/peerjs.min.js`
  - `assets/sakura-loop.mp4`, `assets/sakura-poster.jpg`
- Ensure zero inline `<script>` tags, zero inline event handlers (`onclick=`), and zero remote JS/CSS/font URLs in any extension HTML page.

## 2. Isolate UI & WebRTC Inside the Extension Iframe

- Guard `content.js` against double injection (`window.__sameCouchInjected`).
- Create a host root container appended to `document.body` holding:
  1. The `<iframe>` with `src = chrome.runtime.getURL('sidebar.html')` and `allow="camera; microphone; autoplay; clipboard-write"`.
  2. Host-side PiP chrome (drag bar + resize handle) rendered only in `pip` mode.
  3. Host-side Collapsed pill (`Cams & Chat`, status dot, unread badge) rendered only in `collapsed` mode.
- Never unmount the `<iframe>` when collapsing — hide it visually (`display: none` or off-flow hidden wrapper that keeps it alive in the DOM) so the WebRTC call stays active.

## 3. Non-Destructive Plex Docking & Layout Modes

- **Docked (`320px`):** Toggle a body class (`same-couch-docked`) in `content.css` that constrains Plex's root app container to `width: calc(100% - 320px) !important;` while docking the shell at `right: 0; top: 0; width: 320px; height: 100vh;`. Verify Plex's root selector (`#plex`) in DevTools and keep fallback overrides gentle and non-destructive.
- **Floating PiP:** Remove `same-couch-docked`, position the shell with `left/top/width/height` clamped to the viewport (default `320×440`, min `260×320`).
  - During `pointerdown` → `pointermove` drag or resize, apply a dragging class that sets `pointer-events: none` on the `<iframe>`, call `setPointerCapture` on the handle, and always clean up on `pointerup` and `pointercancel`.
- **Collapsed:** Remove `same-couch-docked`, hide the iframe container without destroying it, and display the bottom-right `Cams & Chat` pill.
- **Cinema Fullscreen:** Call `document.documentElement.requestFullscreen()` (never Plex's `<video>` element) so both Plex and Same Couch remain visible. Listen to `fullscreenchange` and broadcast updated state to the iframe (so pressing `Esc` stays in sync).

## 4. Validate Every `postMessage`

- Envelope format: `{ source: 'same-couch', type: 'same-couch:...', payload: {} }`.
- In `content.js`: verify `event.origin === new URL(chrome.runtime.getURL('')).origin` and `event.source === iframe.contentWindow`.
- In `sidebar.js`: verify `event.origin === 'https://app.plex.tv'` and `event.source === window.parent`.
- Never execute dynamic code or write untrusted strings with `innerHTML`.

## 5. Handle Cross-Origin Iframe Media Permissions

- Calling `getUserMedia()` inside an extension iframe embedded on `app.plex.tv` may throw `NotAllowedError` before permissions are granted to the extension origin.
- Provide `permissions.html` + `permissions.js`: when triggered, open it in a new tab (`chrome.tabs.create` or `window.open(chrome.runtime.getURL('permissions.html'), '_blank')`), call `getUserMedia`, stop the tracks immediately on success, write `permissionsGrantedAt` to `chrome.storage.local`, and let `sidebar.js` retry automatically on `chrome.storage.onChanged`.

## Verification Checklist

1. Load `same-couch/extension/` via `chrome://extensions` → **Developer mode** → **Load unpacked** with zero manifest errors.
2. Open `https://app.plex.tv` and inspect DevTools Console for zero CSP violations and zero `postMessage` origin warnings.
3. Switch **Docked → PiP → Collapsed → Docked** and verify Plex resizes cleanly to `calc(100% - 320px)` and returns to `100%` without broken scrollbars or clipped player controls.
4. Drag and resize PiP rapidly across the iframe boundary and confirm the gesture never drops; reload and verify `pipBounds` persists.
5. Toggle **Cinema Fullscreen**, verify both Plex and Same Couch remain visible, then press `Esc` and confirm the toggle UI syncs back.
6. Verify collapsing the sidebar keeps active audio/video connected and increments the unread pill badge on incoming messages.
