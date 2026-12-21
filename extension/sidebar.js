import {
  ALLOWED_REACTIONS,
  PLEX_ORIGIN,
  VALID_BG_MODES,
  createEnvelope,
  generateCozyRoomCode,
  isAllowedHostOrigin,
  isEmojiOnly,
  isValidMessage,
  normalizeRoomCode,
  parseRichSegments,
} from './js/protocol.js';
import { createRoomClient } from './js/rtc.js';

const MAX_CHAT_ITEMS = 200;
const GROUP_WINDOW_MS = 3 * 60 * 1000;
const BG_LABELS = {
  animated: 'Animated',
  static: 'Static',
  solid: 'Solid dark',
};

const el = {
  bgVideo: document.getElementById('bg-video'),
  heartBurstLayer: document.getElementById('heart-burst-layer'),
  statusText: document.getElementById('status-text'),
  btnBgMode: document.getElementById('btn-bg-mode'),
  btnLayoutMode: document.getElementById('btn-layout-mode'),
  btnFullscreen: document.getElementById('btn-fullscreen'),
  btnCollapse: document.getElementById('btn-collapse'),
  permissionBanner: document.getElementById('permission-banner'),
  btnOpenPermissions: document.getElementById('btn-open-permissions'),
  btnRetryMedia: document.getElementById('btn-retry-media'),
  btnChatOnly: document.getElementById('btn-chat-only'),
  errorBanner: document.getElementById('error-banner'),
  joinView: document.getElementById('join-view'),
  joinForm: document.getElementById('join-form'),
  inputName: document.getElementById('input-name'),
  inputRoom: document.getElementById('input-room'),
  btnRandomRoom: document.getElementById('btn-random-room'),
  btnJoin: document.getElementById('btn-join'),
  roomView: document.getElementById('room-view'),
  roomCodeDisplay: document.getElementById('room-code-display'),
  btnShareWatch: document.getElementById('btn-share-watch'),
  shareSep: document.getElementById('share-sep'),
  btnCopyRoom: document.getElementById('btn-copy-room'),
  btnLeave: document.getElementById('btn-leave'),
  remoteTile: document.querySelector('.tile-remote'),
  remoteVideo: document.getElementById('remote-video'),
  remotePlaceholderTitle: document.getElementById('remote-placeholder-title'),
  remotePlaceholderSub: document.getElementById('remote-placeholder-sub'),
  remoteLabel: document.getElementById('remote-label'),
  remoteMicBadge: document.getElementById('remote-mic-badge'),
  remoteCamBadge: document.getElementById('remote-cam-badge'),
  localTile: document.querySelector('.tile-local'),
  localVideo: document.getElementById('local-video'),
  localPlaceholderTitle: document.getElementById('local-placeholder-title'),
  localLabel: document.getElementById('local-label'),
  localMicBadge: document.getElementById('local-mic-badge'),
  btnMic: document.getElementById('btn-mic'),
  btnCam: document.getElementById('btn-cam'),
  btnSync: document.getElementById('btn-sync'),
  btnReconnect: document.getElementById('btn-reconnect'),
  chatLog: document.getElementById('chat-log'),
  typingIndicator: document.getElementById('typing-indicator'),
  typingText: document.getElementById('typing-text'),
  chatForm: document.getElementById('chat-form'),
  chatInput: document.getElementById('chat-input'),
  btnBurst: document.getElementById('btn-burst'),
};

const messageStore = new Map();
let lastMessageMeta = null;

const appState = {
  hostMode: 'docked',
  hostSite: 'plex',
  watchId: '',
  watchUrl: '',
  syncEnabled: true,
  lastMismatchKey: '',
  lastSyncNoticeTs: 0,
  cinemaFullscreen: false,
  bgMode: 'animated',
  unreadCount: 0,
  lastRoomCode: '',
  lastDisplayName: 'You',
  partnerName: 'Partner',
  partnerHasVideo: false,
  partnerConnected: false,
  pendingPermissionJoin: false,
  typingTimer: null,
  localTypingTimer: null,
  isLocalTyping: false,
};

function resolveHostOrigin() {
  const ancestor = window.location.ancestorOrigins?.[0];
  if (isAllowedHostOrigin(ancestor)) return ancestor;
  if (document.referrer) {
    try {
      const refOrigin = new URL(document.referrer).origin;
      if (isAllowedHostOrigin(refOrigin)) return refOrigin;
    } catch {
      // Fall back to default Plex origin.
    }
  }
  return PLEX_ORIGIN;
}

