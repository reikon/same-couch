---
name: sakura-theme-assets
description: >-
  Guides applying the Cozy Dark Minecraft Sakura visual theme tokens from
  docs/design.md and optimizing the ambient sakura loop video and poster from
  the sibling reference project. Use when styling sidebar.css or content.css,
  preparing extension/assets/ media, or checking contrast and reduced-motion
  support.
---

# Sakura Theme & Assets

Follow this procedure when styling Same Couch or preparing ambient background media for `extension/assets/`.

## 1. Use the Canonical Tokens

- Copy and adhere to the CSS custom properties in `docs/design.md`:
  - `--bg: #171117`, `--surface: #241a22`
  - `--text: #f8edf3`, `--muted: #c5aeba`
  - `--pink: #e58bae`, `--pink-deep: #f0a2c1`, `--pink-soft: #633b4e`, `--lav: #30283d`
  - `--danger-text: #f2a5b9`
- Match the frosted rose-plum glass button language from `components/button.module.css` (`backdrop-filter: blur(10px) saturate(120%)`, `1px solid rgb(240 162 193 / 24–31%)`, subtle inner top highlight).
- Use only the system UI and monospace font stacks — never link Google Fonts under MV3 CSP.

## 2. Optimize Ambient Background Media (Do Not Copy Raw Files)

Provide a muted ambient sakura source loop and poster frame:
- `<source-sakura-loop.mp4>`
- `<source-poster.jpg>`

Because raw ambient MP4s can be several megabytes and the docked sidebar is `320px` wide, optimize down to **`< 1.5 MB`** before placing in `extension/assets/`:

```bash
# Sidebar-sized muted loop (640px wide for crisp Retina, 20fps, no audio)
ffmpeg -y -i <source-sakura-loop.mp4> \
  -an -vf "scale=640:-2,fps=20" \
  -c:v libx264 -preset slow -crf 30 -pix_fmt yuv420p -movflags +faststart \
  extension/assets/sakura-loop.mp4

# Matching poster frame
ffmpeg -y -i extension/assets/sakura-loop.mp4 \
  -frames:v 1 -q:v 4 \
  extension/assets/sakura-poster.jpg
```

Verify file sizes with `ls -lh extension/assets/` and lower `-vf` width or raise `-crf` slightly if `sakura-loop.mp4` exceeds `1.5 MB`.

## 3. Layer the Background Safely Behind a Twilight Scrim

- Render the `<video>` layer with `autoplay muted loop playsinline poster="assets/sakura-poster.jpg"`, `object-fit: cover`, and `pointer-events: none`.
- Always sit a dark plum scrim gradient directly above the media (`--scrim-top: rgb(23 17 23 / 86%)`, `--scrim-mid: rgb(23 17 23 / 78%)`, `--scrim-bottom: rgb(23 17 23 / 90%)`) so the bright sunlit pond reflection never reduces text legibility.
- Avoid applying heavy continuous blur filters directly over animated video if it spikes GPU usage while Plex is decoding video; prefer static scrim + subtle card-level `backdrop-filter`.

## 4. Accessibility & Comfort Checks

- Implement all three user-toggleable background modes (`animated`, `static`, `solid`) persisted in `chrome.storage.local`.
- Under `@media (prefers-reduced-motion: reduce)`, pause/hide `.bg-video` automatically, display `sakura-poster.jpg`, and disable non-essential transitions.
- Verify body text (`--text` / `--muted`) reads clearly over the scrim (aim for ≥ 4.5:1 contrast) and every interactive control shows `outline: 2px solid var(--pink-deep); outline-offset: 2px;` on `:focus-visible`.
- Check that the sidebar feels calm next to a dark Plex movie frame (not glowing or competing for peripheral vision).
