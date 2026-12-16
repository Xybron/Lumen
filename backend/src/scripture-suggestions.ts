import type Database from 'better-sqlite3';
import type { ListeningSuggestionKind, ScriptureSelection } from '../../shared/worship.js';
import { BOOK_NAMES, analyzeSpokenReferences, isSpokenChapterRequest } from './scripture-reference.js';
import { getScriptureLexicon } from './scripture-lexicon.js';
import { QUOTE_CONNECTORS, QUOTE_NEGATIONS } from './scripture-quote-evidence.js';

export interface RankedScriptureSuggestion {
  selection: ScriptureSelection;
  kind: ListeningSuggestionKind;
  label: string;
  score: number;
  matchedSnippet?: string;
}

export interface SuggestionContext {
  primary?: ScriptureSelection | null;
  primaryKind?: ListeningSuggestionKind;
  primaryScore?: number;
  live?: ScriptureSelection | null;
  recentChapter?: { book: number; chapter: number } | null;
  limit?: number;
}

interface VerseRow {
  id: number;
  versionId: string;
  book: number;
  chapter: number;
  verse: number;
  endVerse: number | null;
  text: string;
}

interface ClauseSlice {
  raw: string;
  tokens: string[];
  stems: string[];
  distinctiveTokens: string[];
  distinctive: string[];
  bookHints: number[];
  chapterHints: Array<{ book: number; chapter: number }>;
  recency: number;
}

interface DbCache {
  versionCount: number;
  englishVersions: string[];
  englishSet: Set<string>;
  languageStmt: Database.Statement;
  verseRangeStmt: Database.Statement;
  chapterExistsStmt: Database.Statement;
  fetchAllEditionsStmt: Database.Statement | null;
  ftsGlobalStmt: Database.Statement;
  ftsChapterStmt: Database.Statement;
}

const DB_CACHE = new WeakMap<Database.Database, DbCache>();

function getDbCache(db: Database.Database): DbCache {
  const count = (db.prepare('SELECT COUNT(*) AS c FROM bible_versions').get() as { c: number } | undefined)?.c ?? 0;
  const existing = DB_CACHE.get(db);
  if (existing && existing.versionCount === count) return existing;

  const englishVersions = (db.prepare(
    "SELECT id FROM bible_versions WHERE lower(language) = 'en' OR lower(language) GLOB 'en[-_]*' ORDER BY id"
  ).all() as Array<{ id: string }>).map(r => r.id);

  const placeholders = englishVersions.map(() => '?').join(',');
  const fetchAllEditionsStmt = englishVersions.length
    ? db.prepare(`
        SELECT id, versionId, book, chapter, verse, endVerse, text
        FROM verses
        WHERE versionId IN (${placeholders})
          AND book = ? AND chapter = ? AND verse = ?
      `)
    : null;

  const cache: DbCache = {
    versionCount: count,
    englishVersions,
    englishSet: new Set(englishVersions),
    languageStmt: db.prepare('SELECT language FROM bible_versions WHERE id = ?'),
    verseRangeStmt: db.prepare(
      'SELECT verse, endVerse FROM verses WHERE versionId = ? AND book = ? AND chapter = ? AND verse <= ? AND coalesce(endVerse, verse) >= ? ORDER BY verse'
    ),
    chapterExistsStmt: db.prepare(
      'SELECT 1 FROM verses WHERE versionId = ? AND book = ? AND chapter = ? LIMIT 1'
    ),
    fetchAllEditionsStmt,
    // Fast FTS queries without expensive global BM25 sorting across 200k+ rows.
    ftsGlobalStmt: db.prepare(`
      SELECT v.id, v.versionId, v.book, v.chapter, v.verse, v.endVerse, v.text
      FROM verses_fts f
      JOIN verses v ON v.id = f.rowid
      WHERE verses_fts MATCH ?
      LIMIT ?
    `),
    ftsChapterStmt: db.prepare(`
      SELECT v.id, v.versionId, v.book, v.chapter, v.verse, v.endVerse, v.text
      FROM verses_fts f
      JOIN verses v ON v.id = f.rowid
      WHERE verses_fts MATCH ?
        AND v.book = ? AND v.chapter = ?
      LIMIT ?
    `),
  };
  DB_CACHE.set(db, cache);
  return cache;
}

const SERMON_FILLER = new Set([
  ...QUOTE_CONNECTORS,
  ...QUOTE_NEGATIONS,
  'god', 'lord', 'jesus', 'christ', 'bible', 'scripture', 'scriptures', 'church',
  'people', 'person', 'thing', 'things', 'time', 'times', 'day', 'days', 'year', 'years',
  'life', 'lives', 'man', 'men', 'woman', 'women', 'word', 'words', 'say', 'says', 'said',
  'saying', 'tell', 'tells', 'told', 'know', 'knows', 'knew', 'known', 'see', 'sees', 'saw',
  'seen', 'come', 'comes', 'came', 'coming', 'go', 'goes', 'went', 'going', 'make', 'makes',
  'made', 'making', 'give', 'gives', 'gave', 'given', 'giving', 'take', 'takes', 'took',
  'taken', 'good', 'great', 'want', 'wants', 'wanted', 'need', 'needs', 'needed', 'look',
  'looks', 'looked', 'hear', 'hears', 'heard', 'speak', 'speaks', 'spoke',
  'spoken', 'listen', 'listening', 'today', 'now', 'amen', 'hallelujah', 'christian',
  'christians', 'believer', 'believers', 'pastor', 'brother', 'sister', 'family', 'place',
  'world', 'way', 'ways', 'name', 'hand', 'hands', 'heart', 'hearts', 'yourself', 'myself',
  'himself', 'herself', 'themselves', 'ourselves', 'somebody', 'everybody', 'anybody',
  'nobody', 'something', 'anything', 'everything', 'nothing', 'example', 'mean', 'means',
  'meaning', 'let', 'lets', 'put', 'get', 'gets', 'got', 'getting', 'still', 'even', 'also',
  'just', 'only', 'always', 'again', 'very', 'much', 'many', 'more', 'most', 'other',
  'another', 'first', 'second', 'third', 'one', 'two', 'three', 'four', 'five', 'six',
  'seven', 'eight', 'nine', 'ten', 'because', 'before', 'after', 'about', 'into', 'over',
  'under', 'through', 'against', 'between', 'within', 'upon', 'here', 'why', 'how', 'yes',
  'okay', 'ok', 'well', 'really', 'actually', 'basically', 'thank', 'thanks', 'please',
  'dear', 'friend', 'friends', 'guys', 'turn', 'read', 'reading', 'project', 'screen',
  'chapter', 'verse', 'verses', 'book', 'written', 'wrote', 'talking', 'talk', 'start',
  'starting', 'started', 'begin', 'beginning', 'keep', 'keeps', 'kept', 'bring', 'brings',
  'brought', 'find', 'found', 'call', 'called', 'calling', 'help', 'helps', 'work', 'works',
  'working', 'walk', 'walks', 'walking', 'live', 'living', 'lived', 'able', 'done', 'doing',
  'does', 'did', 'own', 'same', 'right', 'left', 'down', 'out', 'off', 'back', 'away',
  'around', 'together', 'never', 'ever', 'else', 'too', 'yet', 'then', 'than', 'such',
  'those', 'these', 'them', 'they', 'their', 'there', 'where', 'when', 'what', 'which',
  'while', 'whom', 'whose', 'been', 'being', 'having', 'trying', 'try',
  'think', 'thinking', 'thought', 'mind', 'situation', 'circumstance', 'circumstances',
  'problem', 'experience', 'experiences', 'different', 'certain', 'important', 'real',
  'true', 'new', 'old', 'next', 'last', 'whole', 'part', 'little', 'big', 'long', 'short',
  'devil', 'satan', 'sickness', 'poverty', 'business', 'community', 'manifestation',
  'purpose', 'purposes', 'control', 'sovereign', 'divine', 'ability', 'abilities',
  'born', 'saved', 'line', 'change', 'control', 'issue', 'issues', 'challenge', 'challenges',
]);