const HOST_ORIGIN = resolveHostOrigin();
const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

function postToHost(type, payload = {}) {
  if (window.parent && window.parent !== window) {
    window.parent.postMessage(createEnvelope(type, payload), HOST_ORIGIN);
  }
}

function saveStorage(partial) {
  try {
    chrome.storage?.local?.set(partial);
  } catch {
    // Ignore when opened outside extension runtime.
  }
}

function showError(message) {
  if (!message) {
    el.errorBanner.hidden = true;
    el.errorBanner.textContent = '';
    return;
  }
  el.errorBanner.textContent = message;
  el.errorBanner.hidden = false;
}

function showPermissionBanner(show) {
  el.permissionBanner.hidden = !show;
}

function applyBgMode(mode) {
  const safeMode = VALID_BG_MODES.includes(mode) ? mode : 'animated';
  appState.bgMode = safeMode;
  document.body.setAttribute('data-bg-mode', safeMode);

  const label = BG_LABELS[safeMode];
  el.btnBgMode.title = `Background: ${label} (click to change)`;
  el.btnBgMode.setAttribute('aria-label', `Background mode: ${label}. Click to cycle.`);

  const shouldPlay = safeMode === 'animated' && !reducedMotionQuery.matches;
  if (shouldPlay) {
    el.bgVideo.play().catch(() => {
      // Autoplay might be blocked before interaction; poster remains visible.
    });
  } else {
    el.bgVideo.pause();
  }
}

function updateHostModeUi() {
  const isPip = appState.hostMode === 'pip';
  el.btnLayoutMode.title = isPip ? 'Dock sidebar' : 'Switch to Floating PiP';
  el.btnLayoutMode.setAttribute('aria-label', isPip ? 'Dock sidebar' : 'Switch to Floating PiP');
  el.btnLayoutMode.setAttribute('aria-pressed', String(isPip));

  el.btnFullscreen.setAttribute('aria-pressed', String(appState.cinemaFullscreen));
  el.btnFullscreen.title = appState.cinemaFullscreen
    ? 'Exit Cinema Fullscreen'
    : 'Toggle Cinema Fullscreen';

  const isNetflix = appState.hostSite === 'netflix';
  el.btnSync.hidden = !isNetflix;
  el.btnSync.setAttribute('aria-pressed', String(appState.syncEnabled));
  el.btnSync.title = appState.syncEnabled ? 'Playback sync on' : 'Playback sync off';
  const syncText = el.btnSync.querySelector('.control-text');
  if (syncText) syncText.textContent = appState.syncEnabled ? 'Sync on' : 'Sync off';

  const canShareWatch = isNetflix && Boolean(appState.watchUrl);
  el.btnShareWatch.hidden = !canShareWatch;
  el.shareSep.hidden = !canShareWatch;
}

function formatPlaybackClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function setStatusUi(status, detail = '') {
  const normalized = ['idle', 'waiting', 'connecting', 'connected', 'error'].includes(status)
    ? status
    : 'idle';
  const labels = {
    idle: '',
    waiting: 'waiting…',
    connecting: 'connecting…',
    connected: 'together',
    error: 'issue',
  };
  el.statusText.setAttribute('data-status', normalized);
  el.statusText.textContent = labels[normalized];
  el.statusText.hidden = normalized === 'idle';
  el.statusText.title = detail || labels[normalized] || '';

  el.btnReconnect.hidden = normalized !== 'error';

  const hostStatus = normalized === 'waiting' ? 'connecting' : normalized;
  postToHost('same-couch:call-status', { status: hostStatus });

  if (normalized === 'connected') {
    appState.partnerConnected = true;
    showError('');
  } else if (normalized === 'waiting' || normalized === 'idle') {
    appState.partnerConnected = false;
    updateRemotePlaceholder();
  }
}

function updateRemotePlaceholder() {
  if (!appState.partnerConnected) {
    el.remotePlaceholderTitle.textContent = 'Waiting for you';
    el.remotePlaceholderSub.textContent = 'Send the room code over';
  } else if (!appState.partnerHasVideo) {
    el.remotePlaceholderTitle.textContent = `${appState.partnerName}'s camera is off`;
    el.remotePlaceholderSub.textContent = 'Audio & chat are still live';
  }
}

