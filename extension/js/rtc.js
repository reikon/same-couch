import { deriveSlotIds, parseDataEnvelope } from './protocol.js';

export const DEFAULT_ICE_SERVERS = Object.freeze([
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
]);

const DEFAULT_CONSTRAINTS = {
  video: {
    width: { ideal: 640 },
    height: { ideal: 360 },
    frameRate: { ideal: 24 },
  },
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
};

const MAX_RECONNECT_ATTEMPTS = 4;
const DEFAULT_PROBE_DELAY_MS = 1500;

/**
 * Creates a zero-server 2-person WebRTC room client backed by PeerJS (0.peerjs.com).
 * Supports dependency injection (PeerClass, mediaDevices, timers) for Node unit testing.
 */
export function createRoomClient({
  PeerClass,
  mediaDevices,
  probeDelayMs = DEFAULT_PROBE_DELAY_MS,
  onStatus = () => {},
  onLocalStream = () => {},
  onRemoteStream = () => {},
  onData = () => {},
  onSystemNotice = () => {},
  onPermissionNeeded = () => {},
  onError = () => {},
} = {}) {
  let peer = null;
  let slotRole = null; // 'slot1' | 'slot2'
  let slots = null;
  let localStream = null;
  let remoteStream = null;
  let mediaCall = null;
  let dataConn = null;
  let displayName = 'You';
  let active = false;
  let probingSlot2 = false;
  let probeTimer = null;
  let reconnectTimer = null;
  let reconnectAttempts = 0;

  let audioEnabled = true;
  let videoEnabled = true;

  function getPeerConstructor() {
    if (PeerClass) return PeerClass;
    if (typeof globalThis !== 'undefined' && typeof globalThis.Peer === 'function') {
      return globalThis.Peer;
    }
    throw new Error('PeerJS library is not loaded.');
  }

  function getMediaDevices() {
    if (mediaDevices) return mediaDevices;
    return globalThis.navigator?.mediaDevices || null;
  }

  function clearTimers() {
    if (probeTimer) {
      clearTimeout(probeTimer);
      probeTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function emitStatus(status, detail = '') {
    onStatus({ status, detail, role: slotRole, room: slots?.room || '' });
  }

  function hasLiveAudio() {
    return Boolean(localStream && localStream.getAudioTracks().length > 0);
  }

  function hasLiveVideo() {
    return Boolean(localStream && localStream.getVideoTracks().length > 0);
  }

  function stopLocalStream() {
    if (!localStream) return;
    for (const track of localStream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore already-stopped tracks.
      }
    }
    localStream = null;
    onLocalStream(null, { audioEnabled: false, videoEnabled: false, hasAudio: false, hasVideo: false });
  }

  function clearRemoteStream() {
    remoteStream = null;
    onRemoteStream(null);
  }

  function closeDataConn() {
    if (!dataConn) return;
    const old = dataConn;
    dataConn = null;
    try {
      old.close();
    } catch {
      // Ignore close error.
    }
  }

  function closeMediaCall() {
    if (!mediaCall) return;
    const old = mediaCall;
    mediaCall = null;
    try {
      old.close();
    } catch {
      // Ignore close error.
    }
    clearRemoteStream();
  }

  function destroyPeer() {
    if (!peer) return;
    const old = peer;
    peer = null;
    try {
      old.destroy();
    } catch {
      // Ignore destroy error.
    }
  }

  function sendRaw(obj) {
    if (!dataConn || !dataConn.open) return false;
    try {
      dataConn.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  function sendMediaState() {
    return sendRaw({
      type: 'media-state',
      audioEnabled: hasLiveAudio() && audioEnabled,
      videoEnabled: hasLiveVideo() && videoEnabled,
      hasLocalMedia: Boolean(localStream),
      displayName,
      ts: Date.now(),
    });
  }

  function sendChat(text) {
    const trimmed = typeof text === 'string' ? text.trim().slice(0, 1000) : '';
    if (!trimmed) return null;
    const msg = {
      type: 'chat',
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      sender: displayName || 'You',
      text: trimmed,
      ts: Date.now(),
    };
    if (!sendRaw(msg)) return null;
    return msg;
  }

  function sendTyping(isTyping) {
    return sendRaw({
      type: 'typing',
      isTyping: Boolean(isTyping),
      ts: Date.now(),
    });
  }

  function sendReaction(messageId, emoji, active = true) {
    if (typeof messageId !== 'string' || !messageId) return false;
    return sendRaw({
      type: 'react',
      messageId: messageId.slice(0, 64),
      emoji,
      active: Boolean(active),
      ts: Date.now(),
    });
  }

  function sendBurst(kind = 'heart') {
    return sendRaw({
      type: 'burst',
      kind,
      ts: Date.now(),
    });
  }

  function sendPlayback({ action, time, watchId = '' } = {}) {
    if (!Number.isFinite(Number(time)) || Number(time) < 0) return false;
    return sendRaw({
      type: 'playback',
      action,
      time: Number(time),
      watchId: typeof watchId === 'string' ? watchId : '',
      ts: Date.now(),
    });
  }

  function attachMediaCall(call, { isOutbound }) {
    if (!call) return;

    // Polite glare avoidance: keep healthy open call; otherwise slot2 outbound wins.
    if (mediaCall && mediaCall !== call) {
      const existingOpen = Boolean(mediaCall.open);
      if (existingOpen) {
        try {
          call.close();
        } catch {
          // Ignore duplicate close.
        }
        return;
      }
      if (!isOutbound && slotRole === 'slot2') {
        try {
          call.close();
        } catch {
          // Ignore duplicate close.
        }
        return;
      }
      closeMediaCall();
    }

    mediaCall = call;

    call.on('stream', (stream) => {
      if (mediaCall !== call) return;
      remoteStream = stream;
      onRemoteStream(stream);
      emitStatus('connected');
    });

    call.on('close', () => {
      if (mediaCall !== call) return;
      mediaCall = null;
      clearRemoteStream();
      if (active && !(dataConn && dataConn.open)) {
        emitStatus('waiting', 'Partner left');
        onSystemNotice('Partner disconnected.');
      }
    });

    call.on('error', (err) => {
      if (mediaCall !== call) return;
      onError(err?.message || 'Media call failed.');
      emitStatus('error', 'Call error');
    });

    // Monitor ICE state to explain STUN / symmetric-NAT blocks.
    const pc = call.peerConnection;
    if (pc && typeof pc.addEventListener === 'function') {
      pc.addEventListener('iceconnectionstatechange', () => {
        if (mediaCall !== call) return;
        const iceState = pc.iceConnectionState;
        if (iceState === 'connected' || iceState === 'completed') {
          emitStatus('connected');
        } else if (iceState === 'failed') {
          emitStatus('error', 'Direct connection blocked by network');
          onError(
            'Network or VPN is blocking the video call. Try disabling VPN or switching networks.'
          );
        } else if (iceState === 'disconnected') {
          emitStatus('connecting', 'Reconnecting media...');
        }
      });
    }
  }

  function attachDataConn(conn, { isOutbound }) {
    if (!conn) return;

    if (dataConn && dataConn !== conn) {
      if (dataConn.open) {
        try {
          conn.close();
        } catch {
          // Ignore duplicate close.
        }
        return;
      }
      if (!isOutbound && slotRole === 'slot2') {
        try {
          conn.close();
        } catch {
          // Ignore duplicate close.
        }
        return;
      }
      closeDataConn();
    }

    dataConn = conn;

    const handleOpen = () => {
      if (dataConn !== conn) return;
      if (probeTimer) {
        clearTimeout(probeTimer);
        probeTimer = null;
      }
      probingSlot2 = false;
      emitStatus('connected');
      onSystemNotice('Partner joined the couch.');
      sendMediaState();

      // If this peer joined chat-only (no local tracks), ask the partner to initiate a receive-only call.
      if (!localStream && !mediaCall) {
        sendRaw({ type: 'request-call', ts: Date.now() });
      }
    };

    if (conn.open) {
      handleOpen();
    } else {
      conn.on('open', handleOpen);
    }

    conn.on('data', (raw) => {
      if (dataConn !== conn) return;
      const envelope = parseDataEnvelope(raw);
      if (!envelope) return;

      if (envelope.type === 'ping') {
        sendRaw({ type: 'pong', ts: Date.now() });
        return;
      }
      if (envelope.type === 'request-call') {
        if (localStream && peer && conn.peer && !mediaCall) {
          const outbound = peer.call(conn.peer, localStream);
          attachMediaCall(outbound, { isOutbound: true });
        }
        return;
      }
      onData(envelope);
    });

    conn.on('close', () => {
      if (dataConn !== conn) return;
      dataConn = null;
      if (active) {
        closeMediaCall();
        emitStatus('waiting', 'Waiting for partner');
        onSystemNotice('Partner left the couch.');
      }
    });

    conn.on('error', () => {
      if (dataConn !== conn) return;
      if (active && !probingSlot2) {
        onSystemNotice('Chat connection interrupted.');
      }
    });
  }

  function connectToPartner(partnerId) {
    if (!peer || !active) return;
    const conn = peer.connect(partnerId, { reliable: true });
    attachDataConn(conn, { isOutbound: true });

    if (localStream) {
      const call = peer.call(partnerId, localStream);
      attachMediaCall(call, { isOutbound: true });
    }
  }

  function scheduleReconnect() {
    if (!active || !peer || reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      if (active) {
        emitStatus('error', 'Lost signaling connection');
        onError('Connection dropped — tap Reconnect.');
      }
      return;
    }
    const delay = 1000 * 2 ** reconnectAttempts;
    reconnectAttempts += 1;
    emitStatus('connecting', 'Reconnecting...');
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (active && peer && peer.disconnected && !peer.destroyed) {
        try {
          peer.reconnect();
        } catch {
          scheduleReconnect();
        }
      }
    }, delay);
  }

  function createPeerForSlot(role) {
    if (!active || !slots) return;
    slotRole = role;
    const targetId = slots[role];
    const PeerCtor = getPeerConstructor();

    // Omit host/port/path so PeerJS uses its default public signaling server (0.peerjs.com).
    const instance = new PeerCtor(targetId, {
      config: { iceServers: DEFAULT_ICE_SERVERS },
    });
    peer = instance;

    instance.on('open', () => {
      if (peer !== instance || !active) return;
      reconnectAttempts = 0;

      if (role === 'slot2') {
        emitStatus('connecting', 'Joining partner...');
        connectToPartner(slots.slot1);
      } else {
        emitStatus('waiting', 'Waiting for partner');
        onSystemNotice(`Room "${slots.room}" ready. Waiting for your partner...`);

        // Probe slot2 after a brief grace period in case slot1 refreshed while slot2 stayed open.
        if (probeTimer) clearTimeout(probeTimer);
        probeTimer = setTimeout(() => {
          probeTimer = null;
          if (!active || peer !== instance || dataConn || mediaCall) return;
          probingSlot2 = true;
          connectToPartner(slots.slot2);
        }, probeDelayMs);
      }
    });

    instance.on('call', (incomingCall) => {
      if (peer !== instance || !active) return;
      attachMediaCall(incomingCall, { isOutbound: false });
      if (mediaCall === incomingCall) {
        try {
          incomingCall.answer(localStream || undefined);
        } catch (err) {
          onError(err?.message || 'Unable to answer incoming call.');
        }
      }
    });

    instance.on('connection', (incomingConn) => {
      if (peer !== instance || !active) return;
      attachDataConn(incomingConn, { isOutbound: false });
    });

    instance.on('disconnected', () => {
      if (peer !== instance || !active) return;
      scheduleReconnect();
    });

    instance.on('error', (err) => {
      if (peer !== instance || !active) return;
      const errType = err?.type || '';

      if (errType === 'unavailable-id') {
        destroyPeer();
        if (role === 'slot1') {
          createPeerForSlot('slot2');
        } else {
          active = false;
          emitStatus('error', 'Room full');
          onError('Room is full (2/2 people are already connected). Try another code.');
        }
        return;
      }

      if (errType === 'peer-unavailable') {
        if (probingSlot2) {
          probingSlot2 = false;
          closeDataConn();
          closeMediaCall();
          emitStatus('waiting', 'Waiting for partner');
          return;
        }
        emitStatus('waiting', 'Waiting for partner');
        onSystemNotice('Partner is not in the room yet.');
        return;
      }

      emitStatus('error', errType || 'Connection error');
      onError("Couldn't connect right now — tap Reconnect.");
    });
  }

  async function acquireMedia({ chatOnly = false } = {}) {
    if (chatOnly) {
      stopLocalStream();
      audioEnabled = false;
      videoEnabled = false;
      return { ok: true, chatOnly: true, stream: null };
    }

    const md = getMediaDevices();
    if (!md || typeof md.getUserMedia !== 'function') {
      return { ok: true, chatOnly: true, stream: null, notice: 'No camera/mic API available — joined chat-only.' };
    }

    try {
      localStream = await md.getUserMedia(DEFAULT_CONSTRAINTS);
      audioEnabled = localStream.getAudioTracks().some((t) => t.enabled);
      videoEnabled = localStream.getVideoTracks().some((t) => t.enabled);
      onLocalStream(localStream, {
        audioEnabled,
        videoEnabled,
        hasAudio: hasLiveAudio(),
        hasVideo: hasLiveVideo(),
      });
      return { ok: true, chatOnly: false, stream: localStream };
    } catch (err) {
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'PermissionDismissedError') {
        onPermissionNeeded(err);
        return { ok: false, reason: 'permission-denied', error: err };
      }

      // Fallback to audio-only if camera is missing or busy.
      if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError') {
        try {
          localStream = await md.getUserMedia({ audio: DEFAULT_CONSTRAINTS.audio, video: false });
          audioEnabled = true;
          videoEnabled = false;
          onLocalStream(localStream, {
            audioEnabled,
            videoEnabled,
            hasAudio: hasLiveAudio(),
            hasVideo: false,
          });
          return {
            ok: true,
            chatOnly: false,
            stream: localStream,
            notice: 'Camera unavailable — joined with microphone only.',
          };
        } catch (audioErr) {
          const audioErrName = audioErr?.name || '';
          if (audioErrName === 'NotAllowedError' || audioErrName === 'PermissionDeniedError') {
            onPermissionNeeded(audioErr);
            return { ok: false, reason: 'permission-denied', error: audioErr };
          }
        }
      }

      return { ok: true, chatOnly: true, stream: null, notice: 'No camera or microphone found — joined chat-only.' };
    }
  }

  async function join(roomCode, { displayName: name = 'You', chatOnly = false } = {}) {
    const derived = deriveSlotIds(roomCode);
    if (!derived) {
      onError('Please enter a valid room code (letters, numbers, or hyphens).');
      return { ok: false, reason: 'invalid-room' };
    }

    leave({ silent: true });

    displayName = (typeof name === 'string' && name.trim()) ? name.trim().slice(0, 32) : 'You';
    slots = derived;

    emitStatus('connecting', 'Requesting media...');
    const mediaResult = await acquireMedia({ chatOnly });
    if (!mediaResult.ok) {
      emitStatus('idle');
      return mediaResult;
    }

    if (mediaResult.notice) {
      onSystemNotice(mediaResult.notice);
    }

    active = true;
    emitStatus('connecting', 'Connecting to room...');
    createPeerForSlot('slot1');
    return { ok: true, room: derived.room, chatOnly: mediaResult.chatOnly };
  }

  function reconnect() {
    if (!slots) return;
    const savedRoom = slots.room;
    const savedName = displayName;
    const wasChatOnly = !localStream;
    join(savedRoom, { displayName: savedName, chatOnly: wasChatOnly });
  }

  function toggleMic() {
    if (!hasLiveAudio()) return false;
    audioEnabled = !audioEnabled;
    for (const track of localStream.getAudioTracks()) {
      track.enabled = audioEnabled;
    }
    onLocalStream(localStream, {
      audioEnabled,
      videoEnabled,
      hasAudio: true,
      hasVideo: hasLiveVideo(),
    });
    sendMediaState();
    return audioEnabled;
  }

  function toggleCam() {
    if (!hasLiveVideo()) return false;
    videoEnabled = !videoEnabled;
    for (const track of localStream.getVideoTracks()) {
      track.enabled = videoEnabled;
    }
    onLocalStream(localStream, {
      audioEnabled,
      videoEnabled,
      hasAudio: hasLiveAudio(),
      hasVideo: true,
    });
    sendMediaState();
    return videoEnabled;
  }

  function leave({ silent = false } = {}) {
    active = false;
    probingSlot2 = false;
    clearTimers();
    closeDataConn();
    closeMediaCall();
    destroyPeer();
    stopLocalStream();
    slots = null;
    slotRole = null;
    audioEnabled = true;
    videoEnabled = true;
    if (!silent) {
      emitStatus('idle');
    }
  }

  function getState() {
    return {
      active,
      room: slots?.room || '',
      role: slotRole,
      audioEnabled: hasLiveAudio() && audioEnabled,
      videoEnabled: hasLiveVideo() && videoEnabled,
      hasAudio: hasLiveAudio(),
      hasVideo: hasLiveVideo(),
      connected: Boolean(dataConn?.open || remoteStream),
    };
  }

  return {
    join,
    leave,
    reconnect,
    toggleMic,
    toggleCam,
    sendChat,
    sendTyping,
    sendReaction,
    sendBurst,
    sendPlayback,
    sendMediaState,
    getState,
  };
}
