import { plainText, referenceList } from '../../shared/social-text.js';
import type { RecapContent, RecapSection } from '../../shared/recap.js';
import { BOOK_NAMES, analyzeSpokenReferences, continueSpokenReference, normalizeReference, type ParsedReference } from './scripture-reference.js';

// The scriptures used in a sermon, for the Social set's last page. They come
// from the recap and from what was said, never from AI. A wrong verse on a
// public post is worse than a missing one, so speech has to be explicit.
const BOOK_PATTERN = [...BOOK_NAMES].sort((a, b) => b.length - a.length).map(name => name === 'Psalms' ? 'Psalms?' : name.replace(/ /g, '\\s+')).join('|');
const WRITTEN = `(?<![\\p{L}\\p{N}])(?:${BOOK_PATTERN})\\s+\\d{1,3}(?:\\s*:\\s*\\d{1,3}(?:\\s*[-–]\\s*\\d{1,3})?|\\s*[-–]\\s*\\d{1,3})?(?!\\d)`;
/** Bible references written in a text, in order, without repeats. */
export function referencesIn(value: string) {
  const found = new Map<string, string>();
  for (const match of value.matchAll(new RegExp(WRITTEN, 'gu'))) {
    const reference = match[0].replace(/\s+/g, ' ').replace(/\s*:\s*/g, ':').replace(/\s*([-–])\s*/g, '$1');
    found.set(reference.toLowerCase(), reference);
  }
  return [...found.values()];
}

export const SCRIPTURE_LINE_MAX = 160, SCRIPTURES_MAX = 24;
const NOTE_MAX = 90;
interface Passage { ref: string; note: string; book?: string; chapter?: number; lastChapter?: number; verse?: number; end?: number }
const PARTS = /^(.+?) (\d{1,3})(?::(\d{1,3})(?:[-–](\d{1,3}))?|[-–](\d{1,3}))?$/;
const written = (reference: string, note = ''): Passage => {
  const match = PARTS.exec(reference);
  if (!match) return { ref: reference, note };
  // One psalm is "Psalm 145", however the recap put it.
  const book = match[1] === 'Psalms' ? 'Psalm' : match[1], [chapter, verse, end, lastChapter] = match.slice(2).map(part => part === undefined ? undefined : Number(part));
  return { book, chapter, verse, end, lastChapter, note, ref: `${book} ${chapter}${verse === undefined ? '' : `:${verse}`}${end ?? lastChapter ? `–${end ?? lastChapter}` : ''}` };
};
const spoken = ({ book, chapter, verse, endVerse }: ParsedReference) => written(`${BOOK_NAMES[book - 1]} ${chapter}${verse === undefined ? '' : `:${verse}${endVerse ? `-${endVerse}` : ''}`}`);

// A recap reports how a verse was used: "Cited to show that God is faithful". The card keeps what it says.
const REPORT = new RegExp('^(?:(?:the|a) (?:preacher|speaker|pastor|sermon|message) )?(?:(?:also|briefly|was|were|is) )*(?:cited|quoted|referenced|mentioned|used|read|given|shared|referred to|alluded to)(?: (?:this|the|it|here|briefly|as part)(?: (?:passage|verse|scripture|chapter|text|psalm))?| by the (?:preacher|speaker)| in the (?:sermon|message))* '
  + '(?:(?:in|as) (?:connection|relation|reference|support) (?:with|to|of)|in (?:the |a )?(?:context|discussion|teaching|course) (?:of|about|on)|to (?:show|explain|illustrate|support|emphasi[sz]e|teach|describe|highlight|demonstrate|affirm|stress|underline|reinforce|encourage)(?: that)?|as|when|while|about|regarding|concerning|for)[,:]? ', 'iu');
