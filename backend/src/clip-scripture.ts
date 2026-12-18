import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ClipScriptureQuote, ClipScriptureResult, ClipTranscriptWord } from '../../shared/clips.js';
import type { WorshipLibrary } from './worship-library.js';
import { atomicWriteJson } from './atomic.js';

export type ClipScriptureLibrary = Pick<WorshipLibrary, 'matchScriptureQuote' | 'cue' | 'versions' | 'workspaces'>;

/** Changing how quotes are found makes every saved result stale. */
const METHOD = 1;
/** A spoken quote is rarely word for word: the library's review-level matches count, with enough of the verse's own words. */
const MIN_SCORE = 0.62, MIN_SHARED = 3, MIN_WORDS = 5, MAX_WORDS = 40, MAX_CLAUSES = 5, MAX_SENTENCE_WORDS = 40, SENTENCE_GAP_MS = 1200;
/** Matching is synchronous database work (up to ~50 ms a call for 40 words): it gives the event loop back this often, and rests after every call while the station is live. */
const SLICE_MS = 12, LIVE_PAUSE_MS = 40;
// Words a sermon says all the time: sharing them says nothing about which verse is quoted.
const COMMON = new Set(['about', 'also', 'amen', 'because', 'been', 'being', 'christ', 'come', 'could', 'does', 'doing', 'done', 'even', 'every', 'from', 'going', 'have', 'here', 'into', 'jesus', 'just', 'know',
  'like', 'lord', 'made', 'make', 'more', 'only', 'over', 'people', 'said', 'says', 'shall', 'should', 'some', 'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they', 'thing', 'things', 'this', 'those',
  'today', 'unto', 'upon', 'very', 'want', 'were', 'what', 'when', 'where', 'which', 'will', 'with', 'would', 'your', 'god', 'hallelujah']);
