export const PLEX_ORIGIN = 'https://app.plex.tv';
export const NETFLIX_ORIGIN = 'https://www.netflix.com';
export const VALID_PLAYBACK_ACTIONS = Object.freeze(['play', 'pause', 'seek', 'sync-check']);
const PLEX_DIRECT_ORIGIN_RE = /^https:\/\/(?:[a-z0-9-]+\.)+plex\.direct(?::\d+)?$/i;
const NETFLIX_WATCH_RE = /^https:\/\/www\.netflix\.com\/watch\/(\d{1,20})(?:[/?#]|$)/i;

/**
 * Checks whether a postMessage sender origin belongs to an allowed Plex or Netflix host.
 */
export function isAllowedHostOrigin(origin) {
  if (typeof origin !== 'string') return false;
  if (origin === PLEX_ORIGIN || origin === NETFLIX_ORIGIN) return true;
  if (origin === 'http://localhost:32400' || origin === 'http://127.0.0.1:32400') return true;
  return PLEX_DIRECT_ORIGIN_RE.test(origin);
}

/**
 * Identifies the host streaming site from its origin.
 */
export function detectSite(origin) {
  if (origin === NETFLIX_ORIGIN) return 'netflix';
  if (isAllowedHostOrigin(origin)) return 'plex';
  return 'unknown';
}

/**
 * Extracts the numeric Netflix watch ID from a /watch/<id> URL, or '' otherwise.
 */
export function extractNetflixWatchId(url) {
  if (typeof url !== 'string') return '';
  const match = url.match(NETFLIX_WATCH_RE);
  return match ? match[1] : '';
}

/**
 * Decides whether local playback should seek to match the partner's timestamp
 * without causing stutter or seek ping-pong loops.
 */
export function shouldSeekForSync(localTime, targetTime, action) {
  if (!Number.isFinite(localTime) || !Number.isFinite(targetTime)) return false;
  if (localTime < 0 || targetTime < 0) return false;
  const drift = Math.abs(localTime - targetTime);
  switch (action) {
    case 'seek':
      return drift > 1.0;
    case 'play':
    case 'pause':
      return drift > 1.5;
    case 'sync-check':
      return drift > 3.0;
    default:
      return false;
  }
}
export const MESSAGE_SOURCE = 'same-couch';
export const SIDEBAR_WIDTH = 320;
export const DEFAULT_PIP_BOUNDS = Object.freeze({
  x: 24,
  y: 24,
  width: 320,
  height: 440,
});
export const MIN_PIP_SIZE = Object.freeze({
  width: 260,
  height: 320,
});
export const VALID_MODES = Object.freeze(['docked', 'pip', 'collapsed']);
export const VALID_BG_MODES = Object.freeze(['animated', 'static', 'solid']);
export const MAX_CHAT_LENGTH = 1000;
export const MAX_NAME_LENGTH = 32;
export const MAX_ROOM_LENGTH = 32;
export const ALLOWED_REACTIONS = Object.freeze(['❤️', '😂', '🥺', '🌸']);
export const ALLOWED_BURSTS = Object.freeze(['heart']);

const COZY_ADJECTIVES = [
  'sakura',
  'blush',
  'twilight',
  'velvet',
  'sleepy',
  'plum',
  'moss',
  'petal',
  'lantern',
  'starry',
];

const COZY_NOUNS = [
  'couch',
  'pond',
  'bento',
  'blanket',
  'tea',
  'garden',
  'grove',
  'cinema',
  'mochi',
  'cloud',
];

/**
 * Normalizes a user-entered room code into a safe PeerJS-friendly slug.
 * Returns an empty string when no alphanumeric characters remain.
 */
export function normalizeRoomCode(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_ROOM_LENGTH)
    .replace(/-+$/g, '');
}

/**
 * Derives the deterministic 2-slot PeerJS IDs for a room code.
 * Returns null if the room code is invalid/empty.
 */
export function deriveSlotIds(roomCode) {
  const room = normalizeRoomCode(roomCode);
  if (!room) return null;
  return {
    room,
    slot1: `samecouch-${room}-1`,
    slot2: `samecouch-${room}-2`,
  };
}

/**
 * Generates a cozy two-word + 2-digit room code (e.g. "sakura-couch-42").
 */
export function generateCozyRoomCode(randomFn = Math.random) {
  const pick = (list) => list[Math.floor(randomFn() * list.length) % list.length];
  const digits = String(Math.floor(randomFn() * 90) + 10);
  return `${pick(COZY_ADJECTIVES)}-${pick(COZY_NOUNS)}-${digits}`;
}

/**
 * Creates a Same Couch postMessage envelope.
 */
export function createEnvelope(type, payload = {}) {
  return {
    source: MESSAGE_SOURCE,
    type,
    payload,
  };
}

/**
 * Validates an incoming MessageEvent's origin, optional source window,
 * and Same Couch envelope shape.
 */
export function isValidMessage(event, expectedOrigin, expectedSource) {
  if (!event || typeof event !== 'object') return false;
  if (event.origin !== expectedOrigin) return false;
  if (expectedSource !== undefined && event.source !== expectedSource) return false;
  const data = event.data;
  if (!data || typeof data !== 'object') return false;
  if (data.source !== MESSAGE_SOURCE) return false;
  if (typeof data.type !== 'string' || data.type.length === 0) return false;
  if (data.payload !== undefined && (data.payload === null || typeof data.payload !== 'object')) {
    return false;
  }
  return true;
}

function clampString(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

const graphemeSegmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;
const EMOJI_GRAPHEME_RE = /\p{Extended_Pictographic}/u;

/**
 * Returns true if the message contains only 1–3 standalone emoji graphemes.
 */
export function isEmojiOnly(text) {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  const parts = graphemeSegmenter
    ? [...graphemeSegmenter.segment(trimmed)].map((s) => s.segment)
    : [...trimmed];
  const nonSpace = parts.filter((g) => !/^\s+$/.test(g));
  if (nonSpace.length === 0 || nonSpace.length > 3) return false;
  return nonSpace.every((g) => EMOJI_GRAPHEME_RE.test(g));
}

const RICH_TOKEN_RE =
  /(`[^`\n]+`)|(https?:\/\/[^\s<]+)|(\*\*[^*\n]+?\*\*)|(\*[^*\s][^*\n]*?\*|\*[^*\s]\*)|((?<![\p{L}\p{N}_])_[^_\s][^_\n]*?_(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])_[^_\s]_(?![\p{L}\p{N}_]))/gu;

function splitTrailingPunctuation(url) {
  let clean = url;
  let trailing = '';
  while (/[.,!?;:)'"\]]$/.test(clean)) {
    const ch = clean.at(-1);
    if (ch === ')' && (clean.match(/\(/g) || []).length >= (clean.match(/\)/g) || []).length) {
      break;
    }
    trailing = ch + trailing;
    clean = clean.slice(0, -1);
  }
  return { clean, trailing };
}

/**
 * Tokenizes plain chat text into safe inline rich-text segments (zero HTML parsing).
 * Only http: and https: URLs become links.
 */
export function parseRichSegments(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const segments = [];
  let lastIndex = 0;

  for (const match of text.matchAll(RICH_TOKEN_RE)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, idx) });
    }

    const [full, codeTok, urlTok, boldTok, starItalicTok, underItalicTok] = match;
    if (codeTok) {
      segments.push({ type: 'code', value: codeTok.slice(1, -1) });
    } else if (urlTok) {
      const { clean, trailing } = splitTrailingPunctuation(urlTok);
      let validHref = null;
      try {
        const parsed = new URL(clean);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          validHref = parsed.href;
        }
      } catch {
        validHref = null;
      }
      if (validHref) {
        segments.push({ type: 'link', value: clean, href: validHref });
        if (trailing) segments.push({ type: 'text', value: trailing });
      } else {
        segments.push({ type: 'text', value: full });
      }
    } else if (boldTok) {
      segments.push({ type: 'bold', value: boldTok.slice(2, -2) });
    } else if (starItalicTok) {
      segments.push({ type: 'italic', value: starItalicTok.slice(1, -1) });
    } else if (underItalicTok) {
      segments.push({ type: 'italic', value: underItalicTok.slice(1, -1) });
    }

    lastIndex = idx + full.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return segments;
}

/**
 * Parses and validates an RTCDataChannel payload (object or JSON string).
 * Returns null for unrecognized or malformed messages.
 */
export function parseDataEnvelope(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

  const ts = typeof obj.ts === 'number' && Number.isFinite(obj.ts) ? obj.ts : Date.now();

  switch (obj.type) {
    case 'chat': {
      const text = clampString(obj.text, MAX_CHAT_LENGTH);
      if (!text) return null;
      const id =
        typeof obj.id === 'string' && obj.id.length > 0
          ? obj.id.slice(0, 64)
          : `${ts}-${Math.random().toString(36).slice(2, 8)}`;
      const sender = clampString(obj.sender, MAX_NAME_LENGTH) || 'Partner';
      return { type: 'chat', id, sender, text, ts };
    }
    case 'media-state': {
      return {
        type: 'media-state',
        audioEnabled: Boolean(obj.audioEnabled),
        videoEnabled: Boolean(obj.videoEnabled),
        hasLocalMedia: obj.hasLocalMedia === undefined ? true : Boolean(obj.hasLocalMedia),
        displayName: clampString(obj.displayName, MAX_NAME_LENGTH) || 'Partner',
        ts,
      };
    }
    case 'typing': {
      return {
        type: 'typing',
        isTyping: Boolean(obj.isTyping),
        ts,
      };
    }
    case 'request-call': {
      return { type: 'request-call', ts };
    }
    case 'ping': {
      return { type: 'ping', ts };
    }
    case 'pong': {
      return { type: 'pong', ts };
    }
    case 'react': {
      const messageId =
        typeof obj.messageId === 'string' ? obj.messageId.trim().slice(0, 64) : '';
      if (!messageId || !ALLOWED_REACTIONS.includes(obj.emoji)) return null;
      return {
        type: 'react',
        messageId,
        emoji: obj.emoji,
        active: obj.active === undefined ? true : Boolean(obj.active),
        ts,
      };
    }
    case 'burst': {
      const kind = obj.kind === undefined ? 'heart' : obj.kind;
      if (!ALLOWED_BURSTS.includes(kind)) return null;
      return { type: 'burst', kind, ts };
    }
    case 'playback': {
      if (!VALID_PLAYBACK_ACTIONS.includes(obj.action)) return null;
      const time = Number(obj.time);
      if (!Number.isFinite(time) || time < 0) return null;
      const rawWatchId = typeof obj.watchId === 'string' ? obj.watchId.trim() : '';
      const watchId = /^\d{1,20}$/.test(rawWatchId) ? rawWatchId : '';
      return { type: 'playback', action: obj.action, time, watchId, ts };
    }
    default:
      return null;
  }
}

/**
 * Clamps Floating PiP bounds so the panel always stays within the viewport
 * and above minimum usable dimensions.
 */
export function clampPipBounds(bounds, viewport, margin = 8) {
  const vw = Math.max(1, Number(viewport?.width) || 1280);
  const vh = Math.max(1, Number(viewport?.height) || 720);
  const m = Math.max(0, Number(margin) || 0);

  const maxW = Math.max(MIN_PIP_SIZE.width, vw - m * 2);
  const maxH = Math.max(MIN_PIP_SIZE.height, vh - m * 2);

  const rawW = Number(bounds?.width);
  const rawH = Number(bounds?.height);
  const width = Math.round(
    Math.min(Math.max(Number.isFinite(rawW) ? rawW : DEFAULT_PIP_BOUNDS.width, MIN_PIP_SIZE.width), maxW)
  );
  const height = Math.round(
    Math.min(Math.max(Number.isFinite(rawH) ? rawH : DEFAULT_PIP_BOUNDS.height, MIN_PIP_SIZE.height), maxH)
  );

  const maxX = Math.max(m, vw - width - m);
  const maxY = Math.max(m, vh - height - m);

  const rawX = Number(bounds?.x);
  const rawY = Number(bounds?.y);
  const x = Math.round(
    Math.min(Math.max(Number.isFinite(rawX) ? rawX : maxX, m), maxX)
  );
  const y = Math.round(
    Math.min(Math.max(Number.isFinite(rawY) ? rawY : maxY, m), maxY)
  );

  return { x, y, width, height };
}