// High-signal biblical terms that overlap common English but carry genuine verse weight
// when paired with distinctive companions or inside contiguous phrase runs.
const BIBLICAL_KEEP = new Set([
  'spirit', 'fear', 'power', 'might', 'faith', 'grace', 'mercy', 'peace', 'joy', 'love',
  'truth', 'light', 'darkness', 'glory', 'holy', 'righteousness', 'salvation', 'dominion',
  'authority', 'trust', 'praise', 'blessed', 'blessing', 'enemy', 'enemies', 'sin', 'sins',
  'blood', 'cross', 'shepherd', 'morning', 'night', 'weeping', 'shadow', 'almighty',
  'refuge', 'fortress', 'secret', 'abide', 'dwell', 'dwells', 'dwelleth', 'torment',
  'warfare', 'weapons', 'carnal', 'strongholds', 'imaginations', 'imagined', 'exalts',
  'knowledge', 'exceedingly', 'abundantly', 'ask', 'think', 'virtue', 'praiseworthy',
  'perish', 'everlasting', 'eternal', 'mountain', 'mouth', 'tongue', 'fruitful', 'multiply',
  'replenish', 'subdue', 'serpents', 'scorpions', 'trample', 'slay', 'storm', 'storms',
  'winds', 'obey', 'babel', 'giants', 'canaan', 'honey', 'milk', 'covenant', 'promise',
  'promises', 'promised', 'healing', 'healed', 'stripes', 'wounds', 'armor', 'shield',
  'sword', 'helmet', 'breastplate', 'wrestle', 'flesh', 'principalities', 'deliver',
  'delivered', 'rescue', 'redeem', 'redeemed', 'redemption', 'forgive', 'forgiven',
  'forgiveness', 'repent', 'baptize', 'resurrection', 'kingdom', 'heaven', 'angels',
  'throne', 'lamb', 'lion', 'vine', 'branches', 'harvest', 'seed', 'sow', 'reap',
  'prayer', 'pray', 'praying', 'fasting', 'anointing', 'anointed', 'oil', 'cup', 'table',
  'valley', 'green', 'pastures', 'waters', 'restore', 'restores', 'refreshes', 'soul',
  'paths', 'rod', 'staff', 'comfort', 'goodness', 'forever', 'generations', 'courage',
  'strong', 'afraid', 'dismayed', 'meditate', 'prosper', 'law', 'hearing', 'ears',
  'snared', 'enslaved', 'believe', 'whatsoever', 'learned', 'received', 'fruit', 'death',
]);

// Pure grammatical stopwords (distinct from SERMON_FILLER). Used to allow 5–6 word
// verbatim quotes like "I can do all things through Christ" or "all things work together
// for good ... called according to his purpose" even when their individual words are common.
const PURE_STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'they', 'them', 'their', 'there',
  'were', 'was', 'are', 'is', 'be', 'been', 'being', 'have', 'has', 'had', 'not', 'but',
  'you', 'your', 'yours', 'she', 'her', 'his', 'him', 'our', 'ours', 'who', 'whom', 'whose',
  'what', 'which', 'when', 'where', 'why', 'how', 'can', 'will', 'would', 'should', 'could',
  'may', 'might', 'must', 'shall', 'did', 'does', 'do', 'into', 'onto', 'out', 'off', 'over',
  'under', 'then', 'than', 'also', 'just', 'very', 'too', 'now', 'here', 'yes', 'no', 'of',
  'to', 'in', 'on', 'at', 'by', 'as', 'an', 'or', 'if', 'it', 'its', 'my', 'me', 'we', 'us',
  'he', 'so', 'up', 'all', 'any', 'one', 'two', 'a', 'i',
]);
// Generic Christian sermon words: allowed to contribute inside runs or multi-word quotes,
// but NEVER counted as a "rare anchor" by themselves.
const GENERIC_SERMON_TERMS = new Set([
  'spirit', 'power', 'grace', 'authority', 'truth', 'peace', 'love', 'faith', 'mercy',
  'glory', 'holy', 'blessed', 'blessing', 'blood', 'cross', 'knowledge', 'pray', 'prayer',
  'praise', 'kingdom', 'heaven', 'heart', 'soul', 'flesh', 'strong', 'forever', 'law',
  'believe', 'learned', 'received', 'death', 'mouth', 'ask', 'think', 'fear', 'sin',
  'night', 'morning', 'joy', 'might', 'trust', 'promise', 'deliver', 'restore', 'redeem',
]);