function updateLocalControls({ audioEnabled, videoEnabled, hasAudio, hasVideo }) {
  el.btnMic.disabled = !hasAudio;
  el.btnMic.setAttribute('aria-pressed', String(Boolean(hasAudio && audioEnabled)));
  el.btnMic.querySelector('.control-text').textContent = !hasAudio
    ? 'No mic'
    : audioEnabled
      ? 'Mic on'
      : 'Muted';
  el.btnMic.setAttribute('aria-label', audioEnabled ? 'Mute microphone' : 'Unmute microphone');
  el.btnMic.title = audioEnabled ? 'Mute microphone' : 'Unmute microphone';
  el.localMicBadge.hidden = !hasAudio || audioEnabled;

  el.btnCam.disabled = !hasVideo;
  el.btnCam.setAttribute('aria-pressed', String(Boolean(hasVideo && videoEnabled)));
  el.btnCam.querySelector('.control-text').textContent = !hasVideo
    ? 'No cam'
    : videoEnabled
      ? 'Cam on'
      : 'Cam off';
  el.btnCam.setAttribute('aria-label', videoEnabled ? 'Turn camera off' : 'Turn camera on');
  el.btnCam.title = videoEnabled ? 'Turn camera off' : 'Turn camera on';

  el.localTile.setAttribute('data-cam-off', String(!hasVideo || !videoEnabled));
  el.localPlaceholderTitle.textContent = hasVideo ? 'Camera off' : 'Chat-only mode';
}

function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function trimChatLog() {
  while (el.chatLog.children.length > MAX_CHAT_ITEMS) {
    const oldest = el.chatLog.firstElementChild;
    const oldId = oldest?.dataset?.msgId;
    if (oldId) messageStore.delete(oldId);
    el.chatLog.removeChild(oldest);
  }
}

function isNearBottom() {
  return el.chatLog.scrollHeight - el.chatLog.scrollTop - el.chatLog.clientHeight < 64;
}

function scrollToBottomIfNeeded(wasNearBottom) {
  if (wasNearBottom) {
    el.chatLog.scrollTop = el.chatLog.scrollHeight;
  }
}

function renderRichText(container, text) {
  const segments = parseRichSegments(text);
  for (const seg of segments) {
    if (seg.type === 'bold') {
      const node = document.createElement('strong');
      node.textContent = seg.value;
      container.appendChild(node);
    } else if (seg.type === 'italic') {
      const node = document.createElement('em');
      node.textContent = seg.value;
      container.appendChild(node);
    } else if (seg.type === 'code') {
      const node = document.createElement('code');
      node.className = 'chat-inline-code';
      node.textContent = seg.value;
      container.appendChild(node);
    } else if (seg.type === 'link' && seg.href) {
      const a = document.createElement('a');
      a.className = 'chat-link';
      a.href = seg.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = seg.value;
      container.appendChild(a);
    } else {
      container.appendChild(document.createTextNode(seg.value));
    }
  }
}

function renderReactions(messageId) {
  const entry = messageStore.get(messageId);
  if (!entry) return;
  entry.reactionsEl.replaceChildren();

  for (const emoji of ALLOWED_REACTIONS) {
    const count = (entry.mine.has(emoji) ? 1 : 0) + (entry.partner.has(emoji) ? 1 : 0);
    if (count === 0) continue;

    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'reaction-chip';
    chip.setAttribute('data-mine', String(entry.mine.has(emoji)));
    chip.setAttribute('aria-label', `Toggle ${emoji} reaction`);
    chip.textContent = count > 1 ? `${emoji} ${count}` : emoji;
    chip.addEventListener('click', () => toggleLocalReaction(messageId, emoji));
    entry.reactionsEl.appendChild(chip);
  }
}

function toggleLocalReaction(messageId, emoji) {
  const entry = messageStore.get(messageId);
  if (!entry || !ALLOWED_REACTIONS.includes(emoji)) return;

  const shouldAdd = !entry.mine.has(emoji);
  if (shouldAdd) {
    entry.mine.add(emoji);
  } else {
    entry.mine.delete(emoji);
  }
  renderReactions(messageId);
  roomClient.sendReaction(messageId, emoji, shouldAdd);
}

