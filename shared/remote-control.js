// Shared remote links: what a link can control, how long it lasts, and the limits that the
// station, the desktop and the phone page agree on. Types are in remote-control.d.ts.
// The link itself and the private connection behind it are in remote-link.js.

/** The public address phones open. The installed app drops LUMEN_* settings, so it is fixed here. */
export const REMOTE_ORIGIN = 'https://remote.lumenlive.app';
/** The version of the messages inside the connection. The page updates for everyone at once and
 * stations don't, so the page keeps speaking every version still in use. */
export const REMOTE_MESSAGES = 1;

export const REMOTE_AREAS = Object.freeze(['scenes', 'scripture', 'lyrics', 'notes', 'slides', 'audio']);
export const REMOTE_AREA_NAMES = Object.freeze({
  scenes: 'Scenes', scripture: 'Scripture', lyrics: 'Lyrics', notes: 'Notes', slides: 'Slides', audio: 'Main audio',
});
const AREA_OF_KIND = Object.freeze({
  scripture: 'scripture', lyrics: 'lyrics', notes: 'notes',
  presentation: 'slides', prayer: 'slides', announcement: 'slides',
});
/** Phones can't control timers yet. A kind this version doesn't know is never guessed. */
export const remoteAreaOf = kind => Object.hasOwn(AREA_OF_KIND, kind) ? AREA_OF_KIND[kind] : null;
/** The areas in their fixed order, whatever order they were chosen in. */
export const remoteAreasOf = areas => REMOTE_AREAS.filter(area => areas === 'all' || Array.isArray(areas) && areas.includes(area));
export function describeRemoteAreas(areas) {
  const names = areas === 'all' ? [] : remoteAreasOf(areas).map(area => REMOTE_AREA_NAMES[area]);
  return areas === 'all' ? 'Everything' : names.length ? names.join(', ') : 'Nothing';
}

export const REMOTE_LIMITS = Object.freeze({
  /** At most `waiting` people ask to join one link at a time, and `waitingAll` this whole station. */
  links: 20, phones: 16, waiting: 10, waitingAll: 20, people: 30, name: 40, device: 24,
  /** Phones a link remembers. The one away longest is forgotten first, and everyone after half a year. */
  known: 60, forgetMs: 180 * 86_400_000,
  /** Phones that receive live pictures at once. The rest keep their buttons. */
  pictures: 8,
  /** Characters and words in one search. Forty short words would hold the station up for 0.2 seconds. */
  search: 80, searchWords: 8,
  /** A tap that took longer than this to arrive is refused, never applied late. */
  lateMs: 5000,
  /** How long someone keeps an area after they leave its page, and after their phone disappears. */
  holdAwayMs: 60_000, holdLostMs: 10_000,
  /** How long a phone that lost its connection can come back to the same visit. */
  returnMs: 45_000,
});

/** What an action changes. The newest tap for a target wins, on the phone and on the station. */
export function remoteTargetOf(action) {
  switch (action.do) {
    case 'take': case 'program': return 'scenes';
    case 'audio': return 'muted' in action ? 'audio:muted' : 'audio:volume';
    case 'hold': return `hold:${action.area}`;
    case 'workflow': return 'workflow';
    default: return `channel:${action.channel}`;
  }
}

/** What someone typed as a name, made safe to show: one line, no invisible or direction-changing characters. */
export function cleanRemoteName(value, limit = REMOTE_LIMITS.name) {
  const text = String(value ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return [...text].slice(0, limit).join('').trim();
}

const NEW_DAY = 4, HOUR = 3_600_000;
/** When a link ends. A service day ends at 4:00 the next morning, so a watch-night service isn't
 * cut off at midnight, and "7 days" still covers the same weekday's service a week later. */
export function remoteEndsAt(until, now = Date.now()) {
  if (until === 'off') return null;
  const end = new Date(now);
  end.setHours(NEW_DAY, 0, 0, 0);
  if (end.getTime() > now) end.setDate(end.getDate() - 1);
  end.setDate(end.getDate() + (until === 'week' ? 8 : 1));
  if (end.getTime() - now < 6 * HOUR) end.setDate(end.getDate() + 1);
  return end.getTime();
}
