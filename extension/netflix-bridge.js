(() => {
  'use strict';

  if (window.__sameCouchNetflixBridge) return;
  window.__sameCouchNetflixBridge = true;

  const BRIDGE_SOURCE = 'same-couch-netflix-bridge';
  const NETFLIX_ORIGIN = 'https://www.netflix.com';

  function getNetflixPlayer() {
    try {
      const api = window.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer;
      if (!api) return null;
      const ids = api.getAllPlayerSessionIds?.() || [];
      const watchId = ids.find((id) => String(id).startsWith('watch-')) || ids.at(-1);
      return watchId ? api.getVideoPlayerBySessionId(watchId) || null : null;
    } catch {
      return null;
    }
  }

  window.addEventListener('message', (event) => {
    if (event.origin !== NETFLIX_ORIGIN) return;
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.source !== BRIDGE_SOURCE || data.type !== 'apply') return;

    const payload = data.payload && typeof data.payload === 'object' ? data.payload : {};
    const action = payload.action;
    const time = Number(payload.time);
    const shouldSeek = Boolean(payload.shouldSeek);

    const player = getNetflixPlayer();
    const video = document.querySelector('video');

    if (shouldSeek && Number.isFinite(time) && time >= 0) {
      try {
        if (player && typeof player.seek === 'function') {
          player.seek(Math.round(time * 1000));
        } else if (video) {
          video.currentTime = time;
        }
      } catch {
        // Ignore seek failure if player is transitioning.
      }
    }

    if (action === 'play') {
      try {
        if (player && typeof player.play === 'function') {
          player.play();
        } else if (video) {
          video.play()?.catch?.(() => {});
        }
      } catch {
        // Ignore play failure (e.g. autoplay policy before gesture).
      }
    } else if (action === 'pause') {
      try {
        if (player && typeof player.pause === 'function') {
          player.pause();
        } else if (video) {
          video.pause();
        }
      } catch {
        // Ignore pause failure if player is transitioning.
      }
    }
  });
})();