function applyRemoteReaction({ messageId, emoji, active }) {
  const entry = messageStore.get(messageId);
  if (!entry || !ALLOWED_REACTIONS.includes(emoji)) return;
  if (active) {
    entry.partner.add(emoji);
  } else {
    entry.partner.delete(emoji);
  }
  renderReactions(messageId);
}

function spawnHeartBurst() {
  if (reducedMotionQuery.matches || !el.heartBurstLayer) return;
  const glyphs = ['♥', '♡', '♥'];
  const count = 6;

  for (let i = 0; i < count; i += 1) {
    const heart = document.createElement('span');
    heart.className = 'burst-heart';
    heart.textContent = glyphs[i % glyphs.length];
    const leftPct = 14 + Math.random() * 72;
    const driftPx = Math.round((Math.random() - 0.5) * 64);
    const delayMs = Math.round(i * 95 + Math.random() * 60);
    const fontSize = Math.round(16 + Math.random() * 14);
    heart.style.left = `${leftPct}%`;
    heart.style.fontSize = `${fontSize}px`;
    heart.style.setProperty('--drift-x', `${driftPx}px`);
    heart.style.animationDelay = `${delayMs}ms`;

    const cleanup = () => heart.remove();
    heart.addEventListener('animationend', cleanup, { once: true });
    setTimeout(cleanup, 3200);
    el.heartBurstLayer.appendChild(heart);
  }
}

function appendSystemNotice(text) {
  const shouldScroll = isNearBottom();
  lastMessageMeta = null;
  const node = document.createElement('div');
  node.className = 'chat-system';
  node.textContent = text;
  el.chatLog.appendChild(node);
  trimChatLog();
  scrollToBottomIfNeeded(shouldScroll);
}

function appendChatMessage({ id, sender, text, ts }, { isSelf }) {
  const shouldScroll = isSelf || isNearBottom();
  const msgTs = ts || Date.now();
  const msgId = id || `${msgTs}-${Math.random().toString(36).slice(2, 8)}`;
  const senderKey = isSelf ? '__self__' : sender || 'Partner';
  const isGrouped = Boolean(
    lastMessageMeta &&
      lastMessageMeta.senderKey === senderKey &&
      msgTs - lastMessageMeta.ts < GROUP_WINDOW_MS
  );
  lastMessageMeta = { senderKey, ts: msgTs };

  const emojiOnly = isEmojiOnly(text);

  const wrap = document.createElement('div');
  wrap.className = [
    'chat-msg-wrap',
    isSelf ? 'is-self' : 'is-partner',
    isGrouped ? 'is-grouped' : '',
    emojiOnly ? 'chat-msg-emoji' : '',
  ]
    .filter(Boolean)
    .join(' ');
  wrap.dataset.msgId = msgId;

  const meta = document.createElement('div');
  meta.className = 'chat-meta';

  const senderEl = document.createElement('span');
  senderEl.className = 'chat-sender';
  senderEl.textContent = isSelf ? 'You' : sender;

  const timeEl = document.createElement('time');
  timeEl.textContent = formatTime(msgTs);
  meta.append(senderEl, timeEl);

  const reactBar = document.createElement('div');
  reactBar.className = 'msg-react-bar';
  reactBar.setAttribute('aria-label', 'React to message');
  for (const emoji of ALLOWED_REACTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'react-pick';
    btn.textContent = emoji;
    btn.setAttribute('aria-label', `React with ${emoji}`);
    btn.addEventListener('click', () => toggleLocalReaction(msgId, emoji));
    reactBar.appendChild(btn);
  }

  const bubble = document.createElement('article');
  bubble.className = 'chat-msg';

  const body = document.createElement('p');
  body.className = 'chat-text';
  if (emojiOnly) {
    body.textContent = text.trim();
  } else {
    renderRichText(body, text);
  }
  bubble.appendChild(body);

  const reactionsEl = document.createElement('div');
  reactionsEl.className = 'msg-reactions';

  wrap.append(meta, reactBar, bubble, reactionsEl);
  el.chatLog.appendChild(wrap);

  messageStore.set(msgId, {
    mine: new Set(),
    partner: new Set(),
    reactionsEl,
  });

  trimChatLog();
  scrollToBottomIfNeeded(shouldScroll);

  if (!isSelf && appState.hostMode === 'collapsed') {
    appState.unreadCount += 1;
    postToHost('same-couch:unread', { count: appState.unreadCount });
  }
}

