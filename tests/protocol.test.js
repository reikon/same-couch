import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CHAT_LENGTH,
  MIN_PIP_SIZE,
  PLEX_ORIGIN,
  createEnvelope,
  deriveSlotIds,
  detectSite,
  extractNetflixWatchId,
  generateCozyRoomCode,
  isAllowedHostOrigin,
  isEmojiOnly,
  isValidMessage,
  normalizeRoomCode,
  parseDataEnvelope,
  parseRichSegments,
  shouldSeekForSync,
  clampPipBounds,
} from '../extension/js/protocol.js';

describe('normalizeRoomCode', () => {
  it('normalizes case, spaces, punctuation, and repeated hyphens', () => {
    assert.equal(normalizeRoomCode('  Sakura  Night!! 42  '), 'sakura-night-42');
    assert.equal(normalizeRoomCode('---my___cozy room---'), 'mycozy-room');
  });

  it('truncates to 32 characters and trims trailing hyphen', () => {
    const long = 'a'.repeat(31) + ' bbbbb';
    const result = normalizeRoomCode(long);
    assert.ok(result.length <= 32);
    assert.ok(!result.endsWith('-'));
  });

  it('returns empty string for invalid or punctuation-only input', () => {
    assert.equal(normalizeRoomCode(''), '');
    assert.equal(normalizeRoomCode('   '), '');
    assert.equal(normalizeRoomCode('!!!@@@'), '');
    assert.equal(normalizeRoomCode(null), '');
  });
});

describe('deriveSlotIds', () => {
  it('returns deterministic 2-slot PeerJS IDs', () => {
    assert.deepEqual(deriveSlotIds('Movie Night'), {
      room: 'movie-night',
      slot1: 'samecouch-movie-night-1',
      slot2: 'samecouch-movie-night-2',
    });
  });

  it('returns null on empty room code', () => {
    assert.equal(deriveSlotIds('***'), null);
  });
});

describe('generateCozyRoomCode', () => {
  it('produces valid normalized codes', () => {
    const code = generateCozyRoomCode(() => 0.42);
    assert.equal(code, normalizeRoomCode(code));
    assert.match(code, /^[a-z]+-[a-z]+-\d{2}$/);
  });
});

describe('isAllowedHostOrigin', () => {
  it('accepts app.plex.tv, plex.direct, local Plex, and Netflix origins', () => {
    assert.equal(isAllowedHostOrigin('https://app.plex.tv'), true);
    assert.equal(isAllowedHostOrigin('https://192-0-2-1.example.plex.direct:32400'), true);
    assert.equal(isAllowedHostOrigin('http://localhost:32400'), true);
    assert.equal(isAllowedHostOrigin('http://127.0.0.1:32400'), true);
    assert.equal(isAllowedHostOrigin('https://www.netflix.com'), true);
  });

  it('rejects untrusted origins and downgraded app.plex.tv / netflix.com', () => {
    assert.equal(isAllowedHostOrigin('https://evil.com'), false);
    assert.equal(isAllowedHostOrigin('https://plex.direct.evil.com'), false);
    assert.equal(isAllowedHostOrigin('http://app.plex.tv'), false);
    assert.equal(isAllowedHostOrigin('http://www.netflix.com'), false);
    assert.equal(isAllowedHostOrigin(''), false);
    assert.equal(isAllowedHostOrigin(null), false);
  });
});

describe('Netflix & playback sync helpers', () => {
  it('detects site from origin', () => {
    assert.equal(detectSite('https://www.netflix.com'), 'netflix');
    assert.equal(detectSite('https://app.plex.tv'), 'plex');
    assert.equal(detectSite('https://example.com'), 'unknown');
  });

  it('extracts numeric watch IDs from Netflix watch URLs', () => {
    assert.equal(extractNetflixWatchId('https://www.netflix.com/watch/80057281?trackId=123'), '80057281');
    assert.equal(extractNetflixWatchId('https://www.netflix.com/browse'), '');
    assert.equal(extractNetflixWatchId('https://evil.com/watch/80057281'), '');
  });

  it('applies drift thresholds per playback action', () => {
    assert.equal(shouldSeekForSync(10, 10.8, 'seek'), false);
    assert.equal(shouldSeekForSync(10, 11.4, 'seek'), true);
    assert.equal(shouldSeekForSync(10, 11.2, 'pause'), false);
    assert.equal(shouldSeekForSync(10, 12.0, 'play'), true);
    assert.equal(shouldSeekForSync(10, 12.5, 'sync-check'), false);
    assert.equal(shouldSeekForSync(10, 14.0, 'sync-check'), true);
    assert.equal(shouldSeekForSync(-1, 10, 'seek'), false);
  });
});

