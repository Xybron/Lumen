import type Database from 'better-sqlite3';
import type { LyricsSearchHit, Song } from '../../shared/worship.js';
import { decodeSong } from './worship-song.js';
import { NEGATIONS, QUALITY, characterLength, homophones, pairContractions, phoneticKey, prefixQuality, queryWords, rateWord, soundKey, spellingVariants, textingWord, textTokens, wordExpansions, wordSpans, type QueryWord } from './search-text.js';

// Manual song finding deliberately lives separately from matchLyrics(). Fuzzy
// operator suggestions must never broaden automatic listening/publication rules.
const RESULT_LIMIT = 100;
const EXCERPT_LENGTH = 168;
const FUZZY_VOCABULARY = 60_000;
const FUZZY_CANDIDATES = 256;
const FUZZY_ALTERNATIVES = 10;
const MAX_POSITIONS = 48;
const TITLE = 0, AUTHOR = 1, LYRICS = 2;
const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);
const REGION_BONUS = [8, 0, 5];

interface FuzzyIndex { deletes: Map<string, number[]>; grams: Map<string, number[]>; sounds: Map<string, number[]>; phonetics: Map<string, number[]> }
/** An in-memory word index of the whole library, rebuilt after song commits.
 * Regions are a song title, author or one lyric section. Postings list
 * [region, position] pairs so phrase order and nearby words can be ranked. */
interface LibraryIndex {
  dataVersion: number;
  songIds: string[];
  songRegions: number[][];
  regionSong: number[]; regionKind: number[]; regionLength: number[]; regionSection: (string | null)[]; regionText: string[];
  termIds: Map<string, number>; terms: string[]; postings: number[][]; songFrequency: number[];
  sorted: string[];
  fuzzy?: FuzzyIndex;
}
interface Alternative { term: number; quality: number; corrected: boolean; prefix: boolean; next?: number }
interface Token extends QueryWord { alternatives: Alternative[]; weight: number }
interface RegionMatch { region: number; quality: number[]; corrected: boolean[]; prefix: boolean[]; positions: number[][] }
interface Evaluation { coverage: number; count: number; typo: number; respelled: number; prefixes: number; run: number; runStart: number; span: number; score: number }
interface Ranked { song: number; key: number[]; title: string; match: () => LyricsSearchHit['match'] }
const indexes = new WeakMap<Database.Database, LibraryIndex>();

/** Call only after committing a song edit/import/deletion. Channel cue writes
 * intentionally do not invalidate this index. Other connections are detected by
 * SQLite data_version, including edits with the same song ID. */
export function invalidateLyricsSearch(db: Database.Database) { indexes.delete(db); }

/** Build the derived section index once for an existing library. Table creation
 * and backfill share one transaction, so interruption cannot leave an apparently
 * installed but empty index. Call after creating the ordinary songs table. */
export function ensureLyricsSearchIndex(db: Database.Database) {
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='song_sections_fts'").get()) return;
    db.exec("CREATE VIRTUAL TABLE song_sections_fts USING fts5(songId UNINDEXED,sectionId UNINDEXED,body,prefix='2 3 4')");
    db.exec(`INSERT INTO song_sections_fts(songId,sectionId,body)
      SELECT song.id,json_extract(section.value,'$.id'),json_extract(section.value,'$.text')
      FROM songs song,json_each(song.sections) section`);
  })();
}

/** Maintain the derived index inside the same transaction as the song/FTS edit.
 * The caller invalidates the in-memory search index only after that commit. */
export function updateLyricsSearchIndex(db: Database.Database, song: Song) {
  db.prepare('DELETE FROM song_sections_fts WHERE songId=?').run(song.id);
  const insert = db.prepare('INSERT INTO song_sections_fts(songId,sectionId,body) VALUES(?,?,?)');
  for (const section of song.sections) insert.run(song.id, section.id, section.text);
}