function showJoinView() {
  el.joinView.hidden = false;
  el.roomView.hidden = true;
  el.typingIndicator.hidden = true;
  appState.partnerHasVideo = false;
  appState.partnerConnected = false;
  appState.partnerName = 'Partner';
  el.remoteLabel.textContent = 'Partner';
  el.remoteMicBadge.hidden = true;
  el.remoteCamBadge.hidden = true;
  el.remoteTile.setAttribute('data-has-stream', 'false');
  el.remoteTile.setAttribute('data-cam-off', 'false');
  el.localTile.setAttribute('data-has-stream', 'false');
  el.localTile.setAttribute('data-cam-off', 'false');
}

function showRoomView(roomCode, displayName) {
  el.joinView.hidden = true;
  el.roomView.hidden = false;
  el.roomCodeDisplay.textContent = roomCode;
  el.localLabel.textContent = displayName || 'You';
  el.chatLog.replaceChildren();
  messageStore.clear();
  lastMessageMeta = null;
  updateRemotePlaceholder();
}

const roomClient = createRoomClient({
  onStatus: ({ status, detail }) => {
    setStatusUi(status, detail);
  },
  onLocalStream: (stream, flags) => {
    el.localVideo.srcObject = stream || null;
    el.localTile.setAttribute('data-has-stream', String(Boolean(stream)));
    updateLocalControls(flags);
    if (stream) {
      el.localVideo.play().catch(() => {});
    }
  },
  onRemoteStream: (stream) => {
    el.remoteVideo.srcObject = stream || null;
    const hasVideoTrack = Boolean(stream && stream.getVideoTracks().length > 0);
    appState.partnerHasVideo = hasVideoTrack;
    el.remoteTile.setAttribute('data-has-stream', String(Boolean(stream)));
    el.remoteTile.setAttribute('data-cam-off', String(Boolean(stream && !hasVideoTrack)));
    updateRemotePlaceholder();
    if (stream) {
      el.remoteVideo.play().catch(() => {});
    }
  },
  onData: (envelope) => {
    switch (envelope.type) {
      case 'chat':
        el.typingIndicator.hidden = true;
        appendChatMessage(envelope, { isSelf: false });
        break;
      case 'media-state':
        appState.partnerConnected = true;
        appState.partnerName = envelope.displayName || 'Partner';
        appState.partnerHasVideo = envelope.hasLocalMedia && envelope.videoEnabled;
        el.remoteLabel.textContent = appState.partnerName;
        el.remoteMicBadge.hidden = !envelope.hasLocalMedia || envelope.audioEnabled;
        el.remoteCamBadge.hidden = !envelope.hasLocalMedia || envelope.videoEnabled;
        el.remoteTile.setAttribute('data-cam-off', String(!appState.partnerHasVideo));
        updateRemotePlaceholder();
        break;
      case 'typing':
        if (appState.typingTimer) {
          clearTimeout(appState.typingTimer);
          appState.typingTimer = null;
        }
        if (envelope.isTyping) {
          el.typingText.textContent = `${appState.partnerName} is typing`;
          el.typingIndicator.hidden = false;
          appState.typingTimer = setTimeout(() => {
            el.typingIndicator.hidden = true;
          }, 3500);
        } else {
          el.typingIndicator.hidden = true;
        }
        break;
      case 'react':
        applyRemoteReaction(envelope);
        break;
      case 'burst':
        spawnHeartBurst();
        break;
      case 'playback':
        if (!appState.syncEnabled || appState.hostSite !== 'netflix') break;
        postToHost('same-couch:apply-playback', {
          action: envelope.action,
          time: envelope.time,
          watchId: envelope.watchId,
        });
        if (envelope.action !== 'sync-check') {
          const now = Date.now();
          if (now - appState.lastSyncNoticeTs > 900) {
            appState.lastSyncNoticeTs = now;
            const clock = formatPlaybackClock(envelope.time);
            if (envelope.action === 'pause') {
              appendSystemNotice(`${appState.partnerName} paused at ${clock}.`);
            } else if (envelope.action === 'play') {
              appendSystemNotice(`${appState.partnerName} resumed at ${clock}.`);
            } else if (envelope.action === 'seek') {
              appendSystemNotice(`${appState.partnerName} jumped to ${clock}.`);
            }
          }
        }
        break;
      default:
        break;
    }
  },
  onSystemNotice: (message) => {
    appendSystemNotice(message);
  },
  onPermissionNeeded: () => {
    appState.pendingPermissionJoin = true;
    showPermissionBanner(true);
  },
  onError: (message) => {
    showError(message);
  },
});