describe('isValidMessage', () => {
  it('accepts exact origin, source, and envelope', () => {
    const src = {};
    const event = {
      origin: PLEX_ORIGIN,
      source: src,
      data: createEnvelope('same-couch:host-state', { mode: 'pip' }),
    };
    assert.equal(isValidMessage(event, PLEX_ORIGIN, src), true);
  });

  it('rejects wrong origin, wrong source, or bad envelope', () => {
    const src = {};
    const goodData = createEnvelope('same-couch:init', { mode: 'docked' });
    assert.equal(isValidMessage({ origin: 'https://evil.example', source: src, data: goodData }, PLEX_ORIGIN, src), false);
    assert.equal(isValidMessage({ origin: PLEX_ORIGIN, source: {}, data: goodData }, PLEX_ORIGIN, src), false);
    assert.equal(isValidMessage({ origin: PLEX_ORIGIN, source: src, data: { source: 'other', type: 'x' } }, PLEX_ORIGIN, src), false);
    assert.equal(isValidMessage({ origin: PLEX_ORIGIN, source: src, data: { source: 'same-couch', type: '' } }, PLEX_ORIGIN, src), false);
  });
});

describe('parseDataEnvelope', () => {
  it('parses valid chat message JSON and preserves XSS strings safely as plain text', () => {
    const payload = JSON.stringify({
      type: 'chat',
      id: 'm1',
      sender: 'Alex',
      text: '<img src=x onerror=alert(1)>',
      ts: 123456,
    });
    const parsed = parseDataEnvelope(payload);
    assert.deepEqual(parsed, {
      type: 'chat',
      id: 'm1',
      sender: 'Alex',
      text: '<img src=x onerror=alert(1)>',
      ts: 123456,
    });
  });

  it('truncates oversized chat text and rejects empty chat', () => {
    const huge = parseDataEnvelope({ type: 'chat', text: 'x'.repeat(MAX_CHAT_LENGTH + 250) });
    assert.equal(huge.text.length, MAX_CHAT_LENGTH);
    assert.equal(parseDataEnvelope({ type: 'chat', text: '   ' }), null);
  });

  it('validates media-state, typing, request-call, ping, pong', () => {
    assert.equal(parseDataEnvelope({ type: 'media-state', audioEnabled: 1, videoEnabled: 0, displayName: 'A' }).audioEnabled, true);
    assert.equal(parseDataEnvelope({ type: 'media-state', audioEnabled: 1, videoEnabled: 0 }).videoEnabled, false);
    assert.equal(parseDataEnvelope({ type: 'typing', isTyping: true }).isTyping, true);
    assert.equal(parseDataEnvelope({ type: 'request-call' }).type, 'request-call');
    assert.equal(parseDataEnvelope({ type: 'ping' }).type, 'ping');
    assert.equal(parseDataEnvelope({ type: 'pong' }).type, 'pong');
  });

  it('rejects malformed JSON and unknown message types', () => {
    assert.equal(parseDataEnvelope('{not json'), null);
    assert.equal(parseDataEnvelope({ type: 'eval', code: '1+1' }), null);
    assert.equal(parseDataEnvelope(['chat']), null);
  });

  it('validates react and burst envelopes', () => {
    assert.deepEqual(
      parseDataEnvelope({ type: 'react', messageId: 'm1', emoji: '❤️', active: false, ts: 9 }),
      { type: 'react', messageId: 'm1', emoji: '❤️', active: false, ts: 9 }
    );
    assert.equal(parseDataEnvelope({ type: 'react', messageId: 'm1', emoji: '💩' }), null);
    assert.equal(parseDataEnvelope({ type: 'react', messageId: '', emoji: '❤️' }), null);

    assert.deepEqual(parseDataEnvelope({ type: 'burst', kind: 'heart', ts: 10 }), {
      type: 'burst',
      kind: 'heart',
      ts: 10,
    });
    assert.equal(parseDataEnvelope({ type: 'burst', kind: 'confetti' }), null);
  });

  it('validates playback sync envelopes', () => {
    assert.deepEqual(
      parseDataEnvelope({ type: 'playback', action: 'pause', time: 123.4, watchId: '80057281', ts: 5 }),
      { type: 'playback', action: 'pause', time: 123.4, watchId: '80057281', ts: 5 }
    );
    assert.equal(parseDataEnvelope({ type: 'playback', action: 'rewind', time: 10 }), null);
    assert.equal(parseDataEnvelope({ type: 'playback', action: 'seek', time: -5 }), null);
    assert.equal(
      parseDataEnvelope({ type: 'playback', action: 'play', time: 10, watchId: 'not-digits', ts: 6 }).watchId,
      ''
    );
  });
});