function build(db: Database.Database, dataVersion: number): LibraryIndex {
  const index: LibraryIndex = { dataVersion, songIds: [], songRegions: [], regionSong: [], regionKind: [], regionLength: [], regionSection: [], regionText: [],
    termIds: new Map(), terms: [], postings: [], songFrequency: [], sorted: [] };
  const lastSong: number[] = [];
  const rows = db.prepare('SELECT id,title,author,sections FROM songs ORDER BY rowid').all() as { id: string; title: string; author: string | null; sections: string }[];
  for (const row of rows) {
    let sections: { id?: unknown; text?: unknown }[] = [];
    try { const parsed = JSON.parse(row.sections); if (Array.isArray(parsed)) sections = parsed; } catch { /* An unreadable row stays out of search. */ }
    const song = index.songIds.push(row.id) - 1, regions: number[] = [];
    const addRegion = (kind: number, text: string, section: string | null) => {
      if (!text.trim()) return;
      const region = index.regionSong.push(song) - 1, tokens = textTokens(text);
      index.regionKind.push(kind); index.regionSection.push(section); index.regionText.push(text);
      index.regionLength.push(tokens.length ? tokens[tokens.length - 1].position + 1 : 0);
      regions.push(region);
      for (const token of tokens) {
        let id = index.termIds.get(token.value);
        if (id === undefined) { id = index.terms.push(token.value) - 1; index.termIds.set(token.value, id); index.postings.push([]); index.songFrequency.push(0); lastSong.push(-1); }
        index.postings[id].push(region, token.position);
        if (lastSong[id] !== song) { lastSong[id] = song; index.songFrequency[id]++; }
      }
    };
    addRegion(TITLE, String(row.title ?? ''), null);
    addRegion(AUTHOR, String(row.author ?? ''), null);
    for (const section of sections) if (typeof section?.text === 'string' && typeof section.id === 'string') addRegion(LYRICS, section.text, section.id);
    index.songRegions.push(regions);
  }
  index.sorted = [...index.terms].sort();
  return index;
}
function libraryIndex(db: Database.Database) {
  const dataVersion = db.pragma('data_version', { simple: true }) as number, cached = indexes.get(db);
  if (cached?.dataVersion === dataVersion) return cached;
  const index = build(db, dataVersion);
  indexes.set(db, index);
  return index;
}

function deletes(value: string) {
  const characters = Array.from(value);
  return new Set([value, ...characters.map((_, index) => characters.slice(0, index).join('') + characters.slice(index + 1).join(''))]);
}
function grams(value: string) {
  const characters = Array.from(value);
  return new Set(characters.slice(0, -2).map((_, index) => characters.slice(index, index + 3).join('')));
}
function append(target: Map<string, number[]>, key: string, id: number) {
  const posting = target.get(key);
  if (posting) posting.push(id); else target.set(key, [id]);
}
/** Typo structures are only built when a typed word is not in the library. */
function fuzzyIndex(index: LibraryIndex): FuzzyIndex {
  if (index.fuzzy) return index.fuzzy;
  const fuzzy: FuzzyIndex = { deletes: new Map(), grams: new Map(), sounds: new Map(), phonetics: new Map() };
  // Frequent words first, so bounded candidate lists keep the likeliest words.
  const ids = index.terms.map((_, id) => id).filter(id => { const size = characterLength(index.terms[id]); return size >= 3 && size <= 40 && !/^\p{N}+$/u.test(index.terms[id]); })
    .sort((left, right) => index.songFrequency[right] - index.songFrequency[left] || (index.terms[left] < index.terms[right] ? -1 : 1)).slice(0, FUZZY_VOCABULARY);
  for (const id of ids) {
    const term = index.terms[id];
    for (const key of deletes(term)) append(fuzzy.deletes, key, id);
    for (const key of grams(term)) append(fuzzy.grams, key, id);
    append(fuzzy.sounds, soundKey(term), id);
    append(fuzzy.phonetics, phoneticKey(term), id);
  }
  return index.fuzzy = fuzzy;
}

function lowerBound(values: string[], value: string) {
  let low = 0, high = values.length;
  while (low < high) { const middle = (low + high) >>> 1; if (values[middle] < value) low = middle + 1; else high = middle; }
  return low;
}
function completions(index: LibraryIndex, prefix: string, limit = Number.POSITIVE_INFINITY) {
  const result: number[] = [];
  for (let at = lowerBound(index.sorted, prefix); at < index.sorted.length && index.sorted[at].startsWith(prefix) && result.length < limit; at++) {
    if (index.sorted[at] !== prefix) result.push(index.termIds.get(index.sorted[at])!);
  }
  return result;
}