// Unnumbered book family names spoken naturally in preaching ("according to Timothy", "in Corinthians").
const NUMBERED_BOOK_FAMILIES: Array<{
  numbered: Array<{ pattern: RegExp; book: number }>;
  fallback: { pattern: RegExp; books: number[] };
}> = [
  {
    numbered: [
      { pattern: /\b(?:1|first)\s+samuel\b/i, book: 9 },
      { pattern: /\b(?:2|second)\s+samuel\b/i, book: 10 },
    ],
    fallback: { pattern: /\bsamuel\b/i, books: [9, 10] },
  },
  {
    numbered: [
      { pattern: /\b(?:1|first)\s+kings\b/i, book: 11 },
      { pattern: /\b(?:2|second)\s+kings\b/i, book: 12 },
    ],
    fallback: { pattern: /\bkings\b/i, books: [11, 12] },
  },
  {
    numbered: [
      { pattern: /\b(?:1|first)\s+chronicles\b/i, book: 13 },
      { pattern: /\b(?:2|second)\s+chronicles\b/i, book: 14 },
    ],
    fallback: { pattern: /\bchronicles\b/i, books: [13, 14] },
  },
  {
    numbered: [
      { pattern: /\b(?:1|first)\s+corinthians?\b/i, book: 46 },
      { pattern: /\b(?:2|second)\s+corinthians?\b/i, book: 47 },
    ],
    fallback: { pattern: /\bcorinthians?\b/i, books: [46, 47] },
  },
  {
    numbered: [
      { pattern: /\b(?:1|first)\s+thessalonians?\b/i, book: 52 },
      { pattern: /\b(?:2|second)\s+thessalonians?\b/i, book: 53 },
    ],
    fallback: { pattern: /\bthessalonians?\b/i, books: [52, 53] },
  },
  {
    numbered: [
      { pattern: /\b(?:1|first)\s+timothy\b/i, book: 54 },
      { pattern: /\b(?:2|second)\s+timothy\b/i, book: 55 },
    ],
    fallback: { pattern: /\btimothy\b/i, books: [54, 55] },
  },
  {
    numbered: [
      { pattern: /\b(?:1|first)\s+peter\b/i, book: 60 },
      { pattern: /\b(?:2|second)\s+peter\b/i, book: 61 },
    ],
    fallback: { pattern: /\b(?:book|epistle|letter)\s+of\s+peter\b/i, books: [60, 61] },
  },
  {
    numbered: [
      { pattern: /\b(?:1|first)\s+john\b/i, book: 62 },
      { pattern: /\b(?:2|second)\s+john\b/i, book: 63 },
      { pattern: /\b(?:3|third)\s+john\b/i, book: 64 },
    ],
    fallback: { pattern: /\b(?:epistle|letter)\s+of\s+john\b/i, books: [62, 63, 64] },
  },
];

// Bible book names excluded from lexical keyword scoring so naming a book ("Philippians", "Corinthians",
// "Psalm") never matches verses that merely contain that book name or superscription.
const BOOK_TITLE_TOKENS = new Set([
  'genesis', 'exodus', 'leviticus', 'numbers', 'deuteronomy', 'joshua', 'judges', 'ruth',
  'samuel', 'kings', 'chronicles', 'ezra', 'nehemiah', 'esther', 'job', 'psalm', 'psalms',
  'proverbs', 'ecclesiastes', 'isaiah', 'jeremiah', 'lamentations', 'ezekiel', 'daniel',
  'hosea', 'joel', 'amos', 'obadiah', 'jonah', 'micah', 'nahum', 'habakkuk', 'zephaniah',
  'haggai', 'zechariah', 'malachi', 'matthew', 'mark', 'luke', 'john', 'acts', 'romans',
  'corinthian', 'corinthians', 'galatians', 'ephesians', 'philippians', 'colossians',
  'thessalonians', 'timothy', 'titus', 'philemon', 'hebrews', 'james', 'peter', 'jude',
  'revelation', 'revelations',
]);

const AMBIGUOUS_BOOK_NAMES = new Set(['Numbers', 'Judges', 'Ruth', 'Job', 'Mark', 'Acts', 'James', 'John', 'Peter']);

const SINGLE_BOOK_PATTERNS = BOOK_NAMES
  .map((name, index) => ({ name, book: index + 1 }))
  .filter(({ name }) => !/^[123] /.test(name))
  .map(({ name, book }) => ({
    name,
    book,
    ambiguous: AMBIGUOUS_BOOK_NAMES.has(name),
    pattern: name === 'Psalms'
      ? /\bpsalms?\b/i
      : name === 'Revelation'
        ? /\brevelations?\b/i
        : new RegExp(`\\b${name.replace(/\s+/g, '\\s+')}\\b`, AMBIGUOUS_BOOK_NAMES.has(name) ? '' : 'i'),
    cuePattern: new RegExp(`\\b(?:book of|in|from|according to|wrote|like(?: the way)?|gospel of|letter to(?: the)?|epistle of)\\s+${name}\\b`, 'i'),
  }));

export function stemScriptureWord(word: string): string {
  let w = word.toLowerCase();
  if (w === 'has' || w === 'hath' || w === 'hast' || w === 'had') return 'have';
  if (w === 'saith') return 'say';
  if (w === 'doth' || w === 'dost') return 'do';
  if (w === 'art') return 'are';
  if (w === 'shalt') return 'shall';
  if (w === 'wilt') return 'will';
  if (w === 'dwelleth' || w === 'dwells') return 'dwell';
  if (w === 'abideth' || w === 'abides') return 'abide';
  if (w === 'cometh' || w === 'comes') return 'come';
  if (w === 'maketh') return 'make';
  if (w === 'leadeth') return 'lead';
  if (w === 'restoreth') return 'restor';
  if (w === 'worketh') return 'work';
  if (w === 'exalteth' || w === 'exalts' || w === 'exalting') return 'exalt';
  if (w === 'believeth') return 'believ';
  if (w === 'multiply' || w === 'multiplies' || w === 'multiplied') return 'multiply';
  if (w === 'imaginations' || w === 'imagination' || w === 'imagined' || w === 'imagine') return 'imagin';
  if (w === 'hearing') return 'hearing';
  if (w === 'morning') return 'morning';
  if (w.length > 5 && /(?:eth|est)$/.test(w)) w = w.slice(0, -3);
  else if (w.length > 6 && /ingly$/.test(w)) w = w.slice(0, -5);
  else if (w.length > 6 && /ations?$/.test(w)) w = w.slice(0, -4);
  else if (w.length > 6 && /ness$/.test(w)) w = w.slice(0, -4);
  else if (w.length > 5 && /ies$/.test(w)) w = w.slice(0, -3) + 'y';
  else if (w.length > 5 && /ing$/.test(w)) w = w.slice(0, -3).replace(/([^s])\1$/, '$1');
  else if (w.length > 5 && /ly$/.test(w) && !/ply$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 4 && /ed$/.test(w)) w = w.slice(0, -2).replace(/([^s])\1$/, '$1');
  else if (w.length > 4 && /es$/.test(w) && /(?:sh|ch|ss|x|z)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 4 && /s$/.test(w) && !/(?:ss|ous|is|us)$/.test(w)) w = w.slice(0, -1);
  if (w.length >= 5 && w.endsWith('e') && !w.endsWith('ee')) w = w.slice(0, -1);
  return w.length >= 3 ? w : word.toLowerCase();
}

