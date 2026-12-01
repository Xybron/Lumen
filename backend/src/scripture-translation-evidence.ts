import type Database from 'better-sqlite3';
import { getScriptureLexicon } from './scripture-lexicon.js';
import { QUOTE_CONNECTORS, QUOTE_NEGATIONS, meaningfulQuoteWords } from './scripture-quote-evidence.js';

type Row = { versionId: string; book: number; chapter: number; verse: number; endVerse: number | null; text: string };
type Reference = { book: number; chapter: number; verse: number; endVerse?: number | null };
type Proof = { witnesses: { reference: Reference; contexts: string[] }[] };
type Cache = { changes: number; version: number; proofs: Map<string, Proof> };
const caches = new WeakMap<Database.Database, Cache>();
const MAX_REFERENCES = 512, MAX_EDITIONS = 8;
const reference = (row: Pick<Row, 'book' | 'chapter' | 'verse' | 'endVerse'>) => `${row.book}:${row.chapter}:${row.verse}:${row.endVerse ?? row.verse}`;
const overlaps = (a: Reference, b: Reference) => a.book === b.book && a.chapter === b.chapter && a.verse <= (b.endVerse ?? b.verse) && b.verse <= (a.endVerse ?? a.verse);
const words = (text: string) => (text.slice(0, 12000).toLowerCase().match(/[a-z]+|\d+/g) ?? []).slice(0, 385);

/** Literal neighborhoods around a substituted word. Both sides of the word
 * must survive, including negatives/counts. Merely sharing a verse is not proof
 * that two words can be substituted. */
function contexts(text: string, focus: string) {
  if (text.length > 12000) return new Set<string>();
  const original = (text.match(/[a-z]+|\d+/gi) ?? []).slice(0, 385);
  if (original.length > 384) return new Set<string>();
  const tokens = original.map(word => word.toLowerCase()), result = new Set<string>();
  for (let index = 0; index < tokens.length; index++) {
    // Proper-name variants cannot establish a general word substitution, even
    // when a transcript later loses capitalization. Initial capitals abstain.
    if (tokens[index] !== focus || original[index] !== focus) continue;
    for (const [before, after] of [[1, 3], [2, 2], [3, 1], [2, 4], [3, 3], [4, 2]]) {
      if (index < before || index + after >= tokens.length) continue;
      const prefix = tokens.slice(index - before, index), suffix = tokens.slice(index + 1, index + after + 1);
      if (meaningfulQuoteWords([...prefix, ...suffix]) < 2) continue;
      result.add([...prefix, '*', ...suffix].join(' '));
    }
  }
  return result;
}

/** Attest a single-word substitution using several OTHER canonical passages
 * in installed English translations. No synonym dictionary, external model,
 * sermon-to-verse table, persistent index or publication permission is added.
 * Failure/candidate limits mean abstention, never inferred equivalence. */