function typoAlternatives(index: LibraryIndex, typed: string): Alternative[] {
  const size = characterLength(typed);
  if (size < 2 || size > 40) return [];
  const fuzzy = fuzzyIndex(index), candidates = new Set<number>();
  // Two letters with a missing vowel: "hw" for how, "gd" for god.
  if (size === 2) {
    return (fuzzy.deletes.get(typed) ?? []).filter(id => characterLength(index.terms[id]) === 3).slice(0, 6)
      .map(term => ({ term, quality: QUALITY.missingLetter, corrected: true, prefix: false }));
  }
  const take = (ids: number[] | undefined, limit = FUZZY_CANDIDATES) => { for (const id of ids ?? []) { if (candidates.size >= limit) return; candidates.add(id); } };
  for (const key of deletes(typed)) take(fuzzy.deletes.get(key));
  take(fuzzy.sounds.get(soundKey(typed)), FUZZY_CANDIDATES + 64);
  take(fuzzy.phonetics.get(phoneticKey(typed)), FUZZY_CANDIDATES + 128);
  // Rare trigrams recover longer two-edit words and a typo followed by an
  // unfinished word. Never scan the full vocabulary or unbounded common grams.
  const postings = [...grams(typed)].map(key => fuzzy.grams.get(key) ?? []).filter(posting => posting.length).sort((a, b) => a.length - b.length).slice(0, 3);
  for (const posting of postings) take(posting.slice(0, 512), FUZZY_CANDIDATES * 2);
  const matches: (Alternative & { frequency: number })[] = [];
  for (const id of candidates) {
    const rated = rateWord(typed, index.terms[id], { prefix: true, typos: true });
    // Ordinary word beginnings are already offered by completions().
    if (rated?.corrected) matches.push({ term: id, quality: rated.quality, corrected: true, prefix: false, frequency: index.songFrequency[id] });
  }
  return matches.sort((a, b) => b.quality - a.quality || b.frequency - a.frequency || (index.terms[a.term] < index.terms[b.term] ? -1 : 1))
    .slice(0, FUZZY_ALTERNATIVES).map(({ frequency: _frequency, ...alternative }) => alternative);
}

/** Words typed together: "waymaker" is way + maker on consecutive positions. */
function splitWord(index: LibraryIndex, characters: string[]) {
  let split: Alternative | undefined, splitFrequency = 0;
  for (let cut = 2; cut <= characters.length - 2; cut++) {
    const left = index.termIds.get(characters.slice(0, cut).join('')), right = index.termIds.get(characters.slice(cut).join(''));
    if (left === undefined || right === undefined) continue;
    const frequency = Math.min(index.songFrequency[left], index.songFrequency[right]);
    if (frequency > splitFrequency) { split = { term: left, next: right, quality: QUALITY.joined, corrected: false, prefix: false }; splitFrequency = frequency; }
  }
  return split;
}

/** Every way one typed word can match indexed words. A common word that exists
 * in the library is never "corrected", so valid love never becomes live. */
