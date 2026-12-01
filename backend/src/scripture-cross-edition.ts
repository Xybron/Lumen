import type Database from 'better-sqlite3';
import type { ScriptureSelection } from '../../shared/worship.js';
import type { ScriptureQuoteMatch } from './scripture-quote-match.js';
import { meaningfulQuoteWords } from './scripture-quote-evidence.js';

type EditionMatcher = (versionId: string, text: string) => ScriptureQuoteMatch;
type VerseInterval = { verse: number; endVerse: number | null };
const MAX_SOURCE_EDITIONS = 8;
const MAX_PROBE_ROWS = 512;

function referenceKey(selection: ScriptureSelection) {
  return `${selection.book}:${selection.chapter}:${selection.verse}:${selection.endVerse ?? selection.verse}`;
}

function blocked(match: ScriptureQuoteMatch) {
  // Keep the edition-local publisher's ambiguity and contradiction decisions.
  // A different installed wording must not erase those decisions.
  return match.ambiguous || /negative wording|negative statement|more than one|shared by multiple|multiple passages/i.test(match.reason);
}

function compatibleTarget(db: Database.Database, versionId: string, source: ScriptureSelection): ScriptureSelection | null {
  const end = source.endVerse ?? source.verse;
  const rows = db.prepare(`SELECT verse,endVerse FROM verses
    WHERE versionId=? AND book=? AND chapter=? AND verse<=? AND coalesce(endVerse,verse)>=?
    ORDER BY verse`).all(versionId, source.book, source.chapter, end, source.verse) as VerseInterval[];
  // No implicit renumbering and no widening to a merged source passage. Split
  // target rows are allowed only when their union is exactly the source span.
  let next = source.verse;
  for (const row of rows) {
    if (row.verse !== next || (row.endVerse ?? row.verse) > end) return null;
    next = (row.endVerse ?? row.verse) + 1;
  }
  if (next !== end + 1) return null;
  return { kind: 'scripture', versionId, book: source.book, chapter: source.chapter, verse: source.verse,
    ...(end > source.verse ? { endVerse: end } : {}) };
}

function selectedSpan(db: Database.Database, selection: ScriptureSelection, heard: string[]) {
  const rows = db.prepare(`SELECT text FROM verses WHERE versionId=? AND book=? AND chapter=?
    AND verse<=? AND coalesce(endVerse,verse)>=? ORDER BY verse`)
    .all(selection.versionId, selection.book, selection.chapter, selection.endVerse ?? selection.verse, selection.verse) as { text: string }[];
  let best = { start: 0, end: 0, length: 0 };
  for (const row of rows) {
    const expected = (row.text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 384);
    let previous = new Uint16Array(expected.length + 1);
    for (let i = 1; i <= heard.length; i++) {
      const current = new Uint16Array(expected.length + 1);
      for (let j = 1; j <= expected.length; j++) if (heard[i - 1] === expected[j - 1]) {
        current[j] = previous[j - 1] + 1;
        if (current[j] > best.length) best = { start: i - current[j], end: i, length: current[j] };
      }
      previous = current;
    }
  }
  return best;
}

function review(selected: ScriptureQuoteMatch, reason: string): ScriptureQuoteMatch {
  return { ...selected, eligible: false, ambiguous: true, reason };
}

/** Cover every eight-word phrase with a contained five-word probe. Overlapping
 * phrases usually share probes, avoiding dozens of redundant positional FTS
 * searches. Three distinct content words in eight positions guarantee that
 * some five-word subphrase contains two of them. */
function coveringProbes(phrases: string[]) {
  const possible = new Map<string, Set<number>>();
  phrases.forEach((phrase, index) => {
    const tokens = phrase.slice(1, -1).split(' ');
    for (let i = 0; i + 5 <= tokens.length; i++) {
      const part = tokens.slice(i, i + 5);
      if (meaningfulQuoteWords(part) < 2) continue;
      const key = `"${part.join(' ')}"`, covered = possible.get(key) ?? new Set<number>();
      covered.add(index); possible.set(key, covered);
    }
  });
  const remaining = new Set(phrases.map((_, index) => index)), probes: string[] = [];
  while (remaining.size) {
    let best = '', covered: number[] = [];
    for (const [phrase, indices] of possible) {
      const hits = [...indices].filter(index => remaining.has(index));
      if (hits.length > covered.length) { best = phrase; covered = hits; }
    }
    if (!covered.length) return null;
    probes.push(best); covered.forEach(index => remaining.delete(index)); possible.delete(best);
  }
  return probes;
}

