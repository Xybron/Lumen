import type Database from 'better-sqlite3';
import type { ScriptureSelection } from '../../shared/worship.js';
import type { ScriptureQuoteMatch } from './scripture-quote-match.js';
import { getScriptureLexicon } from './scripture-lexicon.js';
import { hasTranslationEvidence } from './scripture-translation-evidence.js';
import { meaningfulQuoteWords } from './scripture-quote-evidence.js';

type Row = { book: number; chapter: number; verse: number; endVerse: number | null; text: string };
const rawWords = (text: string) => text.toLowerCase().match(/[a-z]+|\d+/g) ?? [];
const words = (text: string, deduplicate = true) => {
  const raw = (text.match(/[a-z]+|\d+/gi) ?? []).filter((word, index, all) => !deduplicate || index === 0 || word.toLowerCase() !== all[index - 1].toLowerCase());
  return { raw, tokens: raw.map(word => word.toLowerCase()) };
};
const boundary = /[!?;:]+|(?<!\d)\.|\.(?!\d)|\n\s*\n/;
const key = (row: Row) => `${row.book}:${row.chapter}:${row.verse}:${row.endVerse ?? row.verse}`;

/** Match a whole short clause, retaining its word order and changed noun.
 * One substituted word needs independent attestation in other installed
 * translations. This cannot turn an approximate phrase into an automatic cue. */
export function matchScriptureClause(db: Database.Database, versionId: string, text: string): ScriptureQuoteMatch | null {
  if (text.length > 12000 || rawWords(text).length > 96) return null;
  const language = (db.prepare('SELECT language FROM bible_versions WHERE id=?').get(versionId) as { language: string } | undefined)?.language;
  if (!/^en(?:[-_]|$)/i.test(language ?? '')) return null;
  const clauses = text.split(boundary).map(clause => words(clause)).filter(({ tokens }) => tokens.length >= 7 && tokens.length <= 24);
  if (!clauses.length || clauses.length > 8) return null;
  const lexicon = getScriptureLexicon(db), probes = new Set<string>(), extremes = new Set<string>();
  const eligible = clauses.filter(({ tokens }) => {
    const rare = new Set(tokens.filter(word => word.length >= 4 && meaningfulQuoteWords([word]) > 0 && lexicon.frequency(word) > 0 && lexicon.frequency(word) <= 1000));
    if (!rare.size) return false;
    let firstProbe = '', lastProbe = '';
    for (let index = 0; index + 4 <= tokens.length; index++) {
      const part = tokens.slice(index, index + 4);
      if (part.some(word => rare.has(word))) {
        const probe = `"${part.join(' ')}"`; probes.add(probe);
        firstProbe ||= probe; lastProbe = probe;
      }
    }
    if (firstProbe) { extremes.add(firstProbe); extremes.add(lastProbe); }
    return true;
  });
  if (!eligible.length || !probes.size || probes.size > 32) return null;
  // A changed token intersects every four-word window iff it intersects the
  // earliest and latest windows. Thus either extreme retains every admissible
  // one-word substitution; checking the whole raw source below preserves that
  // guarantee. Keep the original input/probe and candidate overflow limits.
  const rows = db.prepare(`SELECT v.book,v.chapter,v.verse,v.endVerse,v.text
    FROM verses_fts f JOIN verses v ON v.id=f.rowid JOIN bible_versions b ON b.id=v.versionId
    WHERE verses_fts MATCH ? AND (lower(b.language)='en' OR lower(b.language) GLOB 'en[-_]*') LIMIT 65`)
    .all([...extremes].join(' OR ')) as Row[];
  if (rows.length > 64) return null;
  const matched = new Map<string, Row>();
  let substitutions = 0;
  for (const row of rows) {
    // Do not silently truncate a source and overlook conflicting clauses.
    if (row.text.length > 12000 || rawWords(row.text).length > 384) return null;
    // Heard stutters can collapse; source repetitions remain literal so no
    // removed source token can break the indexed-window coverage guarantee.
    const sources = row.text.split(boundary).map(clause => words(clause, false)).filter(({ tokens }) => tokens.length >= 7 && tokens.length <= 24);
    for (const heard of eligible) for (const source of sources) {
      if (source.tokens.length !== heard.tokens.length) continue;
      const different = source.tokens.flatMap((word, index) => word === heard.tokens[index] ? [] : [index]);
      if (different.length > 1) continue;
      if (different.length) {
        // Bound expensive relationship evidence separately from cheap phrase
        // candidates. Capped comparison means waiting, never a guessed result.
        if (++substitutions > 12) return null;
        const at = different[0];
        // A translation's alternate spelling/name is not permission to change
        // the actor in another passage. Sentence-initial capitals also abstain.
        if (source.raw[at] !== source.tokens[at] || heard.raw[at] !== heard.tokens[at]) continue;
        if (!hasTranslationEvidence(db, source.tokens[at], heard.tokens[at], { ...row, endVerse: row.endVerse ?? undefined })) continue;
      }
      matched.set(key(row), row);
    }
  }
  if (!matched.size) return null;
  const candidates: ScriptureSelection[] = [];
  for (const row of matched.values()) {
    const end = row.endVerse ?? row.verse;
    const target = db.prepare('SELECT verse,endVerse FROM verses WHERE versionId=? AND book=? AND chapter=? AND verse<=? AND coalesce(endVerse,verse)>=? ORDER BY verse')
      .all(versionId, row.book, row.chapter, end, row.verse) as { verse: number; endVerse: number | null }[];
    let next = row.verse;
    for (const item of target) { if (item.verse !== next) break; next = (item.endVerse ?? item.verse) + 1; }
    if (next !== end + 1) continue;
    candidates.push({ kind: 'scripture', versionId, book: row.book, chapter: row.chapter, verse: row.verse, ...(end > row.verse ? { endVerse: end } : {}) });
  }
  if (!candidates.length) return null;
  const ambiguous = matched.size > 1;
  return { selection: candidates[0], score: .8, eligible: false, ambiguous,
    reason: ambiguous ? 'The short wording fits more than one passage. Review the intended reference.' : 'Possible short quotation with wording supported by installed translations. Review the passage before sending live.' };
}