function tokenize(text: string): string[] {
  const raw = text.toLowerCase().replace(/[’']/g, '').match(/[a-z]+|\d+/g) ?? [];
  return raw.filter(t => t.length >= 2 || t === 'i' || t === 'a');
}

function stripAmplifications(text: string): string {
  // Remove Amplified Bible [editorial glosses] & (parentheticals) so multi-edition
  // union matching never mistakes commentary synonyms for actual spoken Scripture.
  return text.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ');
}

function isDistinctiveToken(token: string): boolean {
  if (token.length < 3 || /^\d+$/.test(token)) return false;
  if (BOOK_TITLE_TOKENS.has(token)) return false;
  if (BIBLICAL_KEEP.has(token)) return true;
  return !SERMON_FILLER.has(token);
}

function extractBookHints(raw: string): number[] {
  const hints = new Set<number>();
  for (const family of NUMBERED_BOOK_FAMILIES) {
    let matchedNumbered = false;
    for (const num of family.numbered) {
      if (num.pattern.test(raw)) {
        hints.add(num.book);
        matchedNumbered = true;
      }
    }
    if (!matchedNumbered && family.fallback.pattern.test(raw)) {
      for (const b of family.fallback.books) hints.add(b);
    }
  }
  for (const item of SINGLE_BOOK_PATTERNS) {
    if (item.ambiguous) {
      if (item.cuePattern.test(raw)) {
        hints.add(item.book);
        continue;
      }
      const match = item.pattern.exec(raw);
      if (match && match.index > 0 && !/[.!?]\s*$/.test(raw.slice(0, match.index))) {
        hints.add(item.book);
      }
    } else if (item.pattern.test(raw)) {
      hints.add(item.book);
    }
  }
  return [...hints];
}

function ftsTermForToken(token: string, stem: string): string {
  const cleanTok = token.replace(/[^a-z0-9]/g, '');
  const cleanStem = stem.replace(/[^a-z0-9]/g, '');
  if (cleanTok.length < 3) return '';
  // Use prefix wildcard ONLY on long distinctive stems (>= 6 chars) to keep FTS5 ultra-fast (<1ms).
  if (cleanStem.length >= 6) return `"${cleanStem}"*`;
  if (cleanStem.length >= 4 && cleanStem !== cleanTok) return `("${cleanTok}" OR "${cleanStem}")`;
  return `"${cleanTok}"`;
}

function sliceText(
  text: string,
  chapterValid: (book: number, chapter: number) => boolean,
): ClauseSlice[] {
  const rawSentences = text.split(/[.!?;:—–]+|\n+/).map(s => s.trim()).filter(Boolean);
  const segments: Array<{ raw: string; order: number }> = [];
  let order = 0;

  for (const sentence of rawSentences) {
    const words = tokenize(sentence);
    if (words.length < 3) continue;
    if (words.length <= 28) {
      segments.push({ raw: sentence, order: order++ });
    } else {
      const commaParts = sentence.split(/,\s*/).map(p => p.trim()).filter(p => tokenize(p).length >= 4);
      for (const part of commaParts) {
        if (tokenize(part).length <= 28) segments.push({ raw: part, order: order++ });
      }
      const rawWords = sentence.match(/\S+/g) ?? [];
      for (let start = 0; start < rawWords.length; start += 10) {
        const chunk = rawWords.slice(start, start + 22).join(' ');
        if (tokenize(chunk).length >= 5) segments.push({ raw: chunk, order: order++ });
        if (start + 22 >= rawWords.length) break;
      }
    }
  }

  for (let i = 0; i + 1 < rawSentences.length; i++) {
    const joined = `${rawSentences[i]} ${rawSentences[i + 1]}`;
    const count = tokenize(joined).length;
    if (count >= 6 && count <= 28) {
      segments.push({ raw: joined, order: order++ });
    }
  }

  // Deduplicate identical slices and bound to the most recent 14 slices for <20ms speed.
  const seenRaw = new Set<string>();
  const unique: Array<{ raw: string; order: number }> = [];
  for (const seg of segments) {
    const key = seg.raw.toLowerCase();
    if (!seenRaw.has(key)) { seenRaw.add(key); unique.push(seg); }
  }
  const bounded = unique.slice(-14);
  const total = Math.max(1, bounded.length);

  const globalBooks = extractBookHints(text);
  const globalRefs = analyzeSpokenReferences(text).references;
  const globalChapters = globalRefs
    .filter(r => r.chapter !== undefined && chapterValid(r.book, r.chapter))
    .map(r => ({ book: r.book, chapter: r.chapter! }));

  return bounded.map((seg, idx) => {
    const tokens = tokenize(seg.raw);
    const stems = tokens.map(stemScriptureWord);
    const distinctiveTokens = [...new Set(tokens.filter(isDistinctiveToken))];
    const distinctive = [...new Set(distinctiveTokens.map(stemScriptureWord))];
    const localBooks = extractBookHints(seg.raw);
    const localRefs = analyzeSpokenReferences(seg.raw).references;
    const localChapters = localRefs
      .filter(r => r.chapter !== undefined && chapterValid(r.book, r.chapter))
      .map(r => ({ book: r.book, chapter: r.chapter! }));
    return {
      raw: seg.raw,
      tokens,
      stems,
      distinctiveTokens,
      distinctive,
      bookHints: localBooks.length ? localBooks : globalBooks.length <= 2 ? globalBooks : [],
      chapterHints: localChapters.length ? localChapters : globalChapters.length <= 2 ? globalChapters : [],
      recency: (idx + 1) / total,
    };
  });
}

function longestContiguousRun(a: string[], b: string[]): number {
  let prev = new Uint16Array(b.length + 1);
  let best = 0;
  for (let i = 1; i <= a.length; i++) {
    const curr = new Uint16Array(b.length + 1);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        curr[j] = prev[j - 1] + 1;
        if (curr[j] > best) best = curr[j];
      }
    }
    prev = curr;
  }
  return best;
}

function orderedSubsequenceCount(clauseStems: string[], verseStems: string[]): number {
  let prev = new Uint16Array(verseStems.length + 1);
  for (const w of clauseStems) {
    const curr = new Uint16Array(verseStems.length + 1);
    for (let j = 1; j <= verseStems.length; j++) {
      curr[j] = w === verseStems[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], curr[j - 1]);
    }
    prev = curr;
  }
  return prev[verseStems.length];
}

function verseExistsInEdition(cache: DbCache, versionId: string, sel: ScriptureSelection): ScriptureSelection | null {
  const end = sel.endVerse ?? sel.verse;
  if (sel.chapter < 1 || sel.verse < 1 || end < sel.verse || end - sel.verse > 11) return null;
  const rows = cache.verseRangeStmt.all(versionId, sel.book, sel.chapter, end, sel.verse) as Array<{ verse: number; endVerse: number | null }>;
  if (!rows.length) return null;
  let next = sel.verse;
  for (const row of rows) {
    if (row.verse > next) return null;
    next = Math.max(next, (row.endVerse ?? row.verse) + 1);
  }
  if (next < end + 1) return null;
  return {
    kind: 'scripture',
    versionId,
    book: sel.book,
    chapter: sel.chapter,
    verse: sel.verse,
    ...(end > sel.verse ? { endVerse: end } : {}),
  };
}