function sourceEditions(db: Database.Database, versionId: string, phrases: string[]): { versionId: string }[] {
  const base = `FROM verses_fts f JOIN verses v ON v.id=f.rowid
    JOIN bible_versions b ON b.id=v.versionId
    JOIN bible_versions selected ON selected.id=?
    WHERE verses_fts MATCH ? AND v.versionId<>?
      AND lower(b.language)=lower(selected.language)`;
  const exact = () => db.prepare(`SELECT DISTINCT v.versionId ${base} LIMIT ?`)
    .all(versionId, phrases.join(' OR '), versionId, MAX_SOURCE_EDITIONS + 1) as { versionId: string }[];
  const probes = coveringProbes(phrases);
  if (!probes) return exact();
  const rows = db.prepare(`SELECT v.versionId,v.text ${base} LIMIT ?`)
    .all(versionId, probes.join(' OR '), versionId, MAX_PROBE_ROWS + 1) as { versionId: string; text: string }[];
  // Never hide an exact quotation or rival behind a capped probe. The original
  // indexed query is the fallback whenever these coarser rows are incomplete.
  if (rows.length > MAX_PROBE_ROWS) return exact();
  const expected = new Set(phrases.map(phrase => phrase.slice(1, -1))), editions = new Set<string>();
  for (const row of rows) {
    if (editions.has(row.versionId)) continue;
    const tokens = (row.text.slice(0, 12000).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 384);
    for (let index = 0; index + 8 <= tokens.length; index++) {
      if (!expected.has(tokens.slice(index, index + 8).join(' '))) continue;
      editions.add(row.versionId); break;
    }
    if (editions.size > MAX_SOURCE_EDITIONS) break;
  }
  return [...editions].map(source => ({ versionId: source }));
}

/** Recognise an exact quotation in another installed edition, then resolve the
 * same canonical interval in the selected edition. The callback MUST match a
 * single edition only; passing the cross-edition wrapper would recurse.
 *
 * This is indexed quotation recognition, not semantic translation or a
 * versification mapping. No Bible text, workspace, or output is mutated here.
 */
export function matchCrossEditionQuote(
  db: Database.Database,
  versionId: string,
  text: string,
  selected: ScriptureQuoteMatch,
  matchEdition: EditionMatcher,
): ScriptureQuoteMatch {
  if (blocked(selected) || text.length > 12000) return selected;
  const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (tokens.length < 8 || tokens.length > 96) return selected;
  const span = selected.eligible && selected.selection ? selectedSpan(db, selected.selection, tokens) : null;
  if (selected.eligible && (!span || span.length < 8))
    return review(selected, 'The exact quotation evidence could not be isolated. Review this passage before sending live.');
  const phrases = new Set<string>();
  for (let index = 0; index + 8 <= tokens.length; index++) {
    // Selected-edition evidence remains authoritative for its own spoken
    // span. Only an independent phrase outside it may reveal a second quote;
    // duplicate wording numbered differently in an imported edition is not an
    // independent instruction to change the selected reference.
    if (span && index < span.end && index + 8 > span.start) continue;
    const phrase = tokens.slice(index, index + 8);
    if (meaningfulQuoteWords(phrase) >= 3)
      phrases.add(`"${phrase.join(' ')}"`);
  }
  if (!phrases.size) return selected;
  // Every source starts from an FTS hit. DISTINCT bounds callback work by
  // editions, not by ranked verse rows; a hidden 129th verse cannot evade the
  // edition-local matcher's global ambiguity checks. The extra edition detects
  // truncation; an incomplete search never grants automatic publication.
  const editions = sourceEditions(db, versionId, [...phrases]);
  if (!editions.length) return selected;
  if (editions.length > MAX_SOURCE_EDITIONS) return selected.eligible
    ? review(selected, 'Additional quotation evidence exceeds the bounded edition search. Review the intended passage.') : selected;
  const matches = editions.map(edition => matchEdition(edition.versionId, text));
  if (selected.eligible && selected.selection) {
    const key = referenceKey(selected.selection);
    return matches.some(match => blocked(match) || match.eligible && match.selection && referenceKey(match.selection) !== key)
      ? review(selected, 'More than one quoted passage was heard across installed editions. Choose the intended passage.') : selected;
  }
  const exact = matches.filter(match => match.eligible && match.selection);
  if (!exact.length) {
    if (selected.selection) return selected;
    // The eight-word source discovery may identify a useful quotation whose
    // surrounding wording fails the publication checks. Keep that evidence
    // available for review without promoting it to exact/automatic evidence.
    const possible = matches.filter(match => match.selection);
    if (!possible.length) return selected;
    const best = possible.reduce((a, b) => a.score >= b.score ? a : b);
    const target = compatibleTarget(db, versionId, best.selection!);
    if (!target) return selected;
    const ambiguous = possible.some(match => match.ambiguous)
      || new Set(possible.map(match => referenceKey(match.selection!))).size > 1;
    return { selection: target, score: Math.min(.85, best.score), eligible: false, ambiguous,
      reason: ambiguous ? 'Quoted wording points to different passages across installed editions. Review the intended reference.'
        : 'Possible quotation in another installed edition with different or incomplete wording. Review the selected passage before sending live.' };
  }
  const references = new Set(exact.map(match => referenceKey(match.selection!)));
  const best = exact.reduce((a, b) => a.score >= b.score ? a : b);
  const target = compatibleTarget(db, versionId, best.selection!);
  if (!target) return selected;
  const conflict = references.size > 1 || matches.some(blocked)
    || !!selected.selection && referenceKey(selected.selection) !== referenceKey(target);
  if (conflict) return {
    ...selected, selection: selected.selection ?? target, score: Math.min(.85, Math.max(selected.score, best.score)),
    eligible: false, ambiguous: true,
    reason: 'Quoted wording points to different passages across installed editions. Review the intended reference.',
  };
  return {
    selection: target, score: best.score, eligible: true,
    reason: 'Distinctive exact quotation matched another installed edition. Using the same passage in the selected version.',
  };
}
