import type { SongSection } from '../../../../shared/worship';
import { partName } from '../../../../shared/song-parts.js';
import { joinSongLines } from './song-paste';

// Cleans a song without the internet and without guessing: what comes again is there once, and marks for
// the band such as "x2" or "(repeat)" go. Words that are there only once always stay.

interface Line { text: string; key: string }
interface Part { id: string; label: string; lines: Line[] }
interface Taken { repeats: number; marks: number }
export interface CleanSong extends Taken { verses: SongSection[] }

/** Lines with the same words are the same line, however they are written. */
const words = (line: string) => line.normalize('NFKC').toLocaleLowerCase().replace(/×/g, 'x').replace(/['’‘`´]/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

const PART = '(?:verses?|chorus|pre ?chorus|refrain|bridge|intro|outro|interlude|ending|tag|coda|vamp|hook|stanzas?)';
const TIMES = '(?:x ?\\d{1,2}|\\d{1,2} ?x|\\d{1,2} times|twice|thrice|bis)';
const markWords = new RegExp(`^(?:${TIMES}|(?:repeat|rpt)(?: (?:${TIMES}|${PART}|all|above|again|once|the|top|from|to|end|and|then|last|first|lines?|song|section|\\d{1,2}))*)$`);
const isMark = (text: string) => markWords.test(words(text));
/** A line that tells the band what to do, or that came along from a web page. */
const isMarkLine = (row: string) => !words(row) || isMark(row) || /^\[\s*repeat\b.*\]$/i.test(row) || /^repeat\s*[([]/i.test(row) ||
  new RegExp(`^repeat (?:the )?${PART}\\b`).test(words(row)) || /^(?:https?:\/\/|www\.)\S+$|^you might also like$|^\d*\s*embed$/i.test(row);

const headingWords = new RegExp(`^(${PART})( \\d{1,2})?(?: (?:${PART}|${TIMES}|again|all|both|everyone|choir|leader|lead|men|women|ladies|solo))*$`);
/** "Chorus", "(chorus)", "# Verse 2:" or "Chorus: with words": here another part begins. */
function headingOf(row: string): { name: string; rest: string } | undefined {
  const [, before, rest] = row.match(/^([^:]{1,30}):\s*(\S.*)$/) ?? [], alone = words(row).match(headingWords);
  const found = alone ?? (before ? words(before).match(headingWords) : undefined);
  if (!found) return;
  const name = `${found[1].replace(/^pre ?/, 'pre-')}${found[2] ?? ''}`;
  // "[Verse 1: Ama]" says who sings, "Chorus: We are home" is the first line.
  return { name: name[0].toUpperCase() + name.slice(1), rest: alone || /^[([{].*[)\]}]$/.test(row) ? '' : rest };
}

/** The words of a line without the marks around them. */
function sung(row: string): string {
  let text = row, before = '';
  while (text !== before) {
    before = text;
    text = text.replace(/\s*[([{]([^()[\]{}]+)[)\]}][\s.,;:!]*$/, (all, inside: string) => isMark(inside) ? '' : all)
      .replace(/^[([{]([^()[\]{}]+)[)\]}]\s*/, (all, inside: string) => isMark(inside) ? '' : all)
      .replace(/(\p{L}.*?)[\s,;–—-]+(?:[x×] ?\d{1,2}|\d{1,2} ?[x×])(?=[\s.,;:!]*[)\]}]?[\s.,;:!]*$)/iu, '$1')
      .replace(/^\s*(?:\|{1,2}:|\/{2,3})\s*|\s*(?::\|{1,2}|\/{2,3})\s*$/g, '');
  }
  return text;
}

const numbered = /^\(?\d{1,2}\s*[.)]\s*(?=[^\d\s])|^\(?\d{1,2}\s*[.):]?$/, bullet = /^[-–—•*·]+\s*(?=\S)/;
/** A stored part as what is sung in it. A heading or the number of a verse inside it begins a new part. */
function readPart({ id, label, text }: SongSection, taken: Taken): Part[] {
  const parts: Part[] = [{ id: '', label: partName(label), lines: [] }];
  const rows = text.split(/\r\n?|\n/).map(row => row.replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const listed = rows.length > 1 && rows.every(row => bullet.test(row)), counts = rows.map(row => numbered.test(row));
  rows.forEach((row, at) => {
    // Numbers on lines that follow each other are a list, or children who count.
    const list = counts[at - 1] || counts[at + 1], heading = headingOf(row);
    let line = heading ? heading.rest : listed ? row.replace(bullet, '') : row;
    if (counts[at] && (!list || /\p{L}/u.test(row))) line = row.replace(numbered, '');
    line = isMarkLine(line) ? '' : sung(line);
    if (line !== row) taken.marks++;
    if (heading) parts.push({ id: '', label: heading.name, lines: [] });
    else if (at && counts[at] && !list) parts.push({ id: '', label: '', lines: [] });
    if (line) parts[parts.length - 1].lines.push({ text: line, key: words(line) });
  });
  const kept = parts.filter(part => part.lines.length);
  if (kept[0]) kept[0].id = id;
  return kept;
}

const sameAt = (lines: readonly Line[], at: number, others: readonly Line[]) => at >= 0 && others.length > 0 && others.every((line, i) => line.key === lines[at + i]?.key);
const same = (a: Part, b: Part) => a.lines.length === b.lines.length && sameAt(a.lines, 0, b.lines);

/** What is sung again right away: one line, or several together. */
function dropEchoes(lines: Line[]): number {
  let dropped = 0;
  for (let size = 1; size <= lines.length / 2; size++) {
    for (let at = 0; at + 2 * size <= lines.length;) {
      if (sameAt(lines, at + size, lines.slice(at, at + size))) { lines.splice(at + size, size); dropped++; }
      else at++;
    }
  }
  return dropped;
}

/** The lines that all of these parts end with. */
function sharedEnd([first, ...others]: readonly Part[]): Line[] {
  let at = first.lines.length;
  while (at && others.every(({ lines }) => sameAt(lines, lines.length - first.lines.length + at - 1, first.lines.slice(at - 1)))) at--;
  return first.lines.slice(at);
}
/** A verse with its chorus in one long part becomes two parts. A chorus is a part of its own elsewhere, or what every long part ends with. */
function cutLongParts(parts: readonly Part[]): Part[] {
  const long = parts.filter(({ lines }) => lines.length > 6);
  const choruses = [...parts.map(({ lines }) => lines), long.length > 1 ? sharedEnd(long) : []].filter(({ length }) => length > 2);
  return parts.flatMap(part => {
    const { lines } = part, end = (chorus: Line[]) => lines.length - chorus.length;
    const found = long.includes(part) && choruses.find(chorus => end(chorus) > 1 && (sameAt(lines, 0, chorus) || sameAt(lines, end(chorus), chorus)));
    if (!found) return [part];
    const at = sameAt(lines, 0, found) ? found.length : end(found);
    return [{ ...part, lines: lines.slice(0, at) }, { id: '', label: '', lines: lines.slice(at) }];
  });
}

/** The part where the same words are already. They may go on in the parts after it. */
const knownIn = ({ lines }: Part, kept: readonly Part[]) => kept.find((_, from) => {
  let at = 0;
  for (let i = from; at < lines.length && i < kept.length && sameAt(lines, at, kept[i].lines); i++) at += kept[i].lines.length;
  return at === lines.length;
});
/** The parts whose words are nowhere else, in their order. A name that only the later one of two equal parts has stays,
 * and what is on screen or prepared stays a part of the song, so Next goes on from there. */
function without(parts: readonly Part[], taken: Taken, inUse: readonly string[], known: (part: Part, kept: readonly Part[], at: number) => Part | undefined): Part[] {
  const kept: Part[] = [], rank = ({ id }: Part) => inUse.includes(id) ? inUse.indexOf(id) : inUse.length;
  parts.forEach((part, at) => {
    const there = known(part, kept, at);
    if (!there) { kept.push(part); return; }
    const twin = kept.find(other => same(other, part)), heir = twin ?? there;
    if (twin) twin.label ||= part.label;
    if (rank(part) < rank(heir)) heir.id = part.id;
    taken.repeats++;
  });
  return kept;
}
function dropRepeats(all: readonly Part[], taken: Taken, inUse: readonly string[]): Part[] {
  // Shown line by line, a line can belong to two verses. Then it only goes together with the line next to it.
  const single = all.length > 4 && all.filter(part => part.lines.length === 1).length > all.length / 2;
  const parts = without(all, taken, inUse, ({ lines }, kept) => { const last = kept[kept.length - 1]; return last && sameAt(last.lines, last.lines.length - lines.length, lines) ? last : undefined; });
  const first = parts.map(part => parts.findIndex(other => same(other, part)));
  const together = (at: number) => [-1, 1].some(way => first[at + way] < at + way && first[at + way] === first[at] + way);
  return without(parts, taken, inUse, (part, kept, at) => !single || part.lines.length > 1 || together(at) ? knownIn(part, kept) : undefined);
}

/** The song as it should be, or nothing when it is clean already. The first of two equal parts stays.
 * `inUse` names the parts that are live or prepared, the most important one first. */
export function cleanSong(sections: readonly SongSection[], inUse: readonly string[] = []): CleanSong | undefined {
  const taken: Taken = { repeats: 0, marks: 0 };
  const parts = (joinSongLines(sections)?.map(({ verse }) => verse) ?? sections).flatMap(section => readPart(section, taken));
  for (const part of parts) taken.repeats += dropEchoes(part.lines);
  const kept = dropRepeats(cutLongParts(parts), taken, inUse);
  if (!kept.length || (!taken.repeats && !taken.marks)) return;
  const verses = kept.map(({ id, label, lines }) => ({ id, label, text: lines.map(line => line.text).join('\n') }));
  // What went can bring two equal parts together, so look again.
  const more = cleanSong(verses, inUse);
  return { verses: more?.verses ?? verses, repeats: taken.repeats + (more?.repeats ?? 0), marks: taken.marks + (more?.marks ?? 0) };
}

const some = (count: number, one: string, many: string) => count ? [`${count} ${count === 1 ? one : many}`] : [];
export const cleanSummary = ({ repeats, marks }: Taken) =>
  `${[...some(repeats, 'repeat', 'repeats'), ...some(marks, 'mark like “x2”', 'marks like “x2”')].join(' and ')} taken out`;
