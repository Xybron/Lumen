import type Database from 'better-sqlite3';
import type { ScriptureSelection } from '../../shared/worship.js';
import type { ScriptureQuoteMatch } from './scripture-quote-match.js';
import { normalizePassageWords as tokens, normalizePassageWord as stem, passageWordForms as forms, isPassageNumber } from './scripture-passage-words.js';
import { getScriptureLexicon } from './scripture-lexicon.js';
import { BOOK_NAMES } from './scripture-reference.js';
import { meaningfulQuoteWords } from './scripture-quote-evidence.js';

type Row = { id: number; versionId: string; book: number; chapter: number; verse: number; endVerse: number | null; text: string };
type Term = { key: string; forms: string[]; frequency: number; weight: number };
type Candidate = { selection: ScriptureSelection; score: number; unpenalized: number; common: string[]; windowKey: string; weakBoundary: boolean };
const MAX_WORDS = 384, MAX_ANCHORS = 6, MAX_ROWS = 72, MAX_WINDOWS = 24;
// A decimal detail such as 18.5 years belongs to one sentence and one count.
const SENTENCE_BOUNDARY = /[!?;]+|(?<!\d)\.|\.(?!\d)|\n\s*\n/;
// Rarity alone cannot make a generic report of religious speech distinctive.
const DISCOURSE = new Set(['message', 'prophet', 'people', 'speak', 'tell', 'deliver'].map(stem));
const quote = (word: string) => `"${word}"`;
const expression = (term: Term) => `(${term.forms.map(form => quote(form) + (form === term.key && /^[a-z]{3,}$/.test(form) ? '*' : '')).join(' OR ')})`;
const referenceKey = (selection: ScriptureSelection) => `${selection.book}:${selection.chapter}:${selection.verse}:${selection.endVerse ?? selection.verse}`;
function orderedSupport(heard: string[], source: string[]) {
  let previous = new Uint16Array(source.length + 1);
  for (const word of heard) {
    const current = new Uint16Array(source.length + 1);
    for (let index = 1; index <= source.length; index++) {
      current[index] = word === source[index - 1] ? previous[index - 1] + 1 : Math.max(previous[index], current[index - 1]);
    }
    previous = current;
  }
  return previous[source.length];
}
function containsRun(source: string[], heard: string[]) {
  return source.some((_, index) => heard.every((word, offset) => source[index + offset] === word));
}
function literalScaffolds(heard: string) {
  const words = heard.toLowerCase().match(/[a-z]+|\d+/g) ?? [];
  return [...new Set(words.flatMap((_, index) => {
    const phrase = words.slice(index, index + 4);
    return phrase.length === 4 && meaningfulQuoteWords(phrase) >= 2 ? [` ${phrase.join(' ')} `] : [];
  }))];
}

/** Indexed, bounded lexical passage retrieval. A narrative can distribute its
 * actors, actions and numbers across neighboring verses. All recovered matches
 * remain review-only; this does not establish general semantic understanding. */