function alternativesFor(index: LibraryIndex, word: QueryWord, last: boolean): Alternative[] {
  const found = new Map<string, Alternative>();
  const add = (alternative: Alternative) => {
    const key = `${alternative.term}:${alternative.next ?? ''}`, existing = found.get(key);
    if (!existing || existing.quality < alternative.quality) found.set(key, alternative);
  };
  let exactFrequency = 0, exactFound = false;
  for (const form of word.forms) {
    const exact = index.termIds.get(form);
    if (exact !== undefined) { add({ term: exact, quality: QUALITY.exact, corrected: false, prefix: false }); exactFound = true; exactFrequency = Math.max(exactFrequency, index.songFrequency[exact]); }
    // Contractions and their spelled-out words match each other, including
    // negations: "dont" and "do not" keep the same meaning.
    for (const words of wordExpansions(form)) {
      const ids = words.map(value => index.termIds.get(value));
      if (ids.some(id => id === undefined)) continue;
      add(ids.length === 1 ? { term: ids[0]!, quality: QUALITY.joined, corrected: false, prefix: false } : { term: ids[0]!, next: ids[1]!, quality: QUALITY.joined, corrected: false, prefix: false });
    }
    if (word.exactOnly || characterLength(form) < 2) continue;
    // saviour/savior and other spellings of the same word.
    for (const variant of spellingVariants(form)) { const id = index.termIds.get(variant); if (id !== undefined) add({ term: id, quality: QUALITY.joined, corrected: false, prefix: false }); }
    // Real words that sound alike: "their is power", "it is well with my sole".
    for (const other of homophones(form)) { const id = index.termIds.get(other); if (id !== undefined) add({ term: id, quality: QUALITY.sound, corrected: true, prefix: false }); }
    // A whole word never begins its own negation: do/don't, can/can't, with/without.
    for (const id of completions(index, form)) {
      if (exact === undefined || !NEGATIONS.has(index.terms[id])) add({ term: id, quality: prefixQuality(form, index.terms[id]), corrected: false, prefix: true });
    }
  }
  if (word.exactOnly || word.numeric) return [...found.values()];
  const typed = word.forms[0], characters = Array.from(typed);
  // Hymn spellings drop a vowel: vict'ry, heav'n, ev'ry, pow'r. The full word
  // finds the short form, and a short or typo'd form finds the full word.
  if (characters.length >= 4) for (let at = 1; at < characters.length; at++) if (VOWELS.has(characters[at])) {
    const id = index.termIds.get(characters.slice(0, at).join('') + characters.slice(at + 1).join(''));
    if (id !== undefined) add({ term: id, quality: QUALITY.elided, corrected: false, prefix: false });
  }
  for (let at = 1; at < characters.length; at++) for (const vowel of VOWELS) {
    const id = index.termIds.get(characters.slice(0, at).join('') + vowel + characters.slice(at).join(''));
    // her stays her; vict'ry (5 songs) also finds victory (42 songs).
    if (id !== undefined && (!exactFound || index.songFrequency[id] >= 4 * exactFrequency)) add({ term: id, quality: QUALITY.restored, corrected: true, prefix: false });
  }
  if (exactFound) {
    // A rare spelling in this library may itself be a typo (everyting, MAGESTY):
    // a rare word also finds much more common close words, and a long common
    // word finds the library's own rare misspellings of it.
    if (characters.length >= 4) for (const alternative of typoAlternatives(index, typed)) {
      const frequency = index.songFrequency[alternative.term];
      if (frequency >= Math.max(6, 8 * exactFrequency) || (characters.length >= 6 && frequency <= 2 && frequency * 4 <= exactFrequency)) add(alternative);
    }
    // A rare joined spelling (Waymaker Medley) still finds Way Maker.
    const split = exactFrequency <= 3 && characters.length >= 6 ? splitWord(index, characters) : undefined;
    if (split) add(split);
    return [...found.values()];
  }
  // A completed earlier word that only begins other words is likely misspelled.
  if ([...found.values()].some(alternative => alternative.prefix)) {
    if (!last) for (const alternative of typoAlternatives(index, typed)) add(alternative);
    return [...found.values()];
  }
  const split = splitWord(index, characters);
  if (split) add(split);
  for (const form of word.forms) for (const alternative of typoAlternatives(index, form)) add(alternative);
  return [...found.values()];
}

/** One number per word position, for fast adjacency sets. */
function place(region: number, position: number) { return region * 65_536 + position; }
/** How often `right` directly follows `left` in the library, up to `cap`. */
function adjacency(index: LibraryIndex, left: number | undefined, right: number | undefined, cap = 50) {
  if (left === undefined || right === undefined) return 0;
  const first = index.postings[left], second = index.postings[right], seen = new Set<number>();
  let count = 0;
  if (first.length <= second.length) {
    for (let item = 0; item < first.length; item += 2) seen.add(place(first[item], first[item + 1] + 1));
    for (let item = 0; item < second.length && count < cap; item += 2) if (seen.has(place(second[item], second[item + 1]))) count++;
  } else {
    for (let item = 0; item < second.length; item += 2) seen.add(place(second[item], second[item + 1]));
    for (let item = 0; item < first.length && count < cap; item += 2) if (seen.has(place(first[item], first[item + 1] + 1))) count++;
  }
  return count;
}

