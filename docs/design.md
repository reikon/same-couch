# Design & Theme Guide — Same Couch (`same-couch`)

Cozy dark cinema couch meets twilight Minecraft sakura — unboxed editorial serif typography over a softly dimmed ambient pond loop.

## Visual Direction

Movie night should feel warm, calm, and intimate — never harsh, neon, or distracting beside a bright or dark film on Plex.

- Deep twilight plum-black surfaces (`#171117`, `#241a22`) blend smoothly into Plex's dark theater UI.
- Soft sakura blossom accents (`#e58bae`, `#f0a2c1`) give buttons, focus rings, active tiles, and own chat bubbles gentle warmth.
- Translucent rose-plum glass (`#633b4e`) and dusk lavender (`#30283d`) frame controls over the dimmed looping Minecraft sakura pond video.

## Design Tokens

### Core Palette

```css
:root {
  color-scheme: dark;

  /* Surfaces & Ink */
  --bg: #171117;
  --surface: #241a22;
  --text: #f8edf3;
  --muted: #c5aeba;

  /* Sakura Accents */
  --pink: #e58bae;
  --pink-deep: #f0a2c1;
  --pink-soft: #633b4e;
  --lav: #30283d;
  --danger-text: #f2a5b9;

  /* Semantic Couch Tokens */
  --glass-bg: color-mix(in srgb, var(--surface) 74%, transparent);
  --glass-primary: color-mix(in srgb, var(--pink-soft) 68%, transparent);
  --glass-border: rgb(240 162 193 / 24%);
  --glass-border-hover: rgb(240 162 193 / 58%);
  --glass-highlight: rgb(255 241 247 / 10%);
  --scrim-top: rgb(23 17 23 / 86%);
  --scrim-mid: rgb(23 17 23 / 78%);
  --scrim-bottom: rgb(23 17 23 / 90%);

  /* Connection Status */
  --status-connected: #8bd4a8;
  --status-connecting: #f2c98a;
  --status-offline: #c5aeba;
  --status-error: #f2a5b9;

  /* Typography & Radii */
  --font-ui: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
  --r-sm: 8px;
  --r-md: 12px;
  --r-pill: 999px;
}
```

## Ambient Sakura Background Layer

- **Source:** Optimized from a muted ambient Minecraft sakura pond loop video and matching poster frame.
- **Target extension assets:**
  - `extension/assets/sakura-loop.mp4` — downscaled for a `320px`-wide sidebar (e.g. `480px` wide or `640px` for crisp Retina, muted, 15–24 fps, `< 1.5 MB`).
  - `extension/assets/sakura-poster.jpg` — compressed still frame used while loading and when reduced motion or static mode is active.
- **Layering:**
  1. `<video class="bg-video" autoplay muted loop playsinline poster="assets/sakura-poster.jpg">` (`object-fit: cover; object-position: 50% 50%`).
  2. `.bg-scrim` overlay gradient (`linear-gradient(180deg, var(--scrim-top), var(--scrim-mid) 45%, var(--scrim-bottom))`) plus a subtle plum radial vignette so foreground text meets ≥ 4.5:1 contrast even over the bright pond water.
- **Background modes (user toggleable):**
  - `animated`: Plays the looping video behind the scrim.
  - `static`: Shows `sakura-poster.jpg` behind the scrim (default automatic override for `prefers-reduced-motion: reduce`).
  - `solid`: Hides media entirely and uses pure `--bg` (`#171117`) for distraction-free dark movies.

## Component Specs

### Header Bar
- Compact single row (`40px`–`44px` tall), frosted dark glass bottom divider (`1px solid var(--glass-border)`).
- Left: small sakura dot/mark + **Same Couch** label + connection status pill (`Idle` / `Connecting` / `Connected` / `Issue`).
- Right: icon buttons for background mode toggle, mode switch (Docked ↔ PiP), Cinema Fullscreen toggle, and Collapse (`Cams & Chat` pill).

### Webcam Tiles (Top Section)
- Vertical 2-tile stack in Docked mode (`aspect-ratio: 16 / 9` or `16 / 10`, rounded `--r-md`, subtle `1px solid var(--glass-border)` frame).
- **Remote tile:** Full crisp view with partner name chip (bottom-left) and mute/cam-off overlay badges when disabled. When not connected, shows a cozy empty state inviting the partner with the current room code and one-click copy.
- **Local tile:** Mirrored (`transform: scaleX(-1)`), warm `rgb(240 162 193 / 36%)` subtle ring when mic is active; swaps to a clean avatar/camera-off card when video is toggled off.
- Compact control strip below the tiles:
  - Mic toggle (icon + active/muted styling with `--danger-text` when muted)
  - Camera toggle (icon + active/off styling)
  - Room / Leave button

### Room Join State
- Clean centered card over the dimmed sakura glass surface before joining a room:
  - Optional display name input (`You` fallback)
  - Shared room code input (monospace subtle tracking, paste-friendly)
  - Primary glass button (`Join Couch`) styled after `components/button.module.css` (`--pink-soft` frosted fill, `1px solid rgb(240 162 193 / 31%)`, inner top highlight)

### Live Chat Thread (Bottom Section)
- Flex-grow scrollable feed (`overflow-y: auto`) above a sticky composer (`input` + `Send` icon button).
- Message bubbles:
  - **Self:** Soft rose-plum tint (`color-mix(in srgb, var(--pink-soft) 72%, transparent)`), `1px solid rgb(240 162 193 / 28%)`, aligned right.
  - **Partner:** Dusk lavender tint (`color-mix(in srgb, var(--lav) 78%, transparent)`), `1px solid rgb(197 174 186 / 18%)`, aligned left.
  - **System notices** (joined/left/reconnected): centered tiny muted pills in `--muted`.
- Timestamps rendered softly in `--muted` (`0.6875rem`).
- Always render message text with `textContent` to prevent XSS.

### Collapsed Floating Pill (`Cams & Chat`)
- Rendered in `content.js` on the bottom-right (safe margin `16px`).
- Glass plum pill (`--bg` at 88% alpha + `backdrop-filter: blur(12px)` + `1px solid var(--glass-border)`), status dot, label `Cams & Chat`, and optional sakura unread count badge (`--pink-deep` pill with dark `#171117` text).

## Layout Dimensions & Responsive Behavior

| Mode | Dimensions | Behavior |
| --- | --- | --- |
| Docked Sidebar | `320px` wide × `100vh` | Right-docked; Plex root set to `calc(100% - 320px)` |
| Floating PiP | Default `320px × 440px`, min `260px × 320px` | Draggable top handle + bottom-right/corner resize handle; clamped inside viewport |
| Collapsed | Auto-width pill (~`140px × 38px`) | Bottom-right floating trigger; iframe stays mounted (hidden) so WebRTC stays live |
| Cinema Fullscreen | Orthogonal flag | Fullscreen on `document.documentElement`; keeps both Plex and active couch mode visible |

## Accessibility & Motion

- **Focus rings:** `2px solid var(--pink-deep); outline-offset: 2px;` on every interactive button, input, and handle (`:focus-visible`).
- **Reduced motion:** Under `@media (prefers-reduced-motion: reduce)`, disable CSS transitions/animations and hide `.bg-video` in favor of `sakura-poster.jpg`.
- **Keyboard ergonomics:** `Enter` sends chat message (`Shift+Enter` ignored or newline if textarea), `Escape` closes inline popover/room-settings, clear `aria-label` and `aria-pressed` on mic/cam/fullscreen/bg toggles.
- **No external fonts:** Use the system UI stack so zero remote requests are made under MV3 CSP.