describe('isEmojiOnly', () => {
  it('detects 1–3 standalone emoji graphemes', () => {
    assert.equal(isEmojiOnly('❤️'), true);
    assert.equal(isEmojiOnly('  😭 🌸  '), true);
    assert.equal(isEmojiOnly('❤️ 😂 🥺'), true);
  });

  it('rejects plain text, digits, empty strings, and 4+ emoji', () => {
    assert.equal(isEmojiOnly('hello ❤️'), false);
    assert.equal(isEmojiOnly('123'), false);
    assert.equal(isEmojiOnly(''), false);
    assert.equal(isEmojiOnly('❤️ 😂 🥺 🌸'), false);
  });
});

describe('parseRichSegments', () => {
  it('parses bold, italic, inline code, and safe http/https links', () => {
    assert.deepEqual(parseRichSegments('hi **love** _cute_ *cozy* `ok` https://example.com/a.'), [
      { type: 'text', value: 'hi ' },
      { type: 'bold', value: 'love' },
      { type: 'text', value: ' ' },
      { type: 'italic', value: 'cute' },
      { type: 'text', value: ' ' },
      { type: 'italic', value: 'cozy' },
      { type: 'text', value: ' ' },
      { type: 'code', value: 'ok' },
      { type: 'text', value: ' ' },
      { type: 'link', value: 'https://example.com/a', href: 'https://example.com/a' },
      { type: 'text', value: '.' },
    ]);
  });

  it('leaves underscores inside identifiers and unsafe schemes/HTML as plain text', () => {
    assert.deepEqual(parseRichSegments('foo_bar_baz'), [{ type: 'text', value: 'foo_bar_baz' }]);
    assert.deepEqual(parseRichSegments('javascript:alert(1)'), [
      { type: 'text', value: 'javascript:alert(1)' },
    ]);
    assert.deepEqual(parseRichSegments('<img src=x onerror=alert(1)>'), [
      { type: 'text', value: '<img src=x onerror=alert(1)>' },
    ]);
  });
});

describe('clampPipBounds', () => {
  it('enforces minimum size and clamps inside viewport', () => {
    const clamped = clampPipBounds(
      { x: 5000, y: -50, width: 100, height: 100 },
      { width: 1280, height: 720 }
    );
    assert.equal(clamped.width, MIN_PIP_SIZE.width);
    assert.equal(clamped.height, MIN_PIP_SIZE.height);
    assert.equal(clamped.y, 8);
    assert.equal(clamped.x, 1280 - MIN_PIP_SIZE.width - 8);
  });

  it('caps size to fit small viewports', () => {
    const clamped = clampPipBounds(
      { x: 0, y: 0, width: 9999, height: 9999 },
      { width: 800, height: 600 }
    );
    assert.equal(clamped.width, 784);
    assert.equal(clamped.height, 584);
    assert.equal(clamped.x, 8);
    assert.equal(clamped.y, 8);
  });
});