function regionMatches(index: LibraryIndex, tokens: Token[]) {
  const matches = new Map<number, RegionMatch>();
  const record = (region: number, token: number, alternative: Alternative, position: number) => {
    let match = matches.get(region);
    if (!match) {
      match = { region, quality: Array(tokens.length).fill(0), corrected: Array(tokens.length).fill(false), prefix: Array(tokens.length).fill(false), positions: tokens.map(() => []) };
      matches.set(region, match);
    }
    if (alternative.quality > match.quality[token]) {
      match.quality[token] = alternative.quality; match.corrected[token] = alternative.corrected; match.prefix[token] = alternative.prefix; match.positions[token] = [position];
    } else if (alternative.quality === match.quality[token] && match.positions[token].length < MAX_POSITIONS && !match.positions[token].includes(position)) match.positions[token].push(position);
  };
  tokens.forEach((token, at) => {
    for (const alternative of token.alternatives) {
      const list = index.postings[alternative.term];
      if (alternative.next === undefined) { for (let item = 0; item < list.length; item += 2) record(list[item], at, alternative, list[item + 1]); continue; }
      const following = new Set<number>(), second = index.postings[alternative.next];
      for (let item = 0; item < second.length; item += 2) following.add(place(second[item], second[item + 1]));
      for (let item = 0; item < list.length; item += 2) if (following.has(place(list[item], list[item + 1] + 1))) {
        record(list[item], at, alternative, list[item + 1]); record(list[item], at, alternative, list[item + 1] + 1);
      }
    }
  });
  return matches;
}

/** Longest stretch of the query, in typed order, found on consecutive words. */
function longestRun(match: RegionMatch, sequence: number[]) {
  let best = 0, start = -1, previous = new Map<number, { length: number; start: number }>(), previousToken = -1;
  for (const token of sequence) {
    const current = new Map<number, { length: number; start: number }>();
    for (const position of match.quality[token] > 0 ? match.positions[token] : []) {
      const before = previous.get(position - 1) ?? (token !== previousToken ? previous.get(position) : undefined);
      const chain = before ? { length: before.length + 1, start: before.start } : { length: 1, start: position };
      const existing = current.get(position);
      if (!existing || existing.length < chain.length) current.set(position, chain);
      if (chain.length > best || (chain.length === best && chain.start < start)) { best = chain.length; start = chain.start; }
    }
    previous = current; previousToken = token;
  }
  return { length: best, start };
}
function windowSpan(match: RegionMatch, count: number) {
  if (count <= 1) return 0;
  const ordered = match.positions.flatMap((positions, token) => match.quality[token] > 0 ? positions.map(position => ({ position, token })) : []).sort((a, b) => a.position - b.position);
  const seen = new Map<number, number>();
  let covered = 0, begin = 0, span = Number.POSITIVE_INFINITY;
  for (let end = 0; end < ordered.length; end++) {
    const count_ = (seen.get(ordered[end].token) ?? 0) + 1; seen.set(ordered[end].token, count_); if (count_ === 1) covered++;
    while (covered === count) {
      span = Math.min(span, ordered[end].position - ordered[begin].position);
      const left = seen.get(ordered[begin].token)! - 1; seen.set(ordered[begin].token, left); if (!left) covered--;
      begin++;
    }
  }
  return Number.isFinite(span) ? span : 0;
}
function evaluate(index: LibraryIndex, match: RegionMatch, tokens: Token[], sequence: number[], totalWeight: number): Evaluation {
  let covered = 0, count = 0, typo = 0, respelled = 0, prefixes = 0;
  tokens.forEach((token, at) => {
    if (!match.quality[at]) return;
    covered += token.weight * match.quality[at]; count++;
    if (match.corrected[at]) typo += 1 - match.quality[at];
    else if (match.prefix[at]) prefixes++;
    else respelled += 1 - match.quality[at];
  });
  const coverage = covered / totalWeight, run = longestRun(match, sequence), span = windowSpan(match, count);
  const gaps = Math.min(12, Math.max(0, span - (count - 1)) * 0.6);
  const score = 100 * coverage + 30 * (run.length / sequence.length) + REGION_BONUS[index.regionKind[match.region]] - gaps;
  return { coverage, count, typo, respelled, prefixes, run: run.length, runStart: run.start, span, score };
}

