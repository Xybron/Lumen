// Text helpers for the Social set. Words wrapped in *stars* are the words a
// style highlights; everything else is plain text and always escaped.
import { escapeHTML } from './social-art.js';

export const plainText = text => String(text ?? '').replace(/\*/g, '').replace(/\s+/g, ' ').trim();
/** Escaped HTML with each *starred* run wrapped in `tag`. A lone star is dropped. */
export function richText(text, tag = 'em') {
  const parts = String(text ?? '').replace(/\s+/g, ' ').trim().split('*');
  if (parts.length % 2 === 0) parts[parts.length - 2] += parts.pop();
  return parts.map((part, index) => index % 2 ? (part ? `<${tag}>${escapeHTML(part)}</${tag}>` : '') : escapeHTML(part)).join('');
}
/** The cover title as lead, accent and tail. Without stars the last word is the accent. */
export function titleParts(title) {
  const text = String(title ?? '').trim(), match = /^([^*]*)\*([^*]+)\*(.*)$/s.exec(text);
  if (match) return { lead: plainText(match[1]), accent: plainText(match[2]), tail: plainText(match[3]) };
  const words = plainText(text).split(' ').filter(Boolean);
  if (words.length < 2) return { lead: '', accent: words[0] ?? '', tail: '' };
  return { lead: words.slice(0, -1).join(' '), accent: words.at(-1), tail: '' };
}
/** A hook as two lines: the starred phrase or its last sentence becomes the second. */
export function hookLines(hook) {
  const text = String(hook ?? '').trim(), match = /^([^*]*)\*([^*]+)\*(.*)$/s.exec(text);
  if (match && plainText(match[1])) return [plainText(match[1]), plainText(match[2] + match[3])];
  const plain = plainText(text), split = plain.search(/[.!?…]\s+\S/);
  return split > 0 ? [plain.slice(0, split + 1), plain.slice(split + 1).trim()] : [plain, ''];
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = n => String(n).padStart(2, '0');
/** Service date labels. Unknown formats pass through unchanged. */
export function serviceDate(value) {
  const text = plainText(value);
  if (!text) return null;
  let date = null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) date = { y: Number(iso[1]), m: Number(iso[2]) - 1, d: Number(iso[3]) };
  else if (/\d{4}/.test(text) && Number.isFinite(Date.parse(text))) { const parsed = new Date(Date.parse(text)); date = { y: parsed.getFullYear(), m: parsed.getMonth(), d: parsed.getDate() }; }
  if (!date || !MONTHS[date.m]) return { long: text, short: text, month: text, day: text };
  return { long: `${date.d} ${MONTHS[date.m]} ${date.y}`, short: `${pad(date.d)}.${pad(date.m + 1)}.${String(date.y).slice(2)}`, month: `${MONTHS[date.m]} ${date.y}`, day: `${date.d} ${MONTHS[date.m]}` };
}
const HONORIFIC = /^(rev(erend)?|rt|very|dr|pastor|ps|bishop|apostle|prophet(ess)?|evangelist|elder|deacon(ess)?|minister|mr|mrs|ms|miss|prof(essor)?|sis(ter)?|bro(ther)?|hon|sr|jr)\.?$/i;
/** Two initials for an avatar, skipping titles such as Rev. or Dr. */
export function initials(name) {
  const words = plainText(name).split(' ').filter(word => word && !HONORIFIC.test(word));
  if (!words.length) return '';
  const first = Array.from(words[0])[0] ?? '', last = words.length > 1 ? Array.from(words.at(-1))[0] ?? '' : '';
  return (first + last).toLocaleUpperCase();
}
/** "Genesis 1:26; Psalm 145 and Numbers 13" as a list. */
export function referenceList(text, limit = 6) {
  return plainText(text).split(/\s*(?:;|,(?!\d)|·|•|\|| and | & )\s*/i).map(part => part.trim()).filter(Boolean).slice(0, limit);
}
const PLACE = /^(.+?)\s+(\d+(?::\d+(?:[–-]\d+)?(?:,\s*\d+(?:[–-]\d+)?)*)?)$/;
/** One line of the Scriptures page: "Genesis 1:26 — God gives people dominion". The note is optional. */
export function scriptureLine(line) {
  const text = plainText(line), at = /\s+[—–-]\s+(?!\d)/.exec(text);
  const ref = at ? text.slice(0, at.index) : text, match = PLACE.exec(ref);
  return { ref, note: at ? text.slice(at.index + at[0].length) : '', book: match ? match[1] : ref, place: match ? match[2] : '' };
}
/** A numbered book stays on one line: 1 John never breaks after its number. */
export const wholeBooks = text => String(text ?? '').replace(/(^|[;,(]\s*|\s)([123]) (?=\p{L})/gu, '$1$2\u00a0');
export const referenceHTML = text => escapeHTML(wholeBooks(text));