export function hasTranslationEvidence(
  db: Database.Database, first: string, second: string,
  excluded?: { book: number; chapter: number; verse: number; endVerse?: number },
) {
  first = first.toLowerCase(); second = second.toLowerCase();
  if (first === second) return true;
  if ([first, second].some(word => !/^[a-z]{3,24}$/.test(word) || QUOTE_CONNECTORS.has(word) || QUOTE_NEGATIONS.has(word))) return false;
  const changes = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
  const version = db.pragma('data_version', { simple: true }) as number;
  let cache = caches.get(db);
  if (!cache || cache.changes !== changes || cache.version !== version) {
    cache = { changes, version, proofs: new Map() }; caches.set(db, cache);
  }
  const key = [first, second].sort().join(':');
  let proof = cache.proofs.get(key);
  if (!proof) {
    const lexicon = getScriptureLexicon(db), a = lexicon.frequency(first), b = lexicon.frequency(second);
    if (!a || !b) return false;
    const [needle, other] = a <= b ? [first, second] : [second, first];
    const editions = db.prepare("SELECT id FROM bible_versions WHERE lower(language)='en' OR lower(language) GLOB 'en[-_]*' ORDER BY id LIMIT ?").all(MAX_EDITIONS + 1) as { id: string }[];
    if (editions.length < 2 || editions.length > MAX_EDITIONS) return false;
    const seeds = db.prepare(`SELECT v.versionId,v.book,v.chapter,v.verse,v.endVerse,v.text
      FROM verses_fts f JOIN verses v ON v.id=f.rowid JOIN bible_versions b ON b.id=v.versionId
      WHERE verses_fts MATCH ? AND (lower(b.language)='en' OR lower(b.language) GLOB 'en[-_]*')
      ORDER BY v.id LIMIT ?`).all(`"${needle}" NOT "${other}"`, MAX_REFERENCES) as Row[];
    // One indexed lookup per canonical start covers all installed editions.
    // Continue processing only the original bounded seed rows, in order: a
    // fetched edition outside that seed set cannot introduce new evidence.
    const editionIds = editions.map(edition => edition.id);
    const counterpart = db.prepare(`SELECT versionId,book,chapter,verse,endVerse,text FROM verses WHERE versionId IN (${editionIds.map(() => '?').join(',')}) AND book=? AND chapter=? AND verse=?`);
    const counterparts = new Map<string, Map<string, Row>>();
    const seen = new Set<string>(), found = new Map<string, { reference: Reference; contexts: Set<string> }>();
    for (const seed of seeds) {
      const id = `${reference(seed)}:${seed.versionId}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const signatures = contexts(seed.text, needle);
      if (!signatures.size) continue;
      const canonicalStart = `${seed.book}:${seed.chapter}:${seed.verse}`;
      let targets = counterparts.get(canonicalStart);
      if (!targets) {
        targets = new Map((counterpart.all(...editionIds, seed.book, seed.chapter, seed.verse) as Row[]).map(row => [row.versionId, row]));
        counterparts.set(canonicalStart, targets);
      }
      for (const edition of editions) {
        if (edition.id === seed.versionId) continue;
        const target = targets.get(edition.id);
        if (!target || target.text.length > 12000 || (target.endVerse ?? target.verse) !== (seed.endVerse ?? seed.verse)) continue;
        if (!target.text.slice(0, 12000).toLowerCase().includes(other)) continue;
        // Coexisting unchanged occurrences do not attest a substitution: two
        // identical editions may both say "small child ... large child".
        // Require replacement in each direction, not a cross-occurrence match.
        const targetWords = words(target.text);
        if (targetWords.length > 384 || targetWords.includes(needle) || !targetWords.includes(other)) continue;
        const agreeing = [...contexts(target.text, other)].filter(signature => signatures.has(signature));
        if (agreeing.length) {
          const witnessed = found.get(reference(seed)) ?? { reference: { book: seed.book, chapter: seed.chapter, verse: seed.verse, endVerse: seed.endVerse }, contexts: new Set<string>() };
          agreeing.forEach(signature => witnessed.contexts.add(signature)); found.set(reference(seed), witnessed);
        }
      }
      // Four witnesses allow the target passage itself to be excluded below.
      if (found.size >= 4 && new Set([...found.values()].flatMap(value => [...value.contexts])).size >= 4) break;
    }
    proof = { witnesses: [...found.values()].map(({ reference, contexts }) => ({ reference, contexts: [...contexts] })) };
    if (cache.proofs.size >= 256) cache.proofs.delete(cache.proofs.keys().next().value!);
    cache.proofs.set(key, proof);
  }
  const witnesses: Proof['witnesses'] = [];
  for (const witness of proof.witnesses) {
    if (excluded && overlaps(witness.reference, excluded)) continue;
    // Merged verse layouts are not independent canonical evidence.
    if (witnesses.some(previous => overlaps(previous.reference, witness.reference))) continue;
    witnesses.push(witness);
  }
  return witnesses.length >= 3 && new Set(witnesses.flatMap(witness => witness.contexts)).size >= 3;
}