function excerpt(text: string, ranges: [number, number][]) {
  let start = 0, end = text.length;
  if (text.length > EXCERPT_LENGTH) {
    const starts = [...new Set(ranges.map(range => range[0]))].sort((a, b) => a - b);
    let best = -1, first = 0, last = 0;
    for (const position of starts) {
      const candidate = Math.min(Math.max(0, position - 36), text.length - EXCERPT_LENGTH);
      while (first < starts.length && starts[first] < candidate) first++;
      while (last < starts.length && starts[last] < candidate + EXCERPT_LENGTH) last++;
      if (last - first > best) { best = last - first; start = candidate; }
    }
    end = start + EXCERPT_LENGTH;
    // Keep original spelling/case and avoid half a word or surrogate pair at the
    // excerpt edges. The full original section remains in the Song payload.
    if (start > 0) {
      const boundary = text.slice(start, start + 24).search(/\s/u);
      if (boundary >= 0) start += boundary + 1;
      else if (/^[\uDC00-\uDFFF]$/.test(text[start])) start++;
    }
    if (end < text.length) {
      const boundary = text.slice(Math.max(start, end - 24), end).lastIndexOf(' ');
      if (boundary >= 0) end = Math.max(start, end - 24) + boundary;
      else if (/^[\uD800-\uDBFF]$/.test(text[end - 1])) end--;
    }
  }
  // Collapse whitespace while tracking where each original character lands.
  let output = start ? '…' : '', pendingSpace = false;
  const mapped = new Map<number, number>();
  for (let at = start; at < end; at++) {
    if (/\s/u.test(text[at])) { pendingSpace = output.length > (start ? 1 : 0); continue; }
    if (pendingSpace) { output += ' '; pendingSpace = false; }
    mapped.set(at, output.length); output += text[at];
  }
  const highlights: [number, number][] = [];
  for (const [from, to] of ranges) {
    const left = Math.max(from, start), right = Math.min(to, end);
    let begin: number | undefined, finish: number | undefined;
    for (let at = left; at < right; at++) if (mapped.has(at)) { begin ??= mapped.get(at); finish = mapped.get(at)! + 1; }
    if (begin !== undefined && finish !== undefined && (!highlights.length || highlights[highlights.length - 1][1] <= begin)) highlights.push([begin, finish]);
  }
  return { excerpt: `${output}${end < text.length ? '…' : ''}`, highlights };
}
function highlighted(index: LibraryIndex, match: RegionMatch) {
  const text = index.regionText[match.region], spans = wordSpans(text);
  const positions = [...new Set(match.positions.flatMap((positions, token) => match.quality[token] > 0 ? positions : []))].sort((a, b) => a - b);
  return excerpt(text, positions.flatMap(position => spans[position] ? [[spans[position].start, spans[position].end] as [number, number]] : []));
}