async function attemptJoin({ chatOnly = false } = {}) {
  showError('');
  showPermissionBanner(false);

  const normalized = normalizeRoomCode(el.inputRoom.value);
  if (!normalized) {
    showError('Enter a room code with letters or numbers to join.');
    el.inputRoom.focus();
    return;
  }

  const displayName = el.inputName.value.trim().slice(0, 32) || 'You';
  el.inputRoom.value = normalized;
  appState.lastRoomCode = normalized;
  appState.lastDisplayName = displayName;
  saveStorage({ roomCode: normalized, displayName });

  el.btnJoin.disabled = true;
  const result = await roomClient.join(normalized, { displayName, chatOnly });
  el.btnJoin.disabled = false;

  if (result.ok) {
    appState.pendingPermissionJoin = false;
    showRoomView(result.room, displayName);
    if (result.chatOnly) {
      updateLocalControls({ audioEnabled: false, videoEnabled: false, hasAudio: false, hasVideo: false });
    }
    el.chatInput.focus();
  }
}

function openPermissionsTab() {
  const url = chrome.runtime.getURL('permissions.html');
  window.open(url, '_blank', 'noopener');
}

// Event Listeners
el.joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  attemptJoin();
});

el.btnRandomRoom.addEventListener('click', () => {
  el.inputRoom.value = generateCozyRoomCode();
  el.inputRoom.focus();
});

el.btnOpenPermissions.addEventListener('click', openPermissionsTab);
el.btnRetryMedia.addEventListener('click', () => attemptJoin({ chatOnly: false }));
el.btnChatOnly.addEventListener('click', () => attemptJoin({ chatOnly: true }));

el.btnShareWatch.addEventListener('click', () => {
  if (!appState.watchUrl) return;
  const sent = roomClient.sendChat(appState.watchUrl);
  if (sent) {
    appendChatMessage(sent, { isSelf: true });
  } else {
    appendSystemNotice('Wait for your partner to join before sharing.');
  }
});

el.btnSync.addEventListener('click', () => {
  appState.syncEnabled = !appState.syncEnabled;
  saveStorage({ syncEnabled: appState.syncEnabled });
  postToHost('same-couch:set-sync', { enabled: appState.syncEnabled });
  updateHostModeUi();
});

el.btnCopyRoom.addEventListener('click', async () => {
  const code = appState.lastRoomCode;
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    el.btnCopyRoom.textContent = 'Copied';
  } catch {
    el.btnCopyRoom.textContent = code;
  }
  setTimeout(() => {
    el.btnCopyRoom.textContent = 'Copy';
  }, 1600);
});

el.btnLeave.addEventListener('click', () => {
  roomClient.leave();
  showError('');
  showPermissionBanner(false);
  showJoinView();
});

el.btnMic.addEventListener('click', () => roomClient.toggleMic());
el.btnCam.addEventListener('click', () => roomClient.toggleCam());
el.btnReconnect.addEventListener('click', () => {
  showError('');
  roomClient.reconnect();
});

el.btnBurst.addEventListener('click', () => {
  spawnHeartBurst();
  roomClient.sendBurst('heart');
});

el.chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = el.chatInput.value.trim();
  if (!raw) return;

  const sent = roomClient.sendChat(raw);
  if (sent) {
    appendChatMessage(sent, { isSelf: true });
    el.chatInput.value = '';
    if (appState.isLocalTyping) {
      appState.isLocalTyping = false;
      roomClient.sendTyping(false);
    }
  } else {
    appendSystemNotice('Wait for your partner to join before sending.');
  }
});

el.chatInput.addEventListener('input', () => {
  const hasText = el.chatInput.value.trim().length > 0;
  if (hasText && !appState.isLocalTyping) {
    appState.isLocalTyping = true;
    roomClient.sendTyping(true);
  }
  if (appState.localTypingTimer) clearTimeout(appState.localTypingTimer);
  appState.localTypingTimer = setTimeout(() => {
    if (appState.isLocalTyping) {
      appState.isLocalTyping = false;
      roomClient.sendTyping(false);
    }
  }, 1600);
});