/** The first sentence of a note, or its first clause, when it is short enough for a card. */
function shortNote(value: string) {
  const clean = plainText(value).replace(/^[\s,;:.–—-]+/u, '').replace(REPORT, ''), sentence = (/^.+?[.!?](?=\s+[\p{Lu}“"‘'(]|$)/u.exec(clean)?.[0] ?? clean).replace(/[\s.;,:]+$/u, '');
  const clause = sentence.length <= NOTE_MAX ? sentence : sentence.slice(0, NOTE_MAX + 1).replace(/[,;:–—][^,;:–—]*$/u, '');
  if (clause.length > NOTE_MAX || clause.length < 3) return '';
  return clause[0].toLocaleUpperCase() + clause.slice(1);
}
/** One line of the recap's references: "Genesis 1:26 - God gave man dominion." */
function referenceLine(line: string): Passage[] {
  const refs = referencesIn(line);
  if (!refs.length) return analyzeSpokenReferences(line).references.filter(reference => reference.chapter).map(spoken);
  const lead = new RegExp(`^\\s*(?:${WRITTEN})(?:\\s*(?:,|;|&|and)\\s*(?:(?:${WRITTEN})|\\d+(?::\\d+)?(?:\\s*[-–]\\s*\\d+)?))*\\s*(?:[-–—:]|\\()\\s*(.+?)\\)?\\s*$`, 'u').exec(line)?.[1];
  const tail = lead ? undefined : new RegExp(`^(.+?)\\s*\\(\\s*(?:${WRITTEN})[^()]*\\)\\s*\\.?\\s*$`, 'u').exec(line)?.[1];
  return refs.map((ref, index) => written(ref, index ? '' : shortNote(lead ?? tail ?? '')));
}

/** A phrase that stops at a book, "Let us look at Isaiah", so the next one can carry its chapter. */
const LAST_BOOK = new RegExp(`(?:^|\\s)(${BOOK_PATTERN})[\\s.,…]*$`, 'iu');
function unfinished(phrase: string): ParsedReference | null {
  const name = LAST_BOOK.exec(phrase)?.[1].replace(/\s+/g, ' ').toLowerCase(), book = BOOK_NAMES.findIndex(item => item.toLowerCase() === (name === 'psalm' ? 'psalms' : name)) + 1;
  return book ? { book, complete: false } : null;
}
const MENTION = new RegExp(`\\b(?:chapter|verses?|${BOOK_PATTERN})\\b`, 'iu');
/** Passages a speaker named out loud. "Genesis chapter 1, one of the first things" is a chapter, not a verse. */
export function spokenScriptures(transcript: string): string[] {
  const found: string[] = [];
  let open: ParsedReference | null = null;
  for (const phrase of transcript.split(/\n+/)) {
    if (!phrase.trim()) continue;
    if (!MENTION.test(phrase)) { open = null; continue; }
    const continued: ReturnType<typeof analyzeSpokenReferences> | null = open && continueSpokenReference(open, phrase), said = analyzeSpokenReferences(phrase), result = continued?.references.length ? continued : said;
    open = unfinished(phrase) ?? said.references.at(-1) ?? null;
    if (result.invalid || result.negated) continue;
    const value = normalizeReference(phrase);
    for (const reference of result.references) {
      const { book, chapter, verse } = reference;
      if (!chapter) continue;
      const name = BOOK_NAMES[book - 1].replace(/ /g, '\\s+').replace(/^Psalms$/, 'Psalms?');
      if (verse !== undefined && new RegExp(`(?::\\s*|\\b(?:verses?|v)\\s+)${verse}(?!\\d)`).test(value)) found.push(spoken(reference).ref);
      else if (new RegExp(`\\bchapter\\s+${chapter}(?!\\d)`).test(value) || new RegExp(`\\b${name}\\s+${chapter}(?!\\d)`, 'i').test(phrase)) found.push(spoken({ ...reference, verse: undefined, endVerse: undefined }).ref);
    }
  }
  return [...new Set(found)];
}

/** A verse stands for its chapter and a range for its verses, unless the recap says something about them. */
const covers = (a: Passage, b: Passage) => !b.note && a.book !== undefined && a.book === b.book && a.chapter === b.chapter && a.verse !== undefined
  && (b.verse === undefined ? b.lastChapter === undefined : a.end !== undefined && a.verse <= b.verse && (b.end ?? b.verse) <= a.end);
const comparable = (value: string) => value.toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
const sectionLines = (section: RecapSection) => [...section.paragraphs, ...section.points].flatMap(value => value.split('\n'));

/** Every scripture used in the sermon, as the lines of the Scriptures page: "Genesis 1:26 — God gives people dominion". */
export function sermonScriptures(content: RecapContent, transcript = ''): string[] {
  const list: Passage[] = [];
  const add = (next: Passage) => {
    const same = list.find(item => comparable(item.ref) === comparable(next.ref));
    if (same) { same.note ||= next.note; return; }
    if (list.some(item => covers(item, next))) return;
    const at = list.findIndex(item => covers(next, item));
    if (at < 0) list.push(next);
    else list.splice(0, list.length, ...list.flatMap((item, index) => index === at ? [next] : covers(next, item) ? [] : [item]));
  };
  // The main scripture leads. Someone typed it, so a form this station cannot read still counts.
  for (const part of referenceList(content.mainScripture, 8)) {
    const known = referenceLine(part);
    if (known.length) known.forEach(add); else if (/\d/.test(part)) add({ ref: part.slice(0, 60), note: '' });
  }
  for (const section of content.sections.filter(section => section.kind === 'references')) sectionLines(section).flatMap(referenceLine).forEach(add);
  for (const section of content.sections.filter(section => section.kind !== 'references')) referencesIn([section.heading, ...sectionLines(section)].join('\n')).map(ref => written(ref)).forEach(add);
  for (const reference of spokenScriptures(transcript)) add(written(reference));
  return list.slice(0, SCRIPTURES_MAX).map(({ ref, note }) => (note ? `${ref} — ${note}` : ref).slice(0, SCRIPTURE_LINE_MAX));
}