const content = (text: string) => new Set((text.toLowerCase().replace(/['’]s\b/g, '').match(/\p{L}+/gu) ?? []).filter(word => word.length >= 4 && !COMMON.has(word)));
const ends = (text: string, marks: RegExp) => marks.test(text.trim());
/** Verse text for a card: the library's spacing before punctuation tidied, and a verse that runs on ended with a full stop. */
const tidy = (text: string) => text.replace(/\s+([,;:.!?])/g, '$1').replace(/\s+/g, ' ').trim().replace(/[,;:]$/, '.');

/** Word index ranges of sentences: at end punctuation or a long silence, and never longer than a breathless run-on allows. */
function sentences(words: readonly ClipTranscriptWord[]) {
  const result: { from: number; to: number }[] = [];
  let from = 0;
  for (const [index, word] of words.entries()) {
    const next = words[index + 1];
    if (!next || ends(word.text, /[.!?]["')\]]?$/) || next.startMs - word.endMs > SENTENCE_GAP_MS || index - from + 1 >= MAX_SENTENCE_WORDS) { result.push({ from, to: index }); from = index + 1; }
  }
  return result;
}
/** Stretches to try in one sentence: runs of its clauses, and the sentence with the next, as a quote can run on. */
function windows(words: readonly ClipTranscriptWord[], sentence: { from: number; to: number }, next: { from: number; to: number } | undefined) {
  const clauses: { from: number; to: number }[] = [];
  let from = sentence.from;
  for (let index = sentence.from; index <= sentence.to; index++) if (index === sentence.to || ends(words[index]!.text, /[,;:]["')\]]?$/)) { clauses.push({ from, to: index }); from = index + 1; }
  const result: { from: number; to: number }[] = [];
  for (let first = 0; first < clauses.length; first++) for (let last = first; last < Math.min(clauses.length, first + MAX_CLAUSES); last++) result.push({ from: clauses[first]!.from, to: clauses[last]!.to });
  if (next) result.push({ from: sentence.from, to: next.to });
  return result.filter(value => value.to - value.from + 1 >= MIN_WORDS && value.to - value.from < MAX_WORDS);
}

/** The quote without clauses either side that share none of the verse's words, such as "he said," before it. */
function trim(words: readonly ClipTranscriptWord[], span: { from: number; to: number }, verse: Set<string>) {
  let { from, to } = span;
  const clauseEnd = (index: number) => ends(words[index]!.text, /[,;:.!?]["')\]]?$/);
  const quoted = (first: number, last: number) => [...content(words.slice(first, last + 1).map(word => word.text).join(' '))].some(word => verse.has(word));
  for (;;) { let end = from; while (end < to && !clauseEnd(end)) end++; if (end >= to || quoted(from, end)) break; from = end + 1; }
  for (;;) { let start = to; while (start > from && !clauseEnd(start - 1)) start--; if (start <= from || quoted(start, to)) break; to = start - 1; }
  return { from, to };
}

/**
 * Finds where a recording quotes the Bible, in the version chosen in Lumen
 * Scripture: each a suggestion for a verse card, with the verse and where it
 * is said. Results are kept per recording until its transcript changes.
 */
export function createClipScripture(library: ClipScriptureLibrary | undefined, dir: string, isLive: () => boolean = () => false) {
  const running = new Map<string, Promise<ClipScriptureResult>>();
  function chosenVersion() {
    if (!library) return null;
    const installed = new Set(library.versions().filter(version => version.installed).map(version => version.id));
    return library.workspaces().map(workspace => workspace.versionId).find(id => installed.has(id)) ?? (installed.has('KJV') ? 'KJV' : [...installed][0] ?? null);
  }
  async function search(words: readonly ClipTranscriptWord[], version: string): Promise<ClipScriptureResult> {
    const quotes: ClipScriptureQuote[] = [], all = sentences(words), text = (from: number, to: number) => words.slice(from, to + 1).map(word => word.text).join(' ');
    let slice = performance.now();
    for (const [index, sentence] of all.entries()) {
      let best: { score: number; from: number; to: number; selection: NonNullable<ReturnType<ClipScriptureLibrary['matchScriptureQuote']>['selection']> } | null = null;
      for (const window of windows(words, sentence, all[index + 1])) {
        const heard = text(window.from, window.to), match = library!.matchScriptureQuote(version, heard);
        if (isLive()) { await sleep(LIVE_PAUSE_MS); slice = performance.now(); } else if (performance.now() - slice > SLICE_MS) { await sleep(0); slice = performance.now(); }
        if (!match.selection || match.ambiguous || match.score < MIN_SCORE || (best && match.score <= best.score)) continue;
        const cue = library!.cue(match.selection), said = content(heard), verse = content(cue.text), shared = [...said].filter(word => verse.has(word)).length;
        if (shared >= MIN_SHARED && shared >= said.size / 2) best = { score: match.score, from: window.from, to: window.to, selection: match.selection };
      }
      if (!best) continue;
      const cue = library!.cue(best.selection), { book, chapter, verse, endVerse } = cue.selection as typeof best.selection, { from, to } = trim(words, best, content(cue.text));
      const startMs = words[from]!.startMs, endMs = words[to]!.endMs, previous = quotes[quotes.length - 1];
      // A verse quoted over two sentences is one quote.
      if (previous && previous.reference === cue.title && startMs - previous.endMs < 4000) { previous.endMs = Math.max(previous.endMs, endMs); continue; }
      quotes.push({ id: `${book}.${chapter}.${verse}${endVerse ? `-${endVerse}` : ''}@${startMs}`, reference: cue.title, version, text: tidy(cue.text), startMs, endMs });
    }
    return { version, quotes };
  }
  return {
    async find(recordingId: string, words: readonly ClipTranscriptWord[], transcriptVersion: string): Promise<ClipScriptureResult> {
      const version = chosenVersion();
      if (!library || !version) return { version: null, quotes: [] };
      const key = `${METHOD}:${version}:${transcriptVersion}`, file = path.join(dir, `${recordingId}.json`);
      try { const saved = JSON.parse(await fs.readFile(file, 'utf8')) as { key: string; result: ClipScriptureResult }; if (saved.key === key) return saved.result; } catch { /* Not searched yet. */ }
      const id = `${recordingId}:${key}`;
      let job = running.get(id);
      if (!job) {
        job = search(words, version).then(async result => { await fs.mkdir(dir, { recursive: true }); await atomicWriteJson(file, { key, result }); return result; }).finally(() => running.delete(id));
        running.set(id, job);
      }
      return job;
    },
    async forget(recordingId: string) { await fs.rm(path.join(dir, `${recordingId}.json`), { force: true }); },
  };
}