el.btnBgMode.addEventListener('click', () => {
  const idx = VALID_BG_MODES.indexOf(appState.bgMode);
  const next = VALID_BG_MODES[(idx + 1) % VALID_BG_MODES.length];
  applyBgMode(next);
  saveStorage({ bgMode: next });
});

el.btnLayoutMode.addEventListener('click', () => {
  const next = appState.hostMode === 'pip' ? 'docked' : 'pip';
  postToHost('same-couch:set-mode', { mode: next });
});

el.btnFullscreen.addEventListener('click', () => {
  postToHost('same-couch:toggle-fullscreen', {});
});

el.btnCollapse.addEventListener('click', () => {
  postToHost('same-couch:set-mode', { mode: 'collapsed' });
});

reducedMotionQuery.addEventListener('change', () => {
  applyBgMode(appState.bgMode);
});

// Listen for host state updates with strict origin verification
window.addEventListener('message', (event) => {
  if (!isValidMessage(event, HOST_ORIGIN, window.parent)) return;
  const { type, payload = {} } = event.data;

  if (type === 'same-couch:init' || type === 'same-couch:host-state') {
    if (['docked', 'pip', 'collapsed'].includes(payload.mode)) {
      appState.hostMode = payload.mode;
      if (payload.mode !== 'collapsed' && appState.unreadCount > 0) {
        appState.unreadCount = 0;
        postToHost('same-couch:unread', { count: 0 });
      }
    }
    if (typeof payload.cinemaFullscreen === 'boolean') {
      appState.cinemaFullscreen = payload.cinemaFullscreen;
    }
    if (payload.site === 'netflix' || payload.site === 'plex') {
      appState.hostSite = payload.site;
    }
    if (typeof payload.watchId === 'string') {
      appState.watchId = payload.watchId;
    }
    if (typeof payload.watchUrl === 'string') {
      appState.watchUrl = payload.watchUrl;
    }
    postToHost('same-couch:set-sync', { enabled: appState.syncEnabled });
    updateHostModeUi();
  } else if (type === 'same-couch:playback-event') {
    if (appState.syncEnabled && appState.hostSite === 'netflix') {
      roomClient.sendPlayback(payload);
    }
  } else if (type === 'same-couch:playback-mismatch') {
    const key = `${payload.localWatchId}:${payload.remoteWatchId}`;
    if (appState.lastMismatchKey !== key) {
      appState.lastMismatchKey = key;
      appendSystemNotice('You and your partner are on different episodes.');
    }
  }
});

// Auto-retry media capture once permissions.html succeeds
function handlePermissionsGranted() {
  if (!appState.pendingPermissionJoin) return;
  showPermissionBanner(false);
  attemptJoin({ chatOnly: false });
}

if (typeof BroadcastChannel === 'function') {
  const channel = new BroadcastChannel('same-couch-permissions');
  channel.addEventListener('message', (event) => {
    if (event.data?.granted) {
      handlePermissionsGranted();
    }
  });
}

try {
  chrome.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName === 'local' && changes.permissionsGrantedAt?.newValue) {
      handlePermissionsGranted();
    }
  });
} catch {
  // Ignore outside extension context.
}

window.addEventListener('beforeunload', () => {
  roomClient.leave({ silent: true });
});

// Initialize persisted state & perform handshake with content.js
try {
  chrome.storage?.local?.get(['roomCode', 'displayName', 'bgMode', 'syncEnabled'], (stored) => {
    if (stored?.displayName) {
      el.inputName.value = stored.displayName;
      appState.lastDisplayName = stored.displayName;
    }
    if (stored?.roomCode) {
      el.inputRoom.value = stored.roomCode;
      appState.lastRoomCode = stored.roomCode;
    }
    if (typeof stored?.syncEnabled === 'boolean') {
      appState.syncEnabled = stored.syncEnabled;
    }
    applyBgMode(stored?.bgMode || 'animated');
    updateHostModeUi();
    postToHost('same-couch:set-sync', { enabled: appState.syncEnabled });
  });
} catch {
  applyBgMode('animated');
}

updateHostModeUi();
postToHost('same-couch:ready', {});