function compare(left: number[], right: number[]) {
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

function prepare(index: LibraryIndex, query: string) {
  const words = queryWords(query.slice(0, 500)).slice(0, 40);
  if (!words.some(word => characterLength(word.forms[0]) >= 2)) return null;
  const unique = new Map<string, number>(), sequence: number[] = [], tokens: Token[] = [];
  words.forEach((word, position) => {
    let at = unique.get(word.forms[0]);
    if (at === undefined) { at = tokens.push({ ...word, alternatives: alternativesFor(index, word, position === words.length - 1), weight: 1 }) - 1; unique.set(word.forms[0], at); }
    sequence.push(at);
  });
  // Words typed apart that the library writes as one: "there is" for there's,
  // "way maker" for Waymaker.
  const share = (left: Token, right: Token, term: number, quality: number, prefix: boolean) => {
    for (const token of [left, right]) if (!token.alternatives.some(alternative => alternative.term === term && alternative.next === undefined)) token.alternatives.push({ term, quality, corrected: false, prefix });
  };
  for (let at = 0; at + 1 < sequence.length; at++) {
    const left = tokens[sequence[at]], right = tokens[sequence[at + 1]];
    if (left === right) continue;
    for (const short of pairContractions(left.forms[0], right.forms[0])) { const term = index.termIds.get(short); if (term !== undefined) share(left, right, term, QUALITY.joined, false); }
    if (left.exactOnly || right.exactOnly) continue;
    const joined = left.forms[0] + right.forms[0], exact = index.termIds.get(joined);
    const ids = exact !== undefined ? [exact] : at + 2 === sequence.length ? completions(index, joined, 12) : [];
    for (const term of ids) share(left, right, term, exact !== undefined ? QUALITY.joined : QUALITY.joined * prefixQuality(joined, index.terms[term]), exact === undefined);
  }
  // Distinctive words matter more than common ones such as "the" or "you".
  const songs = Math.max(1, index.songIds.length);
  for (const token of tokens) {
    const frequency = Math.max(0, ...token.alternatives.filter(alternative => !alternative.corrected).map(alternative => index.songFrequency[alternative.term]));
    token.weight = token.negation || !frequency ? 1 : 0.3 + 0.7 * (1 - Math.sqrt(Math.min(1, frequency / songs)));
  }
  return { tokens, sequence };
}

/** Fast, read-only manual search over titles, authors and lyric sections. It
 * forgives typos, sound-alike spellings, missing apostrophes, plain letters for
 * ɛ/ɔ and one misremembered word in a longer line. Lyric results always name a
 * real section, so the operator can prepare the matched cue directly. */
export function searchLyrics(db: Database.Database, query: string): LyricsSearchHit[] {
  const index = libraryIndex(db), prepared = prepare(index, query);
  if (!prepared) return [];
  const { tokens, sequence } = prepared, n = tokens.length;
  const totalWeight = tokens.reduce((sum, token) => sum + token.weight, 0);
  const meaningful = tokens.filter(token => !token.negation).length;
  const bySong = new Map<number, RegionMatch[]>();
  for (const match of regionMatches(index, tokens).values()) {
    const song = index.regionSong[match.region], list = bySong.get(song);
    if (list) list.push(match); else bySong.set(song, [match]);
  }
  const ranked: (Ranked & { partial: boolean; score: number })[] = [];
  for (const [song, matches] of bySong) {
    const best = Array(n).fill(0) as number[], corrected = Array(n).fill(false) as boolean[];
    for (const match of matches) tokens.forEach((_, at) => {
      if (match.quality[at] > best[at]) { best[at] = match.quality[at]; corrected[at] = match.corrected[at]; }
    });
    const count = best.filter(Boolean).length, complete = count === n;
    if (!tokens.every((token, at) => !token.negation || best[at] > 0)) continue;
    const coverage = tokens.reduce((sum, token, at) => sum + token.weight * best[at], 0) / totalWeight;
    // A longer remembered line may contain one wrong or extra word.
    const partial = !complete;
    if (partial && !(meaningful >= 3 && count >= Math.max(2, Math.ceil(n / 2)) && coverage >= 0.6)) continue;
    const evaluated = matches.map(match => ({ match, value: evaluate(index, match, tokens, sequence, totalWeight) }));
    const title = evaluated.find(item => index.regionKind[item.match.region] === TITLE);
    const songTitle = index.regionText[index.songRegions[song][0]] ?? '';
    const anyCorrected = corrected.some((value, at) => value && best[at] > 0);
    // Every word in the title ranks first, unless a longer remembered line only
    // scatters over a title: "holy holy holy lord god almighty" is a lyric.
    if (title && title.value.count === n && (sequence.length <= 3 || title.value.run >= sequence.length - 1)) {
      const { value } = title, titleLength = index.regionLength[title.match.region];
      const exactness = value.run === sequence.length ? (sequence.length === titleLength && value.coverage >= 0.999 ? 0 : value.runStart === 0 ? 1 : 2) : 3;
      ranked.push({ song, title: songTitle, partial: false, score: Number.POSITIVE_INFINITY, key: [0, Math.round(value.typo * 100), value.prefixes, exactness, Math.round(value.respelled * 100), value.span, characterLength(songTitle)],
        match: () => ({ kind: 'title', sectionId: null, excerpt: songTitle, corrected: anyCorrected, highlights: highlighted(index, title.match).highlights }) });
      continue;
    }
    const lyrics = evaluated.filter(item => index.regionKind[item.match.region] === LYRICS)
      .sort((left, right) => right.value.count - left.value.count || right.value.score - left.value.score);
    const strongest = evaluated.reduce((top, item) => item.value.score > top.value.score ? item : top);
    const bestRun = Math.max(...evaluated.map(item => item.value.run));
    // Three words may drop one only around a remembered phrase: "amazing grace
    // newton" finds Amazing Grace, "praise name xyzzy" finds nothing.
    if (partial && meaningful < 4 && bestRun < count) continue;
    // Words spread over the title and several sections still identify the song.
    const spread = 100 * coverage - 8 + 10 * (bestRun / sequence.length);
    const score = Math.max(strongest.value.score, spread);
    const shown = index.regionKind[strongest.match.region] === LYRICS ? strongest : lyrics[0] && (!title || lyrics[0].value.count >= title.value.count) ? lyrics[0] : title;
    // Made for the few that are returned: most of a common word's matches never are.
    const match = (): LyricsSearchHit['match'] => ({
      ...(shown && index.regionKind[shown.match.region] === LYRICS ? { kind: 'lyrics' as const, sectionId: index.regionSection[shown.match.region], ...highlighted(index, shown.match) }
        : { kind: 'title' as const, sectionId: null, excerpt: songTitle, ...(shown && { highlights: highlighted(index, shown.match).highlights }) }),
      corrected: anyCorrected, ...(partial && { partial: true }) });
    ranked.push({ song, title: songTitle, partial, score, key: [1, -Math.round(score * 100), Math.round(strongest.value.typo * 100)], match });
  }
  // A weak partial guess should not trail behind a clearly better answer.
  const topScore = Math.max(Number.NEGATIVE_INFINITY, ...ranked.filter(item => item.key[0] === 1).map(item => item.score));
  const getSong = db.prepare('SELECT * FROM songs WHERE id=?');
  return ranked.filter(item => !item.partial || item.score >= topScore - 55)
    .sort((left, right) => compare(left.key, right.key) || left.title.localeCompare(right.title) || index.songIds[left.song].localeCompare(index.songIds[right.song]))
    .slice(0, RESULT_LIMIT).flatMap(item => {
      const row = getSong.get(index.songIds[item.song]);
      return row ? [{ song: decodeSong(row), match: item.match() }] : [];
    });
}

/** The query rewritten with this library's own spelling, for catalogue search
 * that only matches whole, correctly spelled words. Completes a last word that
 * is still being typed, preferring a word that follows the previous one here. */
export function suggestSongQuery(db: Database.Database, query: string): string | null {
  const index = libraryIndex(db), words = queryWords(query.slice(0, 200)).slice(0, 20);
  if (!words.length || !index.terms.length) return null;
  const known = (value: string) => index.termIds.get(value);
  const chosen: string[] = [];
  words.forEach((word, at) => {
    const form = word.forms[0], exact = word.forms.map(known).find(id => id !== undefined);
    const texting = textingWord(form);
    if (texting) { chosen.push(texting); return; }
    if (word.exactOnly || word.numeric) { chosen.push(form); return; }
    // Words that sit next to their neighbours somewhere in the library win.
    const previous = at ? known(chosen[at - 1]) : undefined, next = at + 1 < words.length ? known(words[at + 1].forms[0]) : undefined;
    const context = (id: number | undefined) => adjacency(index, previous, id) + adjacency(index, id, next);
    // A sound-alike real word is only swapped when the neighbours clearly say
    // so: "their is power" → there is power, "my sole" → my soul.
    const sounds = homophones(form).map(known).filter((id): id is number => id !== undefined);
    if (sounds.length) {
      const own = context(exact), best = sounds.map(id => ({ id, count: context(id) })).sort((left, right) => right.count - left.count)[0];
      if (best.count >= 2 && best.count > 2 * own) { chosen.push(index.terms[best.id]); return; }
      if (exact !== undefined) { chosen.push(form); return; }
    }
    // Ordinary words stay as typed; only a rare spelling here may be a typo.
    if (exact !== undefined && (index.songFrequency[exact] > 3 || characterLength(form) < 4)) { chosen.push(form); return; }
    const value = (quality: number, id: number) => quality * (1 + 0.08 * Math.log1p(index.songFrequency[id]));
    const minimum = exact === undefined ? 0 : Math.max(6, 8 * index.songFrequency[exact]);
    // Unfinished or misspelled: complete it or correct it with a word used here.
    const options = [
      ...(characterLength(form) >= 2 ? completions(index, form).map(id => ({ id, value: value(prefixQuality(form, index.terms[id]), id) })) : []),
      ...typoAlternatives(index, form).map(alternative => ({ id: alternative.term, value: value(alternative.quality, alternative.term) })),
    ].filter(option => index.songFrequency[option.id] >= minimum);
    if (exact !== undefined) options.push({ id: exact, value: 0 });
    if (!options.length) { chosen.push(form); return; }
    const best = options.slice().sort((left, right) => right.value - left.value).slice(0, 24)
      .map(option => ({ ...option, value: option.value + (adjacency(index, previous, option.id, 1) ? 3 : 0) + (adjacency(index, option.id, next, 1) ? 3 : 0) }))
      .sort((left, right) => right.value - left.value)[0];
    chosen.push(index.terms[best.id]);
  });
  const result = chosen.join(' ');
  return result === words.map(word => word.forms[0]).join(' ') ? null : result;
}
