import type Database from 'better-sqlite3';
import type { ScriptureSelection } from '../../shared/worship.js';
import type { ScriptureQuoteMatch } from './scripture-quote-match.js';
import { compareEventEvidence, eventActionForms, extractEventEvidence, type EventEvidence, type EventSubjectContext } from './scripture-event-evidence.js';
import { normalizePassageWords, normalizePassageWord } from './scripture-passage-words.js';
import { getScriptureLexicon } from './scripture-lexicon.js';

type Row = { id: number; versionId: string; book: number; chapter: number; verse: number; endVerse: number | null; text: string };
const MAX_ROWS = 96;
const quote = (word: string) => `"${word}"`;
const contains = (outer: ScriptureSelection, inner: ScriptureSelection) => outer.book === inner.book && outer.chapter === inner.chapter
  && outer.verse <= inner.verse && (outer.endVerse ?? outer.verse) >= (inner.endVerse ?? inner.verse);

/** Sparse grammatical events can identify a narrative, but never authorize
 * publication. Discovery is indexed and capped; overflow cannot establish
 * uniqueness. No person, story or reference lookup table is used. */
export function matchScriptureEvent(db: Database.Database, versionId: string, text: string): ScriptureQuoteMatch | null {
  if (text.length > 12000) return null;
  const heard = extractEventEvidence(text);
  const named = heard.events.filter(event => event.actor.kind === 'named');
  if (!named.length || named.length > 4 || named.some(event => event.polarity !== 'affirmed')) return null;
  const language = (db.prepare('SELECT language FROM bible_versions WHERE id=?').get(versionId) as { language: string } | undefined)?.language;
  if (!/^en(?:[-_]|$)/i.test(language ?? '')) return null;
  const required = new Set(named.map(event => event.actor.key));
  const details = new Set<string>();
  // Preserve every normalized content detail in a governing event sentence.
  // Independent sermon commentary cannot change the identity of that event.
  // Semicolons stay together because they may contain a denial/qualification.
  for (const sentence of text.split(/[!?]+|(?<!\d)\.|\.(?!\d)|\n\s*\n/)) {
    const evidence = extractEventEvidence(sentence);
    if (!evidence.events.some(event => event.actor.kind === 'named' && event.polarity === 'affirmed')) continue;
    // Relative times refer to the speaker's present and cannot be verified
    // against an ancient narrative. "Now that" may introduce a stated fact.
    if (/\b(?:today|tonight|yesterday|tomorrow)\b|\b(?:last|next|this)\s+(?:night|morning|afternoon|evening|week|month|year)\b|\bnow\b(?!\s+that\b)/i.test(sentence)) return null;
    for (const word of normalizePassageWords(sentence)) details.add(word);
  }
  for (const match of text.matchAll(/\b(?:by\s+(?:the\s+)?name\s+of|named|called)\s+([A-Z][a-z]+)\b/g)) required.add(match[1].toLowerCase());
  for (const event of named) {
    details.delete(normalizePassageWord(event.actor.key));
    for (const form of eventActionForms(event.action)) details.delete(normalizePassageWord(form));
  }
  const seed = named[0];
  const lexicon = getScriptureLexicon(db);
  const anchors = [...required].map(name => ({ name, count: lexicon.frequency(name) })).sort((a, b) => a.count - b.count);
  if (!anchors[0]?.count || anchors.length > 6) return null;
  const otherNames = anchors.slice(1).map(anchor => quote(anchor.name));
  const otherNamesSql = otherNames.map(() => `AND EXISTS (SELECT 1 FROM verses n
    WHERE n.versionId=e.versionId AND n.book=e.book AND n.chapter=e.chapter
      AND n.verse BETWEEN max(1,e.verse-2) AND coalesce(e.endVerse,e.verse)+2
      AND n.id IN (SELECT rowid FROM verses_fts WHERE verses_fts MATCH ?))`).join(' ');
  // Start with actor rows, use the existing version/book/chapter/verse index to
  // inspect at most two neighboring positions, and intersect indexed events.
  // The limit applies after that intersection, not before actor disambiguation.
  const rows = db.prepare(`SELECT DISTINCT e.id,e.versionId,e.book,e.chapter,e.verse,e.endVerse,e.text
    FROM verses_fts JOIN verses a ON a.id=verses_fts.rowid
    JOIN verses e ON e.versionId=a.versionId AND e.book=a.book AND e.chapter=a.chapter
      AND e.verse BETWEEN max(1,a.verse-2) AND coalesce(a.endVerse,a.verse)+2
    JOIN bible_versions b ON b.id=e.versionId
    WHERE verses_fts MATCH ? AND (lower(b.language)='en' OR lower(b.language) GLOB 'en[-_]*')
      AND e.id IN (SELECT rowid FROM verses_fts WHERE verses_fts MATCH ?)
      ${otherNamesSql}
    LIMIT ?`).all(quote(anchors[0].name), eventActionForms(seed.action).map(quote).join(' OR '), ...otherNames, MAX_ROWS + 1) as Row[];
  if (!rows.length || rows.length > MAX_ROWS) return null;
  const neighbors = db.prepare(`SELECT id,versionId,book,chapter,verse,endVerse,text FROM verses
    WHERE versionId=? AND book=? AND chapter=? AND verse BETWEEN ? AND ? ORDER BY verse LIMIT 6`);
  const target = db.prepare(`SELECT verse,endVerse FROM verses WHERE versionId=? AND book=? AND chapter=?
    AND verse<=? AND coalesce(endVerse,verse)>=? ORDER BY verse LIMIT 5`);
  const seen = new Set<string>(), matches = new Map<string, ScriptureSelection>();
  const onlyNamed: EventEvidence = { ...heard, events: named };
  for (const row of rows) {
    const adjacent = neighbors.all(row.versionId, row.book, row.chapter, Math.max(1, row.verse - 2), (row.endVerse ?? row.verse) + 2) as Row[];
    const center = adjacent.findIndex(candidate => candidate.id === row.id);
    if (center < 0) continue;
    for (let start = Math.max(0, center - 2); start <= center; start++) for (let length = 1; length <= 3; length++) {
      const window = adjacent.slice(start, start + length);
      if (start + length <= center || window.length !== length) continue;
      const key = window.map(candidate => candidate.id).join(':');
      if (seen.has(key)) continue; seen.add(key);
      const first = window[0], last = window.at(-1)!, end = last.endVerse ?? last.verse;
      if (end - first.verse > 2 || window.some((verse, index) => index > 0 && verse.verse !== (window[index - 1].endVerse ?? window[index - 1].verse) + 1)) continue;
      // Do not silently retain earlier positive evidence when a later source
      // unit is too long to inspect for actors, qualifications or denials.
      if (window.some(verse => verse.text.length > 12000 || (verse.text.match(/[A-Za-z]+/g)?.length ?? 0) > 384)) continue;
      const literal = new Set(window.flatMap(verse => verse.text.toLowerCase().match(/[a-z]+/g) ?? []));
      if ([...required].some(name => !literal.has(name))) continue;
      const content = new Set(window.flatMap(verse => normalizePassageWords(verse.text)));
      if ([...details].some(detail => !content.has(detail))) continue;
      const source: EventEvidence = { events: [], incomplete: false, reasons: [], context: null };
      let previous: EventSubjectContext | null = null;
      for (const verse of window) {
        const evidence = extractEventEvidence(verse.text, { previous });
        source.events.push(...evidence.events); previous = evidence.context;
      }
      const comparison = compareEventEvidence(onlyNamed, source);
      if (comparison.conflicts.length || comparison.unresolved.length || comparison.matched.length !== named.length) continue;
      const selection: ScriptureSelection = { kind: 'scripture', versionId, book: row.book, chapter: row.chapter, verse: first.verse,
        ...(end > first.verse ? { endVerse: end } : {}) };
      matches.set(`${selection.book}:${selection.chapter}:${selection.verse}:${end}`, selection);
    }
  }
  // Redundant context around an already verified interval adds no rival.
  // Every genuinely distinct minimal interval remains ambiguous; editions
  // cannot outvote a different canonical event.
  const all = [...matches.values()];
  const minimal = all.filter(selection => !all.some(other => other !== selection && contains(selection, other)));
  if (minimal.length !== 1) return null;
  const selection = minimal[0], end = selection.endVerse ?? selection.verse;
  // Missing selected text cannot erase a rival source event. Check availability
  // only after the source evidence establishes one canonical interval.
  const available = target.all(versionId, selection.book, selection.chapter, end, selection.verse) as { verse: number; endVerse: number | null }[];
  let next = selection.verse;
  for (const verse of available) { if (verse.verse !== next) break; next = (verse.endVerse ?? verse.verse) + 1; }
  if (next !== end + 1) return null;
  return { selection, score: .65, eligible: false, ambiguous: false,
    reason: 'Possible narrative from a named subject and verified event in nearby verses. Review the passage before sending live.' };
}
