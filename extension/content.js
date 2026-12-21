(() => {
  'use strict';

  if (window.__sameCouchInjected) return;
  window.__sameCouchInjected = true;

  const MESSAGE_SOURCE = 'same-couch';
  const BRIDGE_SOURCE = 'same-couch-netflix-bridge';
  const NETFLIX_ORIGIN = 'https://www.netflix.com';
  const SITE = window.location.origin === NETFLIX_ORIGIN ? 'netflix' : 'plex';
  const VALID_MODES = ['docked', 'pip', 'collapsed'];
  const DEFAULT_PIP_BOUNDS = { x: 24, y: 24, width: 320, height: 440 };
  const MIN_PIP_SIZE = { width: 260, height: 320 };
  const EXTENSION_URL = chrome.runtime.getURL('sidebar.html');
  const EXTENSION_ORIGIN = new URL(EXTENSION_URL).origin;

  document.documentElement.setAttribute('data-same-couch-site', SITE);

  const state = {
    mode: 'docked',
    lastOpenMode: 'docked',
    pipBounds: { ...DEFAULT_PIP_BOUNDS },
    cinemaFullscreen: false,
    callStatus: 'idle',
    unreadCount: 0,
    watchId: '',
    watchUrl: '',
    syncEnabled: true,
  };

  let iframeReady = false;
  let saveTimer = null;
  let fsPromptTimer = null;
  let suppressLocalUntil = 0;
  let boundVideo = null;
  let lastWatchedHref = '';
  let syncCheckTimer = null;

  function clampPipBounds(bounds, viewport, margin = 8) {
    const vw = Math.max(1, Number(viewport?.width) || window.innerWidth || 1280);
    const vh = Math.max(1, Number(viewport?.height) || window.innerHeight || 720);
    const m = Math.max(0, margin);

    const maxW = Math.max(MIN_PIP_SIZE.width, vw - m * 2);
    const maxH = Math.max(MIN_PIP_SIZE.height, vh - m * 2);

    const rawW = Number(bounds?.width);
    const rawH = Number(bounds?.height);
    const width = Math.round(
      Math.min(
        Math.max(Number.isFinite(rawW) ? rawW : DEFAULT_PIP_BOUNDS.width, MIN_PIP_SIZE.width),
        maxW
      )
    );
    const height = Math.round(
      Math.min(
        Math.max(Number.isFinite(rawH) ? rawH : DEFAULT_PIP_BOUNDS.height, MIN_PIP_SIZE.height),
        maxH
      )
    );

    const maxX = Math.max(m, vw - width - m);
    const maxY = Math.max(m, vh - height - m);

    const rawX = Number(bounds?.x);
    const rawY = Number(bounds?.y);
    const x = Math.round(Math.min(Math.max(Number.isFinite(rawX) ? rawX : maxX, m), maxX));
    const y = Math.round(Math.min(Math.max(Number.isFinite(rawY) ? rawY : maxY, m), maxY));

    return { x, y, width, height };
  }

  function defaultCornerBounds() {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    return clampPipBounds(
      {
        x: vw - DEFAULT_PIP_BOUNDS.width - 24,
        y: vh - DEFAULT_PIP_BOUNDS.height - 24,
        width: DEFAULT_PIP_BOUNDS.width,
        height: DEFAULT_PIP_BOUNDS.height,
      },
      { width: vw, height: vh }
    );
  }

  function createSvgButton(label, pathD, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'same-couch-host-btn';
    btn.title = label;
    btn.setAttribute('aria-label', label);

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', pathD);
    svg.appendChild(path);
    btn.appendChild(svg);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  // Build host DOM shell
  const root = document.createElement('aside');
  root.id = 'same-couch-root';
  root.setAttribute('data-mode', state.mode);
  root.setAttribute('aria-label', 'Same Couch overlay');

  const pipBar = document.createElement('div');
  pipBar.id = 'same-couch-pip-bar';
  pipBar.setAttribute('title', 'Drag to move');

  const gripLabel = document.createElement('span');
  gripLabel.className = 'same-couch-pip-grip';
  const dots = document.createElement('span');
  dots.className = 'same-couch-pip-dots';
  const titleText = document.createElement('span');
  titleText.textContent = 'Same Couch';
  gripLabel.append(dots, titleText);

  const pipActions = document.createElement('div');
  pipActions.className = 'same-couch-pip-actions';
  pipActions.append(
    createSvgButton('Dock sidebar', 'M2 3h12v10H2zM10 3v10', () => setMode('docked')),
    createSvgButton('Toggle Cinema Fullscreen', 'M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4', () =>
      toggleCinemaFullscreen()
    ),
    createSvgButton('Collapse', 'M3 8h10', () => setMode('collapsed'))
  );
  pipBar.append(gripLabel, pipActions);

  const iframe = document.createElement('iframe');
  iframe.id = 'same-couch-iframe';
  iframe.src = EXTENSION_URL;
  iframe.title = 'Same Couch webcam and chat';
  iframe.setAttribute('allow', 'camera; microphone; autoplay; clipboard-write');
  iframe.setAttribute('allowfullscreen', 'true');

  const resizeHandle = document.createElement('div');
  resizeHandle.id = 'same-couch-resize-handle';
  resizeHandle.setAttribute('role', 'separator');
  resizeHandle.setAttribute('aria-label', 'Resize Floating PiP window');

  root.append(pipBar, iframe, resizeHandle);

  // Collapsed floating pill
  const pill = document.createElement('button');
  pill.id = 'same-couch-pill';
  pill.type = 'button';
  pill.setAttribute('data-visible', 'false');
  pill.setAttribute('data-status', state.callStatus);
  pill.setAttribute('aria-label', 'Open Same Couch cams and chat');

  const pillDot = document.createElement('span');
  pillDot.id = 'same-couch-pill-dot';
  pillDot.setAttribute('aria-hidden', 'true');

  const pillLabel = document.createElement('span');
  pillLabel.textContent = 'Cams & Chat';

  const pillBadge = document.createElement('span');
  pillBadge.id = 'same-couch-pill-badge';
  pillBadge.hidden = true;
  pillBadge.textContent = '0';

  pill.append(pillDot, pillLabel, pillBadge);
  pill.addEventListener('click', () => {
    setMode(state.lastOpenMode === 'pip' ? 'pip' : 'docked');
  });

  // Fallback pill when cross-origin iframe postMessage lacks user activation for fullscreen
  const fsPrompt = document.createElement('button');
  fsPrompt.id = 'same-couch-fs-prompt';
  fsPrompt.type = 'button';
  fsPrompt.setAttribute('data-visible', 'false');
  fsPrompt.setAttribute('data-mode', state.mode);
  fsPrompt.textContent = 'Click to enter Cinema Fullscreen';
  fsPrompt.addEventListener('click', () => {
    hideFsPrompt();
    toggleCinemaFullscreen();
  });

  function mount() {
    if (!document.body) return;
    if (!document.getElementById('same-couch-root')) {
      document.body.appendChild(root);
    }
    if (!document.getElementById('same-couch-pill')) {
      document.body.appendChild(pill);
    }
    if (!document.getElementById('same-couch-fs-prompt')) {
      document.body.appendChild(fsPrompt);
    }
  }

  function postToIframe(type, payload = {}) {
    if (!iframeReady || !iframe.contentWindow) return;
    iframe.contentWindow.postMessage({ source: MESSAGE_SOURCE, type, payload }, EXTENSION_ORIGIN);
  }

  function readNetflixWatch() {
    if (SITE !== 'netflix') return { watchId: '', watchUrl: '' };
    const match = window.location.pathname.match(/^\/watch\/(\d{1,20})(?:\/|$)/);
    const watchId = match ? match[1] : '';
    return {
      watchId,
      watchUrl: watchId ? `${NETFLIX_ORIGIN}/watch/${watchId}` : '',
    };
  }

  function hostStatePayload() {
    return {
      mode: state.mode,
      cinemaFullscreen: state.cinemaFullscreen,
      site: SITE,
      watchId: state.watchId,
      watchUrl: state.watchUrl,
    };
  }

  function syncHostState() {
    postToIframe('same-couch:host-state', hostStatePayload());
  }

  function shouldSeekForSync(localTime, targetTime, action) {
    if (!Number.isFinite(localTime) || !Number.isFinite(targetTime)) return false;
    if (localTime < 0 || targetTime < 0) return false;
    const drift = Math.abs(localTime - targetTime);
    if (action === 'seek') return drift > 1.0;
    if (action === 'play' || action === 'pause') return drift > 1.5;
    if (action === 'sync-check') return drift > 3.0;
    return false;
  }

  function emitLocalPlayback(action) {
    if (SITE !== 'netflix' || !state.syncEnabled || !state.watchId) return;
    if (Date.now() < suppressLocalUntil) return;
    if (!boundVideo || !Number.isFinite(boundVideo.currentTime)) return;
    postToIframe('same-couch:playback-event', {
      action,
      time: boundVideo.currentTime,
      watchId: state.watchId,
    });
  }

  function onVideoPlay() {
    emitLocalPlayback('play');
  }

  function onVideoPause() {
    emitLocalPlayback('pause');
  }

  function onVideoSeeked() {
    emitLocalPlayback('seek');
  }

  function bindNetflixVideo() {
    if (SITE !== 'netflix') return;
    const video = document.querySelector('video');
    if (video === boundVideo) return;

    if (boundVideo) {
      boundVideo.removeEventListener('play', onVideoPlay);
      boundVideo.removeEventListener('pause', onVideoPause);
      boundVideo.removeEventListener('seeked', onVideoSeeked);
      boundVideo = null;
    }

    if (video) {
      boundVideo = video;
      boundVideo.addEventListener('play', onVideoPlay);
      boundVideo.addEventListener('pause', onVideoPause);
      boundVideo.addEventListener('seeked', onVideoSeeked);
    }
  }

  function checkNetflixLocation() {
    if (SITE !== 'netflix') return;
    const href = window.location.href;
    if (href === lastWatchedHref) return;
    lastWatchedHref = href;
    const next = readNetflixWatch();
    if (next.watchId !== state.watchId || next.watchUrl !== state.watchUrl) {
      state.watchId = next.watchId;
      state.watchUrl = next.watchUrl;
      syncHostState();
    }
    bindNetflixVideo();
  }

  function applyRemotePlayback(payload) {
    if (SITE !== 'netflix' || !state.syncEnabled) return;
    const action = payload.action;
    const time = Number(payload.time);
    const remoteWatchId = typeof payload.watchId === 'string' ? payload.watchId : '';
    if (!['play', 'pause', 'seek', 'sync-check'].includes(action)) return;
    if (!Number.isFinite(time) || time < 0) return;

    if (remoteWatchId && state.watchId && remoteWatchId !== state.watchId) {
      postToIframe('same-couch:playback-mismatch', { remoteWatchId, localWatchId: state.watchId });
      return;
    }

    bindNetflixVideo();
    const localTime = boundVideo && Number.isFinite(boundVideo.currentTime) ? boundVideo.currentTime : time;
    const shouldSeek = shouldSeekForSync(localTime, time, action);
    const shouldPlayPause =
      (action === 'play' && (!boundVideo || boundVideo.paused)) ||
      (action === 'pause' && (!boundVideo || !boundVideo.paused));

    if (!shouldSeek && !shouldPlayPause) return;

    suppressLocalUntil = Date.now() + 1200;
    window.postMessage(
      {
        source: BRIDGE_SOURCE,
        type: 'apply',
        payload: { action, time, shouldSeek },
      },
      NETFLIX_ORIGIN
    );
  }

  function startNetflixWatchers() {
    if (SITE !== 'netflix') return;
    checkNetflixLocation();
    const observer = new MutationObserver(() => {
      bindNetflixVideo();
      checkNetflixLocation();
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('popstate', checkNetflixLocation);
    syncCheckTimer = setInterval(() => {
      checkNetflixLocation();
      if (state.syncEnabled && state.watchId && boundVideo && !boundVideo.paused) {
        emitLocalPlayback('sync-check');
      }
    }, 10000);
    window.addEventListener('beforeunload', () => {
      observer.disconnect();
      if (syncCheckTimer) clearInterval(syncCheckTimer);
    });
  }

  function notifyPlexResize() {
    window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
  }

  function applyPipBounds(bounds) {
    const clamped = clampPipBounds(bounds, {
      width: window.innerWidth,
      height: window.innerHeight,
    });
    state.pipBounds = clamped;
    if (state.mode === 'pip') {
      root.style.left = `${clamped.x}px`;
      root.style.top = `${clamped.y}px`;
      root.style.right = 'auto';
      root.style.width = `${clamped.width}px`;
      root.style.height = `${clamped.height}px`;
    }
  }

  function clearInlineBounds() {
    root.style.left = '';
    root.style.top = '';
    root.style.right = '';
    root.style.width = '';
    root.style.height = '';
  }

  function updatePillUi() {
    pill.setAttribute('data-visible', String(state.mode === 'collapsed'));
    pill.setAttribute('data-status', state.callStatus);
    if (state.unreadCount > 0) {
      pillBadge.hidden = false;
      pillBadge.textContent = state.unreadCount > 99 ? '99+' : String(state.unreadCount);
    } else {
      pillBadge.hidden = true;
      pillBadge.textContent = '0';
    }
  }

  function persist(partial) {
    try {
      chrome.storage?.local?.set(partial);
    } catch {
      // Ignore storage errors if extension context was invalidated during reload.
    }
  }

  function scheduleSaveBounds() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      persist({ pipBounds: state.pipBounds });
      saveTimer = null;
    }, 150);
  }

  function setMode(nextMode, { persistChange = true } = {}) {
    if (!VALID_MODES.includes(nextMode)) return;
    const prevMode = state.mode;
    if (nextMode !== 'collapsed') {
      state.lastOpenMode = nextMode;
      state.unreadCount = 0;
    }
    state.mode = nextMode;

    root.setAttribute('data-mode', nextMode);
    fsPrompt.setAttribute('data-mode', nextMode);

    if (nextMode === 'docked') {
      document.documentElement.classList.add('same-couch-docked');
      clearInlineBounds();
    } else if (nextMode === 'pip') {
      document.documentElement.classList.remove('same-couch-docked');
      applyPipBounds(state.pipBounds);
    } else {
      document.documentElement.classList.remove('same-couch-docked');
      clearInlineBounds();
    }

    updatePillUi();
    if (persistChange) {
      persist({ mode: nextMode });
    }
    if (prevMode === 'docked' || nextMode === 'docked') {
      notifyPlexResize();
    }
    syncHostState();
  }

  function showFsPrompt() {
    fsPrompt.setAttribute('data-visible', 'true');
    if (fsPromptTimer) clearTimeout(fsPromptTimer);
    fsPromptTimer = setTimeout(hideFsPrompt, 8000);
  }

  function hideFsPrompt() {
    fsPrompt.setAttribute('data-visible', 'false');
    if (fsPromptTimer) {
      clearTimeout(fsPromptTimer);
      fsPromptTimer = null;
    }
  }

  async function toggleCinemaFullscreen() {
    try {
      if (document.fullscreenElement === document.documentElement) {
        await document.exitFullscreen();
        hideFsPrompt();
      } else {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        }
        await document.documentElement.requestFullscreen();
        hideFsPrompt();
      }
    } catch {
      // Cross-origin postMessage calls may lack transient user activation in Chrome.
      showFsPrompt();
    }
  }

  document.addEventListener('fullscreenchange', () => {
    state.cinemaFullscreen = document.fullscreenElement === document.documentElement;
    if (state.cinemaFullscreen) hideFsPrompt();
    syncHostState();
  });

  window.addEventListener('keydown', (event) => {
    if (event.altKey && event.shiftKey && event.code === 'KeyF') {
      event.preventDefault();
      toggleCinemaFullscreen();
    }
  });

  // PiP drag gesture
  let interaction = null;

  function beginInteraction(kind, event) {
    if (state.mode !== 'pip' || event.button !== 0) return;
    if (event.target.closest('.same-couch-host-btn')) return;

    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture?.(event.pointerId);
    root.classList.add('same-couch-interacting');

    interaction = {
      kind,
      pointerId: event.pointerId,
      target,
      startX: event.clientX,
      startY: event.clientY,
      startBounds: { ...state.pipBounds },
    };
  }

  function moveInteraction(event) {
    if (!interaction || event.pointerId !== interaction.pointerId) return;
    const dx = event.clientX - interaction.startX;
    const dy = event.clientY - interaction.startY;
    if (interaction.kind === 'drag') {
      applyPipBounds({
        ...interaction.startBounds,
        x: interaction.startBounds.x + dx,
        y: interaction.startBounds.y + dy,
      });
    } else {
      applyPipBounds({
        ...interaction.startBounds,
        width: interaction.startBounds.width + dx,
        height: interaction.startBounds.height + dy,
      });
    }
  }

  function endInteraction(event) {
    if (!interaction || event.pointerId !== interaction.pointerId) return;
    try {
      interaction.target.releasePointerCapture?.(interaction.pointerId);
    } catch {
      // Capture may already be released.
    }
    root.classList.remove('same-couch-interacting');
    interaction = null;
    scheduleSaveBounds();
  }

  pipBar.addEventListener('pointerdown', (e) => beginInteraction('drag', e));
  pipBar.addEventListener('pointermove', moveInteraction);
  pipBar.addEventListener('pointerup', endInteraction);
  pipBar.addEventListener('pointercancel', endInteraction);

  resizeHandle.addEventListener('pointerdown', (e) => beginInteraction('resize', e));
  resizeHandle.addEventListener('pointermove', moveInteraction);
  resizeHandle.addEventListener('pointerup', endInteraction);
  resizeHandle.addEventListener('pointercancel', endInteraction);

  window.addEventListener('resize', () => {
    if (state.mode === 'pip') {
      applyPipBounds(state.pipBounds);
    }
  });

  // Strict origin-checked postMessage bridge
  window.addEventListener('message', (event) => {
    if (event.origin !== EXTENSION_ORIGIN) return;
    if (event.source !== iframe.contentWindow) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.source !== MESSAGE_SOURCE) return;
    const payload = data.payload && typeof data.payload === 'object' ? data.payload : {};

    switch (data.type) {
      case 'same-couch:ready':
        iframeReady = true;
        postToIframe('same-couch:init', hostStatePayload());
        break;
      case 'same-couch:set-sync':
        state.syncEnabled = Boolean(payload.enabled);
        break;
      case 'same-couch:apply-playback':
        applyRemotePlayback(payload);
        break;
      case 'same-couch:set-mode':
        if (VALID_MODES.includes(payload.mode)) {
          setMode(payload.mode);
        }
        break;
      case 'same-couch:toggle-fullscreen':
        toggleCinemaFullscreen();
        break;
      case 'same-couch:unread':
        if (state.mode === 'collapsed') {
          const count = Number(payload.count);
          state.unreadCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
          updatePillUi();
        }
        break;
      case 'same-couch:call-status': {
        const status = payload.status;
        if (['idle', 'connecting', 'connected', 'error'].includes(status)) {
          state.callStatus = status;
          updatePillUi();
        }
        break;
      }
      default:
        break;
    }
  });

  // Toggle sidebar when the Chrome toolbar icon is clicked on a Plex tab
  try {
    chrome.runtime?.onMessage?.addListener((message, _sender, sendResponse) => {
      if (message?.source !== MESSAGE_SOURCE || message?.type !== 'same-couch:action-click') {
        return false;
      }
      if (state.mode === 'collapsed') {
        setMode(state.lastOpenMode === 'pip' ? 'pip' : 'docked');
      } else {
        setMode('collapsed');
      }
      sendResponse({ ok: true });
      return false;
    });
  } catch {
    // Ignore if runtime messaging is unavailable.
  }

  // Restore persisted layout & mount
  mount();
  startNetflixWatchers();
  state.pipBounds = defaultCornerBounds();

  try {
    chrome.storage?.local?.get(['mode', 'pipBounds'], (stored) => {
      if (stored?.pipBounds && typeof stored.pipBounds === 'object') {
        state.pipBounds = clampPipBounds(stored.pipBounds, {
          width: window.innerWidth,
          height: window.innerHeight,
        });
      }
      const initialMode = VALID_MODES.includes(stored?.mode) ? stored.mode : 'docked';
      setMode(initialMode, { persistChange: false });
    });
  } catch {
    setMode('docked', { persistChange: false });
  }
})();
