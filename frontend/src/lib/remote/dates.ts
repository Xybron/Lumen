import type { RemoteLink } from '../../../../shared/remote-control';

// Dates are in the computer's own language and always with the weekday, because people plan by Sundays.
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
/** 1 is tomorrow, also when the clocks change in between. */
const daysAway = (time: number, now: number) => Math.round((midnight(time) - midnight(now)) / DAY);
export const clockTime = (time: number) => new Date(time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
/** "4:00", for a sentence that says "morning" itself. */
const morningTime = (time: number) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).formatToParts(time)
  .filter(part => part.type !== 'dayPeriod').map(part => part.value).join('').trim();
const longDay = (time: number) => new Date(time).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const shortDay = (time: number) => new Date(time).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const beforeNoon = (time: number) => new Date(time).getHours() < 12;

/** "4:00 tomorrow morning", "Monday, January 4, 4:00 AM". */
export function endText(endsAt: number, now = Date.now()): string {
  const days = daysAway(endsAt, now);
  if (days === 0 || days === 1) return beforeNoon(endsAt) ? `${morningTime(endsAt)} ${days ? 'tomorrow' : 'this'} morning` : `${clockTime(endsAt)} ${days ? 'tomorrow' : 'today'}`;
  return `${longDay(endsAt)}, ${clockTime(endsAt)}`;
}
/** Whether it is over, the station says: this window may be on a computer whose clock is wrong. */
export function worksUntil({ endsAt, state }: Pick<RemoteLink, 'endsAt' | 'state'>, now = Date.now()): string {
  if (state === 'off') return endsAt !== null && endsAt <= now ? 'It’s off now, and gets a new end when you turn it on.' : `It’s off now. When it’s on, it works until ${endsAt === null ? 'you turn it off' : endText(endsAt, now)}.`;
  if (endsAt === null) return 'Works until you turn it off.';
  return state === 'expired' ? `Ended ${longDay(endsAt)}, ${clockTime(endsAt)}.` : `Works until ${endText(endsAt, now)}.`;
}
/** For a line in the list: "until Mon, Jan 4, 4:00 AM". */
export function shortEnd(endsAt: number, now = Date.now()): string {
  const days = daysAway(endsAt, now);
  return days === 0 || days === 1 ? `until ${clockTime(endsAt)} ${days ? 'tomorrow' : 'today'}` : `until ${shortDay(endsAt)}, ${clockTime(endsAt)}`;
}

const spans: [Intl.RelativeTimeFormatUnit, number][] = [['year', 365 * DAY], ['month', 30 * DAY], ['week', 7 * DAY], ['day', DAY], ['hour', HOUR], ['minute', MINUTE]];
// Part of an English sentence, so not in the computer's language.
const relative = new Intl.RelativeTimeFormat('en');
/** "3 weeks ago". */
export function ago(time: number, now = Date.now()): string {
  const [unit, size] = spans.find(([, size]) => now - time >= size) ?? [];
  return unit && size ? relative.format(-Math.floor((now - time) / size), unit) : 'just now';
}