function refKey(sel: ScriptureSelection): string {
  return `${sel.book}:${sel.chapter}:${sel.verse}:${sel.endVerse ?? sel.verse}`;
}

function cleanSnippet(raw: string): string {
  const trimmed = raw.replace(/\s+/g, ' ').trim();
  return trimmed.length > 110 ? `${trimmed.slice(0, 107).trimEnd()}…` : trimmed;
}

/**
 * Surgical ranked Top-3 Scripture retriever for live preaching.
 * Handles arbitrarily long blocks, multi-reference paragraphs, paraphrases,
 * and cross-version / blended translations across all installed English Bibles.
 * Always review-only (never authorizes automatic publication on its own).
 */
export function rankScriptureSuggestions(
  db: Database.Database,
  versionId: string,
  text: string,
  options: SuggestionContext = {},
): RankedScriptureSuggestion[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const limit = Math.max(1, Math.min(5, options.limit ?? 3));
  const cache = getDbCache(db);

  const language = (cache.languageStmt.get(versionId) as { language: string } | undefined)?.language;
  const english = /^en(?:[-_]|$)/i.test(language ?? '');
  const chapterValid = (book: number, chapter: number) => !!cache.chapterExistsStmt.get(versionId, book, chapter);

  const scored = new Map<string, RankedScriptureSuggestion>();
  const upsert = (item: RankedScriptureSuggestion) => {
    const valid = verseExistsInEdition(cache, versionId, item.selection);
    if (!valid) return;
    const normalized: RankedScriptureSuggestion = { ...item, selection: valid };
    const key = refKey(valid);
    const prev = scored.get(key);
    if (!prev || normalized.score > prev.score) scored.set(key, normalized);
  };

  // 1. Seed primary decision candidate if already confirmed by core matcher.
  if (options.primary) {
    const kind = options.primaryKind ?? 'reference';
    upsert({
      selection: options.primary,
      kind,
      label: kind === 'reference' ? 'Reference' : kind === 'cross-version' ? 'Cross-version' : kind === 'paraphrase' ? 'Paraphrase' : 'Exact quote',
      score: Math.max(options.primaryScore ?? 0.9, kind === 'reference' ? 0.99 : 0.9),
      matchedSnippet: cleanSnippet(trimmed),
    });
  }

  // 2. Extract ALL explicit & relaxed references in the block (no 96-word limit, no conflict drop),
  //    skipping negated citations ("that is not Psalm 103 verse 12").
  const spoken = analyzeSpokenReferences(trimmed);
  const completeRefs = spoken.negated
    ? []
    : spoken.references.filter(r => r.complete && r.chapter !== undefined && r.verse !== undefined);
  completeRefs.forEach((ref, idx) => {
    const recencyBoost = ((idx + 1) / Math.max(1, completeRefs.length)) * 0.03;
    upsert({
      selection: {
        kind: 'scripture',
        versionId,
        book: ref.book,
        chapter: ref.chapter!,
        verse: ref.verse!,
        ...(ref.endVerse ? { endVerse: ref.endVerse } : {}),
      },
      kind: 'reference',
      label: completeRefs.length > 1 && idx === completeRefs.length - 1 ? 'Latest reference' : 'Reference',
      score: Math.min(0.99, 0.95 + recencyBoost),
      matchedSnippet: cleanSnippet(trimmed),
    });
  });

  // Explicit chapter-open request ("Project Psalm 91 on the screen", "Open to Romans 8").
  // Record pending chapter fallbacks and only emit them at high score for explicit screen/project requests
  // or when no specific verse inside that chapter matched lexically.
  const explicitProjectCue = /\b(?:project|put|show|open\s+to|turn\s+to)\b/i.test(trimmed);
  const partialChapters = spoken.references.filter(r => !r.complete && r.chapter !== undefined && chapterValid(r.book, r.chapter));
  const chapterFallbacks: Array<{ book: number; chapter: number; explicit: boolean }> = [];
  for (const ref of partialChapters) {
    const isExplicit = isSpokenChapterRequest(trimmed, ref) || explicitProjectCue;
    if (isExplicit) {
      chapterFallbacks.push({ book: ref.book, chapter: ref.chapter!, explicit: true });
    }
  }

  // Relaxed bridge inside long prose (e.g. "John chapter 3 reading from verse 16").
  const relaxedBridge = /\b((?:[123]\s+)?[A-Za-z]+)\s+(?:chapter\s+)?(\d{1,3})\s*,?\s*(?:reading\s+from|from|down\s+at|starting\s+(?:at|from)|beginning\s+(?:at|from))\s+verses?\s+(?:number\s+)?(\d{1,3})\b/gi;
  for (const m of trimmed.matchAll(relaxedBridge)) {
    const parsed = analyzeSpokenReferences(`${m[1]} ${m[2]}:${m[3]}`).references[0];
    if (parsed?.complete) {
      upsert({
        selection: { kind: 'scripture', versionId, book: parsed.book, chapter: parsed.chapter!, verse: parsed.verse! },
        kind: 'reference',
        label: 'Reference',
        score: 0.94,
        matchedSnippet: cleanSnippet(m[0]),
      });
    }
  }

  // 3. Contextual verse jumps ("look at verse 3", "verse number 2", "the next verse") from active/recent chapter.
  const activeContext = options.recentChapter
    ?? (options.live ? { book: options.live.book, chapter: options.live.chapter } : null);
  if (activeContext) {
    const verseJump = /\b(?:look\s+at|read(?:\s+from)?|go\s+to|turn\s+to|from)?\s*verse\s+(?:number\s+)?(\d{1,3})\b/gi;
    let lastVerse: { v: number; text: string } | null = null;
    for (const m of trimmed.matchAll(verseJump)) {
      const v = Number(m[1]);
      if (v >= 1 && v <= 200) lastVerse = { v, text: m[0] };
    }
    if (lastVerse && !completeRefs.length) {
      upsert({
        selection: { kind: 'scripture', versionId, book: activeContext.book, chapter: activeContext.chapter, verse: lastVerse.v },
        kind: 'context',
        label: 'In chapter',
        score: 0.91,
        matchedSnippet: cleanSnippet(lastVerse.text),
      });
    } else if (options.live && /\b(?:the\s+)?next\s+verse\b/i.test(trimmed) && !completeRefs.length) {
      const nextVerse = (options.live.endVerse ?? options.live.verse) + 1;
      upsert({
        selection: { kind: 'scripture', versionId, book: options.live.book, chapter: options.live.chapter, verse: nextVerse },
        kind: 'context',
        label: 'Next verse',
        score: 0.9,
        matchedSnippet: 'Next verse',
      });
    }
  }

  if (!english) {
    return [...scored.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  }

  // 4. Surgical clause & sliding-window lexical retrieval across all installed English editions.
  const lexicon = getScriptureLexicon(db);
  const corpusSize = Math.max(1, lexicon.documentCount());
  const idfFromFreq = (freq: number): number => {
    if (freq <= 0) return 0;
    const effectiveCorpus = Math.max(corpusSize, 12000);
    const effectiveFreq = corpusSize < 12000 && freq > 6 ? freq * (12000 / corpusSize) : freq;
    return Math.min(8.5, Math.log(1 + effectiveCorpus / Math.max(1, effectiveFreq)));
  };
  const idfExact = (token: string): number => {
    const freq = lexicon.frequency(token, false);
    if (freq <= 0) {
      const stem = stemScriptureWord(token);
      return idfFromFreq(lexicon.frequency(stem, true));
    }
    return idfFromFreq(freq);
  };
  const idfStem = (stem: string): number => {
    const freq = stem.length >= 6 ? lexicon.frequency(stem, true) : lexicon.frequency(stem, false);
    if (freq <= 0) return idfFromFreq(lexicon.frequency(stem, true));
    return idfFromFreq(freq);
  };

  const slices = sliceText(trimmed, chapterValid);
  if (!slices.length) {
    return [...scored.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  }

  const candidateRows = new Map<string, VerseRow[]>();
  const phraseCandidateKeys = new Set<string>();
  const addRows = (rows: VerseRow[], fromPhrase = false) => {
    for (const row of rows) {
      if (!cache.englishSet.has(row.versionId)) continue;
      const k = `${row.book}:${row.chapter}:${row.verse}:${row.endVerse ?? row.verse}`;
      if (fromPhrase) phraseCandidateKeys.add(k);
      let list = candidateRows.get(k);
      if (!list) { list = []; candidateRows.set(k, list); }
      if (list.length < 7 && !list.some(r => r.versionId === row.versionId)) list.push(row);
    }
  };

  const runFts = (query: string, cap: number, books?: number[], chapter?: { book: number; chapter: number }, fromPhrase = false) => {
    if (!query) return;
    try {
      if (chapter) {
        addRows(cache.ftsChapterStmt.all(query, chapter.book, chapter.chapter, cap) as VerseRow[], fromPhrase);
      } else if (books?.length) {
        const placeholders = books.map(() => '?').join(',');
        const rows = db.prepare(`
          SELECT v.id, v.versionId, v.book, v.chapter, v.verse, v.endVerse, v.text
          FROM verses_fts f
          JOIN verses v ON v.id = f.rowid
          WHERE verses_fts MATCH ?
            AND v.book IN (${placeholders})
          LIMIT ?
        `).all(query, ...books, cap) as VerseRow[];
        addRows(rows, fromPhrase);
      } else {
        addRows(cache.ftsGlobalStmt.all(query, cap) as VerseRow[], fromPhrase);
      }
    } catch { /* Ignore malformed FTS token edge cases cleanly. */ }
  };

  const queriedGlobalPairs = new Set<string>();
  const queriedPhrases = new Set<string>();
  const queriedScoped = new Set<string>();

  for (const slice of slices) {
    // Rank distinctive tokens by corpus-relative IDF (scales cleanly from 1 to 10+ installed Bibles).
    const ranked = slice.distinctiveTokens
      .map(token => {
        const stem = stemScriptureWord(token);
        const weight = idfExact(token);
        const term = ftsTermForToken(token, stem);
        return { token, stem, weight, term };
      })
      .filter(t => t.weight >= 3.2 && t.term)
      .sort((a, b) => b.weight - a.weight);

    // 4a. Chapter-scoped retrieval (explicit chapter mentions + active/recent chapter context).
    const chapterTargets = [...slice.chapterHints];
    if (activeContext && !chapterTargets.some(c => c.book === activeContext.book && c.chapter === activeContext.chapter)) {
      chapterTargets.push(activeContext);
    }
    if (chapterTargets.length && ranked.length >= 1) {
      const terms = [...new Set(ranked.slice(0, 5).map(t => t.term))];
      for (const ch of chapterTargets.slice(0, 2)) {
        const key = `ch:${ch.book}:${ch.chapter}:${terms.join('|')}`;
        if (!queriedScoped.has(key)) {
          queriedScoped.add(key);
          runFts(terms.join(' OR '), 20, undefined, ch);
        }
      }
    }

    // 4b. Book-scoped retrieval (including single rare anchor like "imaginations" in 2 Corinthians,
    //     and 4-word verbatim runs like "yet will I trust" in Job).
    if (slice.bookHints.length && ranked.length >= 1) {
      const topTerms = [...new Set(ranked.slice(0, 5).map(t => t.term))];
      const exprs: string[] = [];
      for (let i = 0; i < Math.min(topTerms.length, 4); i++) {
        for (let j = i + 1; j < Math.min(topTerms.length, 5); j++) {
          exprs.push(`(${topTerms[i]} AND ${topTerms[j]})`);
        }
      }
      // Single ultra-rare term inside an explicitly named book (e.g. "2 Corinthians ... imaginations").
      if (ranked[0].weight >= 6.5) exprs.push(ranked[0].term);
      // 4-word contiguous phrase inside a named book (e.g. "Job ... yet will I trust").
      for (let i = 0; i + 4 <= slice.tokens.length && exprs.length < 8; i++) {
        const span = slice.tokens.slice(i, i + 4);
        if (span.some(t => isDistinctiveToken(t) && idfExact(t) >= 4.2)) {
          exprs.push(`"${span.join(' ')}"`);
        }
      }
      if (exprs.length) {
        const key = `bk:${slice.bookHints.join(',')}:${exprs.slice(0, 6).join('|')}`;
        if (!queriedScoped.has(key)) {
          queriedScoped.add(key);
          runFts(exprs.slice(0, 6).join(' OR '), 24, slice.bookHints);
        }
      }
    }

    // 4c. Literal 4-word & 5-word contiguous phrases (ultra-fast in FTS5; catches verbatim quotes
    //     including famous common-word verses like "I can do all things through Christ" or
    //     "all things work together for good").
    const phraseQueries: string[] = [];
    for (let i = 0; i + 4 <= slice.tokens.length; i++) {
      const span = slice.tokens.slice(i, i + 4);
      const distInSpan = span.filter(isDistinctiveToken);
      const hasStrongSpanWord = distInSpan.length >= 2
        || (distInSpan.length === 1 && idfExact(distInSpan[0]) >= 5.2);
      if (hasStrongSpanWord) {
        const q = `"${span.join(' ')}"`;
        if (!queriedPhrases.has(q)) {
          queriedPhrases.add(q);
          phraseQueries.push(q);
        }
      }
    }
    for (let i = 0; i + 5 <= slice.tokens.length; i += 2) {
      const span = slice.tokens.slice(i, i + 5);
      const contentInSpan = span.filter(t => t.length >= 3 && !PURE_STOPWORDS.has(t) && !BOOK_TITLE_TOKENS.has(t));
      if (contentInSpan.length >= 2) {
        const q = `"${span.join(' ')}"`;
        if (!queriedPhrases.has(q)) {
          queriedPhrases.add(q);
          phraseQueries.push(q);
        }
      }
    }
    if (phraseQueries.length) {
      runFts(phraseQueries.slice(-12).join(' OR '), 24, undefined, undefined, true);
    }

    // 4d. Global selective IDF triples & rare pairs (catches paraphrases & KJV+NIV blends!).
    if (ranked.length >= 2) {
      const top = ranked.slice(0, 5);
      const exprs: string[] = [];
      if (top.length >= 3) {
        // Test up to 4 triples among top 4 stems so a single incidental word in a long sentence
        // cannot crowd out a genuine 3-word biblical triad (e.g. "not by power, not by might, by the Spirit").
        const n = Math.min(top.length, 4);
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++) {
            for (let k = j + 1; k < n; k++) {
              const triple = `(${top[i].term} AND ${top[j].term} AND ${top[k].term})`;
              if (!queriedGlobalPairs.has(triple)) {
                queriedGlobalPairs.add(triple);
                exprs.push(triple);
              }
            }
          }
        }
      }
      for (let i = 0; i < Math.min(top.length, 4); i++) {
        for (let j = i + 1; j < Math.min(top.length, 5); j++) {
          const pairIdf = top[i].weight + top[j].weight;
          if (pairIdf < 10.2) continue;
          const a = top[i].term, b = top[j].term;
          if (a === b) continue;
          const pair = a < b ? `(${a} AND ${b})` : `(${b} AND ${a})`;
          if (!queriedGlobalPairs.has(pair)) {
            queriedGlobalPairs.add(pair);
            exprs.push(pair);
          }
        }
      }
      if (exprs.length) {
        runFts(exprs.slice(0, 6).join(' OR '), 24);
      }
    }
  }

  // 5. Fetch all installed English translations via primary index (0.03ms/verse) & score surgically.
  if (candidateRows.size > 0 && cache.fetchAllEditionsStmt) {
    const textDistinctive = new Set(slices.flatMap(s => s.distinctive));
    const quickRanked = [...candidateRows.entries()].map(([k, rows]) => {
      const union = new Set<string>();
      for (const r of rows) {
        const clean = r.versionId === versionId ? r.text : stripAmplifications(r.text);
        for (const w of tokenize(clean)) if (isDistinctiveToken(w)) union.add(stemScriptureWord(w));
      }
      let overlapIdf = 0;
      for (const st of union) if (textDistinctive.has(st)) overlapIdf += idfStem(st);
      const sample = rows[0];
      if (phraseCandidateKeys.has(k)) overlapIdf += 6;
      if (activeContext && sample.book === activeContext.book && sample.chapter === activeContext.chapter) overlapIdf += 4;
      return { k, rows, overlapIdf };
    }).sort((a, b) => b.overlapIdf - a.overlapIdf).slice(0, 28);

    for (const entry of quickRanked) {
      const sample = entry.rows[0];
      const allEditions = cache.fetchAllEditionsStmt.all(
        ...cache.englishVersions,
        sample.book,
        sample.chapter,
        sample.verse,
      ) as VerseRow[];

      const editionData = (allEditions.length ? allEditions : entry.rows).map(row => {
        // Strip AMP editorial glosses [like this] from cross-edition text so they never cause false matches.
        const clean = row.versionId === versionId ? row.text : stripAmplifications(row.text);
        const toks = tokenize(clean);
        const stms = toks.map(stemScriptureWord);
        const dist = [...new Set(toks.filter(isDistinctiveToken).map(stemScriptureWord))];
        return { row, toks, stms, dist, distSet: new Set(dist), isParaphraseEdition: /^(?:MSG|AMP)$/i.test(row.versionId) };
      });

      // Multi-edition union excludes MSG/AMP bloat unless those are the selected edition,
      // while standard translations (KJV, NKJV, NIV, NLT, ESV, NASB, CSB...) combine freely!
      const coreEditions = editionData.filter(e => !e.isParaphraseEdition || e.row.versionId === versionId);
      const unionSource = coreEditions.length ? coreEditions : editionData;
      const unionDist = new Set<string>();
      for (const ed of unionSource) for (const st of ed.dist) unionDist.add(st);

      const unionContent = new Set<string>();
      for (const ed of unionSource) {
        for (const t of ed.toks) if (t.length >= 3 && !PURE_STOPWORDS.has(t)) unionContent.add(stemScriptureWord(t));
      }

      const distLengths = unionSource.map(e => Math.max(1, e.dist.length)).sort((a, b) => a - b);
      const medianEdDist = Math.max(2, distLengths[Math.floor(distLengths.length / 2)]);

      let bestSliceScore = 0;
      let bestKind: ListeningSuggestionKind = 'paraphrase';
      let bestLabel = 'Paraphrase';
      let bestSnippet = '';

      for (const slice of slices) {
        const matchedUnion = slice.distinctive.filter(st => unionDist.has(st));
        const sliceContentStems = [...new Set(slice.tokens.filter(t => t.length >= 3 && !PURE_STOPWORDS.has(t)).map(stemScriptureWord))];
        const matchedContent = sliceContentStems.filter(st => unionContent.has(st));
        if (matchedUnion.length < 1 && matchedContent.length < 3) continue;

        const matchedWeights = matchedUnion.map(st => idfStem(st));
        const matchedIdf = matchedWeights.reduce((sum, w) => sum + w, 0);
        const maxMatchedIdf = matchedWeights.length ? Math.max(...matchedWeights) : 0;
        const nonGenericCount = slice.distinctiveTokens.filter(tok =>
          !GENERIC_SERMON_TERMS.has(tok) && unionDist.has(stemScriptureWord(tok))
        ).length;

        const bookBoosted = slice.bookHints.includes(sample.book);
        const chapterBoosted = slice.chapterHints.some(ch => ch.book === sample.book && ch.chapter === sample.chapter);
        const contextBoosted = !!activeContext && activeContext.book === sample.book && activeContext.chapter === sample.chapter;

        let bestRun = 0;
        let bestRunInSelected = false;
        let bestOrdered = 0;
        let bestSingleDistMatched = 0;

        for (const ed of editionData) {
          const run = longestContiguousRun(slice.stems, ed.stms);
          if (run > bestRun || (run === bestRun && ed.row.versionId === versionId)) {
            bestRun = run;
            bestRunInSelected = ed.row.versionId === versionId;
          }
          const singleMatched = slice.distinctive.filter(st => ed.distSet.has(st));
          if (singleMatched.length > bestSingleDistMatched) bestSingleDistMatched = singleMatched.length;
          const ordered = orderedSubsequenceCount(slice.stems, ed.stms);
          if (ordered > bestOrdered) bestOrdered = ordered;
        }

        const unionVerseCov = Math.min(1, matchedUnion.length / medianEdDist);
        const clauseCov = matchedUnion.length / Math.max(1, slice.distinctive.length);

        const hitPositions: number[] = [];
        slice.stems.forEach((st, idx) => {
          if (unionDist.has(st) && isDistinctiveToken(slice.tokens[idx])) hitPositions.push(idx);
        });
        const spanLen = hitPositions.length >= 2
          ? hitPositions[hitPositions.length - 1] - hitPositions[0] + 1
          : hitPositions.length === 1 ? 1 : 99;
        const tightSpan = spanLen <= 16;

        // SURGICAL PRECISION GATE:
        // Requires verbatim/near-verbatim phrase alignment, iconic distinctive phrasing,
        // dense ordered multi-word paraphrase, OR explicit book/chapter guidance.
        const gateVerbatim =
          (bestRun >= 7 && matchedContent.length >= 2)
          || (bestRun >= 6 && matchedContent.length >= 3 && (matchedIdf >= 4.0 || bestOrdered >= 8))
          || (bestRun >= 5 && matchedUnion.length >= 2 && matchedIdf >= 8.5 && (nonGenericCount >= 1 || matchedIdf >= 10.0 || contextBoosted))
          || (bestRun >= 5 && matchedContent.length >= 5 && bestOrdered >= 9)
          || (bestRun >= 4 && matchedUnion.length >= 2 && matchedIdf >= 10.5 && (nonGenericCount >= 1 || contextBoosted));

        const gateIconicPhrase =
          bestRun >= 3
          && matchedUnion.length >= 2
          && matchedIdf >= 10.5
          && maxMatchedIdf >= 5.5
          && nonGenericCount >= 1
          && spanLen <= 10
          && (unionVerseCov >= 0.22 || bestOrdered >= 5);

        const gateDenseParaphrase =
          matchedUnion.length >= 3
          && matchedIdf >= 16.0
          && maxMatchedIdf >= 5.5
          && nonGenericCount >= 2
          && bestSingleDistMatched >= 2
          && bestOrdered >= 5
          && (bestRun >= 2 || matchedUnion.length >= 4)
          && tightSpan
          && (bestOrdered / Math.max(4, spanLen) >= 0.38)
          && unionVerseCov >= 0.30
          && clauseCov >= 0.30;

        // Classic 3-anchor doctrinal triads (e.g. "not by power, not by might, by the spirit")
        // where ordered alignment is strong even though individual words are frequent in the Bible.
        const gateOrderedTriad =
          matchedUnion.length >= 3
          && bestSingleDistMatched >= 3
          && matchedIdf >= 12.0
          && bestRun >= 3
          && bestOrdered >= 6
          && spanLen <= 16;

        const gateChapterGuided = chapterBoosted && (
          (matchedUnion.length >= 2 && matchedIdf >= 8.2 && (bestRun >= 2 || bestOrdered >= 3))
          || (matchedUnion.length >= 1 && matchedIdf >= 5.0 && bestRun >= 3)
          || (matchedUnion.length >= 1 && matchedIdf >= 6.0 && nonGenericCount >= 1 && slice.tokens.length <= 20)
        );

        const gateBookGuided = bookBoosted && (
          (matchedUnion.length >= 2 && matchedIdf >= 9.5 && (bestRun >= 2 || (bestOrdered >= 4 && unionVerseCov >= 0.28)))
          || (bestRun >= 4 && matchedIdf >= 4.0)
          || (matchedUnion.length === 1 && matchedIdf >= 7.2 && nonGenericCount >= 1 && slice.tokens.length <= 16)
        );

        if (!gateVerbatim && !gateIconicPhrase && !gateDenseParaphrase && !gateOrderedTriad && !gateChapterGuided && !gateBookGuided) {
          continue;
        }

        // Calibrated scoring (never saturates generic matches at 0.89).
        let score = 0;
        score += Math.min(0.32, matchedIdf / 38);
        score += Math.min(0.28, bestRun / 14);
        score += Math.min(0.14, unionVerseCov * 0.20);
        score += Math.min(0.08, clauseCov * 0.11);
        score += Math.min(0.10, (bestOrdered / Math.max(5, slice.stems.length)) * 0.16);
        if (chapterBoosted) score += 0.18;
        else if (bookBoosted) score += 0.13;
        else if (contextBoosted) score += 0.12;
        score += slice.recency * 0.02;

        score = Math.min(bestRun >= 7 ? 0.93 : 0.90, Math.round(score * 1000) / 1000);

        if (score > bestSliceScore) {
          bestSliceScore = score;
          const isBlended = matchedUnion.length > bestSingleDistMatched;
          if (bestRun >= 6 && bestRunInSelected) {
            bestKind = 'quote';
            bestLabel = 'Exact quote';
          } else if (bestRun >= 5 && !bestRunInSelected) {
            bestKind = 'cross-version';
            bestLabel = 'Cross-version';
          } else if (isBlended) {
            bestKind = 'cross-version';
            bestLabel = 'Mixed versions';
          } else {
            bestKind = 'paraphrase';
            bestLabel = chapterBoosted || bookBoosted ? 'Book + paraphrase' : 'Paraphrase';
          }
          bestSnippet = cleanSnippet(slice.raw);
        }
      }

      const minScore = completeRefs.length > 0 ? 0.72 : 0.45;
      if (bestSliceScore >= minScore) {
        upsert({
          selection: {
            kind: 'scripture',
            versionId,
            book: sample.book,
            chapter: sample.chapter,
            verse: sample.verse,
            ...(sample.endVerse != null ? { endVerse: sample.endVerse } : {}),
          },
          kind: bestKind,
          label: bestLabel,
          score: bestSliceScore,
          matchedSnippet: bestSnippet,
        });
      }
    }
  }

  // Emit explicit chapter fallbacks ("Project Psalm 91 on the screen") unless a specific verse
  // inside that exact chapter already matched lexically.
  for (const ch of chapterFallbacks) {
    const hasSpecificVerseInChapter = [...scored.values()].some(
      s => s.selection.book === ch.book && s.selection.chapter === ch.chapter
    );
    if (!hasSpecificVerseInChapter) {
      upsert({
        selection: { kind: 'scripture', versionId, book: ch.book, chapter: ch.chapter, verse: 1 },
        kind: 'reference',
        label: 'Chapter',
        score: 0.94,
        matchedSnippet: cleanSnippet(trimmed),
      });
    }
  }

  return [...scored.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
