import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomClient } from '../extension/js/rtc.js';

function makeTrack(kind) {
  return {
    kind,
    enabled: true,
    stopped: false,
    stop() {
      this.stopped = true;
    },
  };
}

function makeStream(hasAudio = true, hasVideo = true) {
  const audio = hasAudio ? [makeTrack('audio')] : [];
  const video = hasVideo ? [makeTrack('video')] : [];
  return {
    getAudioTracks: () => audio,
    getVideoTracks: () => video,
    getTracks: () => [...audio, ...video],
  };
}

function makeEmitter() {
  const handlers = new Map();
  return {
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
    },
    emit(event, ...args) {
      for (const fn of handlers.get(event) || []) fn(...args);
    },
  };
}

function createFakePeerFactory() {
  const instances = [];

  class FakePeer {
    constructor(id, options) {
      this.id = id;
      this.options = options;
      this.destroyed = false;
      this.disconnected = false;
      this.calls = [];
      this.conns = [];
      this._em = makeEmitter();
      instances.push(this);
    }
    on(event, fn) {
      this._em.on(event, fn);
    }
    emit(event, ...args) {
      this._em.emit(event, ...args);
    }
    connect(targetId, opts) {
      const em = makeEmitter();
      const conn = {
        peer: targetId,
        opts,
        open: false,
        sent: [],
        closed: false,
        on: (e, fn) => em.on(e, fn),
        emit: (e, ...a) => em.emit(e, ...a),
        send: (data) => conn.sent.push(data),
        close: () => {
          conn.closed = true;
          conn.open = false;
        },
      };
      this.conns.push(conn);
      return conn;
    }
    call(targetId, stream) {
      const em = makeEmitter();
      const call = {
        peer: targetId,
        stream,
        open: false,
        closed: false,
        peerConnection: null,
        on: (e, fn) => em.on(e, fn),
        emit: (e, ...a) => em.emit(e, ...a),
        answer: (s) => {
          call.answeredStream = s;
        },
        close: () => {
          call.closed = true;
          call.open = false;
        },
      };
      this.calls.push(call);
      return call;
    }
    reconnect() {
      this.reconnected = true;
    }
    destroy() {
      this.destroyed = true;
    }
  }

  return { FakePeer, instances };
}