export function matchScripturePassage(db: Database.Database, versionId: string, text: string): ScriptureQuoteMatch | null {
  if (text.length > 12000 || (text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) > MAX_WORDS) return null;
  const language = (db.prepare('SELECT language FROM bible_versions WHERE id=?').get(versionId) as { language: string } | undefined)?.language;
  if (!/^en(?:[-_]|$)/i.test(language ?? '')) return null;
  const heard = tokens(text); if (heard.length < 2) return null;
  const allScaffolds = literalScaffolds(text);
  const hints = BOOK_NAMES.flatMap((name, index) => {
    const match = new RegExp(`\\b(?:book of|letter to(?: the)?) ${name}\\b`, 'i').exec(text);
    return match ? [{ book: index + 1, prefix: text.slice(Math.max(0, match.index - 40), match.index) }] : [];
  });
  // A correction or two different book hints cannot silently hard-filter the
  // search to whichever book appears first in canonical order.
  if (hints.length > 1 || hints.some(hint => /\b(?:not|never|isn't|isnt)\b[^.!?;]*$/i.test(hint.prefix))) return null;
  const bookHint = hints[0]?.book ?? 0;
  const lexicon = getScriptureLexicon(db);
  const corpusSize = lexicon.documentCount();
  const terms = [...new Set(heard)].slice(0, 96).map(key => {
    const variants = forms(key);
    const frequency = variants.reduce((count, form) => count + (form.includes(' ') ? Math.min(...form.split(' ').map(word => lexicon.frequency(word))) : lexicon.frequency(form, form === key && /^[a-z]{3,}$/.test(form))), 0);
    return { key, forms: variants, frequency, weight: Math.min(DISCOURSE.has(key) ? 1.5 : 7, Math.log(1 + corpusSize / Math.max(1, frequency))) };
  }).filter(term => term.frequency > 0);
  if (terms.length < 2) return null;
  const allAnchors = terms.filter(term => term.frequency <= 5000 && (term.key.length >= 3 || /^\d+$/.test(term.key) && Number(term.key) >= 10)).sort((a, b) => a.frequency - b.frequency);
  const anchors = allAnchors.slice(0, MAX_ANCHORS);
  if (anchors.length < 2) return null;
  const pairSet = new Set(anchors.flatMap((term, index) => anchors.slice(index + 1).map(other => `(${expression(term)} AND ${expression(other)})`)));
  for (const sentence of text.split(SENTENCE_BOUNDARY)) {
    const local = new Set(tokens(sentence)), chosen = allAnchors.filter(term => local.has(term.key)).slice(0, 3);
    for (let index = 0; index < chosen.length; index++)for (const other of chosen.slice(index + 1)) pairSet.add(`(${expression(chosen[index])} AND ${expression(other)})`);
  }
  const pairs = [...pairSet].slice(0, 32);
  const select = db.prepare(`SELECT v.id,v.versionId,v.book,v.chapter,v.verse,v.endVerse,v.text
    FROM verses_fts f JOIN verses v ON v.id=f.rowid JOIN bible_versions b ON b.id=v.versionId
    WHERE verses_fts MATCH ? AND (lower(b.language)='en' OR lower(b.language) GLOB 'en[-_]*') ${bookHint ? `AND v.book=${bookHint}` : ''} ORDER BY rank,v.id LIMIT ?`);
  const rows = select.all(pairs.join(' OR '), MAX_ROWS + 1) as Row[];
  let limited = rows.length > MAX_ROWS;
  rows.splice(MAX_ROWS);
  // Very rare single anchors can seed neighboring verses (an actor in one,
  // action in the next). Common names alone must not trigger a broad scan.
  if (rows.length < MAX_ROWS) {
    const rare = anchors.filter(term => term.frequency <= 120).slice(0, 3);
    if (rare.length) rows.push(...select.all(rare.map(expression).join(' OR '), MAX_ROWS - rows.length) as Row[]);
  }
  // Short connector-rich phrases can be distinctive even when their content
  // words individually are common. Use bounded literal scaffolds as seeds;
  // their complete ordered content is still checked below.
  const literal = text.toLowerCase().match(/[a-z]+|\d+/g) ?? [];
  if (literal.length <= 48 && anchors.length <= 3 && rows.length < MAX_ROWS) {
    const scaffolds = allScaffolds.slice(0, 12).map(scaffold => quote(scaffold.trim()));
    if (scaffolds.length) rows.push(...select.all(scaffolds.join(' OR '), MAX_ROWS - rows.length) as Row[]);
  }
  if (!rows.length) return null;
  const weight = new Map(terms.map(term => [term.key, term.weight]));
  const heardSet = new Set(heard);
  type SpeechWindow = { words: string[]; context: string[]; numbers: string[]; names: string[]; raw: string; joined?: boolean };
  const sentences = text.split(SENTENCE_BOUNDARY).filter(part => part.trim());
  const speech = sentences.map(sentence => {
    const words = tokens(sentence);
    const actorText = bookHint ? sentence.replace(new RegExp(`\\b(?:book of|letter to(?: the)?) ${BOOK_NAMES[bookHint - 1]}\\b`, 'ig'), '') : sentence;
    const names = [...new Set((actorText.match(/\b[A-Z][a-z]{3,}\b/g) ?? []).map(word => stem(word.toLowerCase())))].filter(word =>
      words.includes(word) && !['lord', 'jesus', 'christ', 'holy', 'spirit'].includes(word));
    return { words, context: words, numbers: words.filter(isPassageNumber), names, raw: sentence };
  });
  const localWindows: SpeechWindow[] = [];
  for (const sentence of speech) {
    if (sentence.words.length >= 2 && sentence.words.length <= 24) localWindows.push(sentence);
    // Keep the originating sentence's actors and numeric details even when a
    // shorter window omits them. Cropping must not erase a contradictory age.
    for (let start = 0; start < sentence.words.length; start += 4) {
      const short = sentence.words.slice(start, start + 6);
      if (short.some(word => isPassageNumber(word) && Number(word) >= 10)) localWindows.push({ ...sentence, words: short });
      localWindows.push({ ...sentence, words: sentence.words.slice(start, start + 8) });
      if (start % 8 === 0) localWindows.push({ ...sentence, words: sentence.words.slice(start, start + 16) });
    }
  }
  // Provider line breaks and punctuation often separate a short clue from its
  // continuation. Include whole adjacent fragments, not only fixed strides.
  for (let start = 0; start < speech.length - 1; start++) {
    const adjacent = speech.slice(start, start + 2), words = adjacent.flatMap(part => part.words);
    if (words.length > 24) continue;
    localWindows.push({ words, context: words,
      joined: true,
      raw: adjacent.map(part => part.raw).join(' '),
      names: [...new Set(adjacent.flatMap(part => part.names))],
      numbers: [...new Set(adjacent.flatMap(part => part.numbers))] });
  }
  const annotated = speech.flatMap(sentence => sentence.words.map(word => ({ word, sentence })));
  for (let start = 0; start < annotated.length; start += 4) {
    for (const width of start % 8 === 0 ? [6, 8, 16] : [6, 8]) {
      const slice = annotated.slice(start, start + width);
      if (width === 6 && !slice.some(item => isPassageNumber(item.word) && Number(item.word) >= 10)) continue;
      const origins = [...new Set(slice.map(item => item.sentence))];
      if (origins.length < 2) continue;
      localWindows.push({
        words: slice.map(item => item.word),
        joined: origins.every(sentence => sentence.words.length <= 2),
        context: origins.flatMap(sentence => sentence.context),
        raw: origins.map(sentence => sentence.raw).join(' '),
        names: [...new Set(origins.flatMap(sentence => sentence.names))],
        numbers: [...new Set(origins.flatMap(sentence => sentence.numbers))]
      });
    }
  }
  const distinctWindows = new Map<string, SpeechWindow>();
  for (const window of localWindows) {
    const key = JSON.stringify([window.words, window.context, window.names, window.numbers, window.raw, !!window.joined]);
    if (!distinctWindows.has(key)) distinctWindows.set(key, window);
  }
  const preparedWindows = [...distinctWindows.values()].filter(window => window.words.length >= (bookHint ? 2 : 3)).map(window => {
    const unique = [...new Set(window.words)], context = [...new Set(window.context)];
    return { ...window, unique, context, scaffolds: literalScaffolds(window.raw),
      totalWeight: unique.reduce((sum, word) => sum + (weight.get(word) ?? 2), 0),
      contextWeight: context.reduce((sum, word) => sum + (weight.get(word) ?? 2), 0) };
  });
  const neighbors = db.prepare(`SELECT id,versionId,book,chapter,verse,endVerse,text FROM verses
    WHERE versionId=? AND book=? AND chapter=? AND verse BETWEEN ? AND ? ORDER BY verse LIMIT 5`);
  const target = db.prepare('SELECT verse,endVerse FROM verses WHERE versionId=? AND book=? AND chapter=? AND verse<=? AND coalesce(endVerse,verse)>=? ORDER BY verse');
  const candidates: Candidate[] = [];
  const seen = new Set<number>();
  const passages = new Set<string>();
  const rowWords = new Map<number, string[]>();
  const rowLiterals = new Map<number, string>();
  const literalFor = (row: Row) => {
    let literal = rowLiterals.get(row.id);
    if (!literal) { literal = ` ${(row.text.slice(0, 12000).toLowerCase().match(/[a-z]+|\d+/g) ?? []).join(' ')} `; rowLiterals.set(row.id, literal); }
    return literal;
  };
  const wordsFor = (row: Row) => {
    let words = rowWords.get(row.id);
    if (!words) { words = tokens(row.text).slice(0, MAX_WORDS); rowWords.set(row.id, words); }
    return words;
  };
  // Rank cheap normalized evidence before spending work on neighbors. Repeated
  // editions of a short incidental phrase must not consume the entire budget.
  const rowEvidence = (row: Row) => [...new Set(wordsFor(row))].filter(word => heardSet.has(word)).reduce((sum, word) => sum + (weight.get(word) ?? 0), 0)
    + (allScaffolds.some(scaffold => literalFor(row).includes(scaffold)) ? 8 : 0);
  const rowScores = new Map(rows.map(row => [row.id, rowEvidence(row)]));
  rows.sort((a, b) => rowScores.get(b.id)! - rowScores.get(a.id)! || a.id - b.id);
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const key = `${row.book}:${row.chapter}:${row.verse}:${row.endVerse ?? row.verse}`;
    if (!passages.has(key) && passages.size >= MAX_WINDOWS) { limited = true; continue; }
    passages.add(key);
    const adjacent = neighbors.all(row.versionId, row.book, row.chapter, Math.max(1, row.verse - 1), (row.endVerse ?? row.verse) + 1) as Row[];
    const center = adjacent.findIndex(verse => verse.id === row.id);
    if (center < 0) continue;
    const windows = [adjacent.slice(center, center + 1), adjacent.slice(Math.max(0, center - 1), center + 1), adjacent.slice(center, center + 2), adjacent];
    const examined = new Set<string>();
    for (const window of windows) {
      const windowKey = window.map(verse => verse.id).join(':');
      if (examined.has(windowKey)) continue;
      examined.add(windowKey);
      if (window.some((verse, index) => index > 0 && verse.verse !== (window[index - 1].endVerse ?? window[index - 1].verse) + 1)) continue;
      const tagged = window.flatMap(verse => wordsFor(verse).map(word => ({ word, verse })));
      const sourceWords = tagged.map(item => item.word), sourceSet = new Set(sourceWords);
      const sourceLiteral = window.map(literalFor).join('');
      const matched = [...sourceSet].filter(word => heardSet.has(word));
      const informative = matched.filter(word => (weight.get(word) ?? 0) >= 3.5);
      if (matched.length < (bookHint ? 2 : 3)) continue;
      const windowsWithEvidence = preparedWindows.flatMap(window => {
        const unique = window.unique;
        const common = unique.filter(word => sourceSet.has(word)), support = common.reduce((sum, word) => sum + (weight.get(word) ?? 2), 0);
        const coverage = support / window.totalWeight;
        if (window.joined && !bookHint && !window.scaffolds.some(scaffold => sourceLiteral.includes(scaffold))) return [];
        const compact = common.length >= 3 && common.length <= 5 && common.length === unique.length && containsRun(sourceWords, unique)
          && window.scaffolds.some(scaffold => sourceLiteral.includes(scaffold));
        if (informative.length < 2 && !(compact && common.filter(word => (weight.get(word) ?? 0) >= 3).length >= 2)) return [];
        // The named book is independent evidence. In a sparse case require a
        // rare content anchor too; a book plus generic words is insufficient.
        const bookScoped = !!bookHint && common.length >= 2 && common.some(word => terms.some(term => term.key === word && term.frequency <= 120));
        const supported = support + (bookScoped ? 6 : 0);
        if (common.length < (bookHint ? 2 : 3) || supported < (compact ? 9 : 15) || coverage < (bookScoped ? .65 : .72) || window.names.some(name => !sourceSet.has(name))) return [];
        // A short matching tail cannot stand in for an otherwise different
        // story. Require support from the surrounding sentence as well.
        const contextSupport = window.context.filter(word => sourceSet.has(word)).reduce((sum, word) => sum + (weight.get(word) ?? 2), 0);
        if (contextSupport < window.contextWeight * .5) return [];
        // Three scattered words are too weak to change their relationship. With
        // richer evidence the paraphrase may reorder some words, but sparse
        // matches must preserve the sequence of all identifying content words.
        if (orderedSupport(common, sourceWords) < Math.ceil(common.length * (common.length <= 4 ? 1 : .7))) return [];
        const numbers = window.numbers;
        if (numbers.some(number => !sourceSet.has(number))) return [];
        return [{ common, support: supported, coverage, compact, bookScoped, names: window.names, windowKey: unique.join(' ') }];
      }).sort((a, b) => b.support * b.coverage - a.support * a.coverage);
      const local = windowsWithEvidence[0]; if (!local) continue;
      const { support, coverage } = local;
      const sourceCoverage = local.common.length / Math.max(1, sourceSet.size);
      if (sourceCoverage < (local.bookScoped ? .05 : local.common.length >= 5 ? .15 : .25)) continue;
      const evidenceFloor = local.compact ? 3 : 3.5;
      const informativeWords = local.common.filter(word => (weight.get(word) ?? 0) >= evidenceFloor);
      const actions = informativeWords.filter(word => !local.names.includes(word));
      // Neighboring context can identify the speaker without unnecessarily
      // extending the selected passage beyond the independently supported act.
      const selectedEvidence = actions.length >= 3 ? actions : informativeWords;
      const evidenceRows = tagged.filter(item => selectedEvidence.includes(item.word)).map(item => item.verse);
      if (!evidenceRows.length) continue;
      const start = Math.min(...evidenceRows.map(verse => verse.verse)), end = Math.max(...evidenceRows.map(verse => verse.endVerse ?? verse.verse));
      if (end - start > 2) continue;
      const available = target.all(versionId, row.book, row.chapter, end, start) as { verse: number; endVerse: number | null }[];
      let next = start; for (const verse of available) { if (verse.verse !== next) break; next = (verse.endVerse ?? verse.verse) + 1; }
      if (next !== end + 1) continue;
      const selection: ScriptureSelection = { kind: 'scripture', versionId, book: row.book, chapter: row.chapter, verse: start, ...(end > start ? { endVerse: end } : {}) };
      // A continuation that contributes new evidence must not lose to an
      // identical shared prefix merely because it crosses a verse boundary.
      const independent = window.every(verse => local.common.some(word => wordsFor(verse).includes(word) && !window.some(other => other.id !== verse.id && wordsFor(other).includes(word))));
      const expandedEvidence = local.bookScoped && independent;
      const score = support * coverage / (1 + (expandedEvidence ? 0 : .55) * (end - start));
      if (score < (local.compact ? 9 : local.bookScoped ? 10 : 14)) continue;
      // One isolated descriptor in neighboring context cannot make that verse
      // part of the narrated act. Independently qualifying shorter candidates
      // remain available; otherwise abstain. A literal compact phrase or book
      // hint supplies extra evidence, as can a rival-resolving continuation
      // checked below against the same speech window. Repeated identifying
      // terms still corroborate an edge; they need not be exclusive to it.
      const selectedRows = window.filter(verse => verse.verse >= start && (verse.endVerse ?? verse.verse) <= end);
      const weakBoundary = end > start && !local.compact && !local.bookScoped
        && [selectedRows[0], selectedRows.at(-1)!].some(edge => {
          const edgeWords = new Set(wordsFor(edge));
          return local.common.filter(word => edgeWords.has(word)).length < 2;
        });
      candidates.push({ selection, score, unpenalized: support * coverage, common: local.common, windowKey: local.windowKey, weakBoundary });
    }
  }
  // Resolve a shared prefix against the SAME speech evidence. A neighboring
  // verse may supply the distinguishing continuation. This exception only
  // applies when the shorter evidence actually ties distinct passages.
  for (const expanded of candidates.filter(candidate => candidate.selection.endVerse)) {
    const prefixes = candidates.filter(candidate => !candidate.selection.endVerse && candidate.windowKey === expanded.windowKey
      && candidate.common.length >= 4 && candidate.common.length < expanded.common.length && candidate.common.every(word => expanded.common.includes(word)));
    const inside = prefixes.find(candidate => candidate.selection.book === expanded.selection.book && candidate.selection.chapter === expanded.selection.chapter
      && candidate.selection.verse >= expanded.selection.verse && candidate.selection.verse <= expanded.selection.endVerse!);
    if (!inside || !expanded.common.some(word => !inside.common.includes(word) && (weight.get(word) ?? 0) >= 3.5)) continue;
    const tied = prefixes.some(candidate => referenceKey(candidate.selection) !== referenceKey(inside.selection)
      && candidate.common.length === inside.common.length && candidate.common.every(word => inside.common.includes(word)));
    if (tied) { expanded.score = expanded.unpenalized; expanded.weakBoundary = false; }
  }
  const grouped = new Map<string, Candidate>();
  for (const candidate of candidates) {
    if (candidate.weakBoundary) continue;
    const key = referenceKey(candidate.selection); if (!grouped.has(key) || grouped.get(key)!.score < candidate.score) grouped.set(key, candidate);
  }
  const ranked = [...grouped.values()].sort((a, b) => b.score - a.score || a.selection.book - b.selection.book || a.selection.chapter - b.selection.chapter || a.selection.verse - b.selection.verse);
  const best = ranked[0]; if (!best) return null;
  const rival = ranked.find(candidate => candidate !== best && !(candidate.selection.book === best.selection.book && candidate.selection.chapter === best.selection.chapter && candidate.selection.verse <= (best.selection.endVerse ?? best.selection.verse) && (candidate.selection.endVerse ?? candidate.selection.verse) >= best.selection.verse));
  const ambiguous = !!rival && rival.score >= best.score * .85;
  return {
    selection: best.selection, score: Math.min(.85, Math.round(best.score) / 100), eligible: false, ambiguous,
    reason: ambiguous ? 'Related words point to more than one passage. Review the intended story or quotation.' : limited ? 'Possible passage from a limited set of matching verses. Other passages may fit; check the context before sending live.' : 'Possible passage from distinctive words and neighboring verses. Check the context before sending live.',
  };
}