describe('createRoomClient', () => {
  it('claims slot1, falls back to slot2 on unavailable-id, and calls slot1 with STUN config', async () => {
    const { FakePeer, instances } = createFakePeerFactory();
    const statuses = [];
    const stream = makeStream(true, true);

    const client = createRoomClient({
      PeerClass: FakePeer,
      mediaDevices: { getUserMedia: async () => stream },
      probeDelayMs: 5000,
      onStatus: (s) => statuses.push(s),
    });

    const res = await client.join('Sakura Night', { displayName: 'Alex' });
    assert.equal(res.ok, true);
    assert.equal(instances.length, 1);
    assert.equal(instances[0].id, 'samecouch-sakura-night-1');
    assert.equal(instances[0].options.config.iceServers.length, 2);

    // Simulate slot1 already taken -> should destroy and claim slot2
    instances[0].emit('error', { type: 'unavailable-id' });
    assert.equal(instances[0].destroyed, true);
    assert.equal(instances.length, 2);
    assert.equal(instances[1].id, 'samecouch-sakura-night-2');

    // Open slot2 -> initiates dataConn + call to slot1
    instances[1].emit('open');
    assert.equal(instances[1].conns.length, 1);
    assert.equal(instances[1].conns[0].peer, 'samecouch-sakura-night-1');
    assert.equal(instances[1].calls.length, 1);
    assert.equal(instances[1].calls[0].peer, 'samecouch-sakura-night-1');
    assert.equal(instances[1].calls[0].stream, stream);

    // Open dataConn -> sends media-state and transitions to connected
    instances[1].conns[0].open = true;
    instances[1].conns[0].emit('open');
    assert.ok(statuses.some((s) => s.status === 'connected'));
    const sentMsg = JSON.parse(instances[1].conns[0].sent[0]);
    assert.equal(sentMsg.type, 'media-state');
    assert.equal(sentMsg.displayName, 'Alex');

    client.leave();
    assert.equal(instances[1].destroyed, true);
    assert.ok(stream.getTracks().every((t) => t.stopped));
  });

  it('reports room full when both slot1 and slot2 are unavailable', async () => {
    const { FakePeer, instances } = createFakePeerFactory();
    const errors = [];
    const client = createRoomClient({
      PeerClass: FakePeer,
      mediaDevices: { getUserMedia: async () => makeStream(true, true) },
      onError: (m) => errors.push(m),
    });

    await client.join('full-room');
    instances[0].emit('error', { type: 'unavailable-id' });
    instances[1].emit('error', { type: 'unavailable-id' });

    assert.equal(instances[1].destroyed, true);
    assert.match(errors[0], /full/i);
    assert.equal(client.getState().active, false);
  });

  it('toggles mic/cam via track.enabled and syncs media-state without renegotiating', async () => {
    const { FakePeer, instances } = createFakePeerFactory();
    const stream = makeStream(true, true);
    const client = createRoomClient({
      PeerClass: FakePeer,
      mediaDevices: { getUserMedia: async () => stream },
      probeDelayMs: 5000,
    });

    await client.join('toggle-room', { displayName: 'Sam' });
    instances[0].emit('error', { type: 'unavailable-id' });
    instances[1].emit('open');
    const conn = instances[1].conns[0];
    conn.open = true;
    conn.emit('open');

    assert.equal(instances[1].calls.length, 1);
    assert.equal(client.toggleMic(), false);
    assert.equal(stream.getAudioTracks()[0].enabled, false);
    assert.equal(client.toggleCam(), false);
    assert.equal(stream.getVideoTracks()[0].enabled, false);
    // Still only 1 peer.call (no renegotiation)
    assert.equal(instances[1].calls.length, 1);

    const lastMsg = JSON.parse(conn.sent.at(-1));
    assert.equal(lastMsg.type, 'media-state');
    assert.equal(lastMsg.audioEnabled, false);
    assert.equal(lastMsg.videoEnabled, false);
    client.leave();
  });

  it('probes slot2 on slot1 refresh and suppresses harmless peer-unavailable', async () => {
    const { FakePeer, instances } = createFakePeerFactory();
    const errors = [];
    const statuses = [];

    const client = createRoomClient({
      PeerClass: FakePeer,
      mediaDevices: { getUserMedia: async () => makeStream(true, true) },
      probeDelayMs: 25,
      onError: (m) => errors.push(m),
      onStatus: (s) => statuses.push(s),
    });

    await client.join('probe-room');
    instances[0].emit('open');
    await new Promise((r) => setTimeout(r, 60));

    assert.equal(instances[0].conns.length, 1);
    assert.equal(instances[0].conns[0].peer, 'samecouch-probe-room-2');

    instances[0].emit('error', { type: 'peer-unavailable' });
    assert.equal(errors.length, 0);
    assert.equal(statuses.at(-1).status, 'waiting');
    client.leave();
  });

  it('supports chat-only join sending request-call to partner', async () => {
    const { FakePeer, instances } = createFakePeerFactory();
    const client = createRoomClient({
      PeerClass: FakePeer,
      mediaDevices: { getUserMedia: async () => makeStream(true, true) },
      probeDelayMs: 5000,
    });

    const res = await client.join('chat-only-room', { chatOnly: true });
    assert.equal(res.ok, true);
    assert.equal(res.chatOnly, true);

    instances[0].emit('error', { type: 'unavailable-id' });
    instances[1].emit('open');
    assert.equal(instances[1].calls.length, 0);

    const conn = instances[1].conns[0];
    conn.open = true;
    conn.emit('open');

    const sentTypes = conn.sent.map((raw) => JSON.parse(raw).type);
    assert.ok(sentTypes.includes('request-call'));
    client.leave();
  });

  it('sends react and burst envelopes over the data channel', async () => {
    const { FakePeer, instances } = createFakePeerFactory();
    const client = createRoomClient({
      PeerClass: FakePeer,
      mediaDevices: { getUserMedia: async () => makeStream(true, true) },
      probeDelayMs: 5000,
    });

    await client.join('rich-room');
    instances[0].emit('error', { type: 'unavailable-id' });
    instances[1].emit('open');
    const conn = instances[1].conns[0];
    conn.open = true;
    conn.emit('open');

    assert.equal(client.sendReaction('msg-1', '🌸', true), true);
    assert.equal(client.sendBurst('heart'), true);

    const parsed = conn.sent.slice(-2).map((raw) => JSON.parse(raw));
    assert.equal(parsed[0].type, 'react');
    assert.equal(parsed[0].messageId, 'msg-1');
    assert.equal(parsed[0].emoji, '🌸');
    assert.equal(parsed[0].active, true);
    assert.equal(parsed[1].type, 'burst');
    assert.equal(parsed[1].kind, 'heart');

    assert.equal(client.sendPlayback({ action: 'seek', time: 42.5, watchId: '80057281' }), true);
    const pb = JSON.parse(conn.sent.at(-1));
    assert.equal(pb.type, 'playback');
    assert.equal(pb.action, 'seek');
    assert.equal(pb.time, 42.5);
    assert.equal(pb.watchId, '80057281');
    client.leave();
  });
});
