import type Database from 'better-sqlite3';
import type { ScriptureSelection } from '../../shared/worship.js';
import { matchCrossEditionQuote } from './scripture-cross-edition.js';
import { matchScripturePassage } from './scripture-passage-retrieval.js';
import { matchScriptureClause } from './scripture-clause-match.js';
import { matchScriptureEvent } from './scripture-event-retrieval.js';
import { QUOTE_CONNECTORS as CONNECTORS, QUOTE_NEGATIONS as NEGATIONS, meaningfulQuoteWords as meaningful } from './scripture-quote-evidence.js';

export interface ScriptureQuoteMatch {
  selection: ScriptureSelection | null;
  /** Strength of the library-text match, not speech-recognition confidence. */
  score: number;
  eligible: boolean;
  ambiguous?: boolean;
  /** A shared quotation prefix may be resolved by broader review evidence. */
  reviewEvidence?: 'shared-prefix' | 'unordered-overlap';
  reason: string;
}

interface Row { id: number; versionId: string; book: number; chapter: number; verse: number; endVerse?: number | null; text: string }
interface Run { length: number; heard: number; verse: number }
interface Alignment { matches: number; meaningful: number; edits: number; negationMismatch: boolean; start: number; end: number }
interface Candidate { row: Row; tokens: string[]; run: Run; alignment: Alignment; score: number }

const MAX_HEARD_WORDS = 96;
const MAX_VERSE_WORDS = 384;
const CANDIDATE_LIMIT = 128;
const BASE = `FROM verses_fts f JOIN verses v ON v.id=f.rowid WHERE verses_fts MATCH ? AND v.versionId=?`;

function words(text: string, limit: number) {
  // Keep the same apostrophe/punctuation boundaries as FTS; otherwise global
  // ambiguity probes could miss duplicate verses containing contractions.
  return (text.slice(0, 12000).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, limit);
}
function negative(tokens: string[], index: number) { return NEGATIONS.has(tokens[index]) || (tokens[index] === 'can' && tokens[index + 1] === 't'); }
function phrase(tokens: string[]) { return `"${tokens.join(' ')}"`; }
function phrases(tokens: string[], length: number, minimumMeaningful = 1) {
  const result = new Set<string>();
  for (let i = 0; i + length <= tokens.length; i++) {
    const part = tokens.slice(i, i + length);
    if (meaningful(part) >= minimumMeaningful) result.add(phrase(part));
  }
  return [...result];
}
function longestRun(heard: string[], verse: string[]): Run {
  let previous = new Uint16Array(verse.length + 1), best: Run = { length: 0, heard: 0, verse: 0 };
  for (let i = 1; i <= heard.length; i++) {
    const current = new Uint16Array(verse.length + 1);
    for (let j = 1; j <= verse.length; j++) if (heard[i - 1] === verse[j - 1]) {
      current[j] = previous[j - 1] + 1;
      if (current[j] > best.length) best = { length: current[j], heard: i - current[j], verse: j - current[j] };
    }
    previous = current;
  }
  return best;
}

/** Local ordered alignment identifies modest ASR differences for review only. */
function align(heard: string[], verse: string[]): Alignment {
  const width = verse.length + 1, scores = new Int16Array((heard.length + 1) * width), path = new Uint8Array(scores.length);
  let best = 0, bestAt = 0;
  for (let i = 1; i <= heard.length; i++) for (let j = 1; j <= verse.length; j++) {
    const at = i * width + j;
    const diagonal = scores[at - width - 1] + (heard[i - 1] === verse[j - 1] ? 3 : -2);
    const remove = scores[at - width] - 2, insert = scores[at - 1] - 2;
    const score = Math.max(0, diagonal, remove, insert);
    scores[at] = score;
    path[at] = !score ? 0 : score === diagonal ? 1 : score === remove ? 2 : 3;
    if (score > best) { best = score; bestAt = at; }
  }
  let i = Math.floor(bestAt / width), j = bestAt % width, matches = 0, edits = 0, negationMismatch = false;
  const end = i, content: string[] = [];
  while (i && j && path[i * width + j]) {
    const direction = path[i * width + j];
    if (direction === 1) {
      if (heard[i - 1] === verse[j - 1]) { matches++; content.push(heard[i - 1]); }
      else { edits++; negationMismatch ||= negative(heard, i - 1) || negative(verse, j - 1); }
      i--; j--;
    } else if (direction === 2) { edits++; negationMismatch ||= negative(heard, i - 1); i--; }
    else { edits++; negationMismatch ||= negative(verse, j - 1); j--; }
  }
  // A negative word right at an aligned quote boundary is significant too.
  // Do not turn "...shall preserve thy soul — not" into an exact quotation.
  const outside = [i - 1, end].filter(index => index >= 0 && negative(heard,index)).map(index => heard[index]);
  const verseOutside = [j - 1, bestAt % width].filter(index => index >= 0 && negative(verse,index)).map(index => verse[index]);
  if (outside.some(word => !verseOutside.includes(word))) negationMismatch = true;
  return { matches, meaningful: meaningful(content), edits, negationMismatch, start: i, end };
}

/**
 * Local alignment can correctly stop at the last unchanged word while hiding a
 * substituted last word ("...only begotten daughter"). Inspect the adjacent
 * continuation separately: a short changed ending, or a correlated continuation
 * which drops/adds a negative word, is not a clean exact quotation. Longer
 * unrelated sermon filler and ordinary interjections are not verse edits.
 */
function boundaryDifference(text: string, heard: string[], verse: string[], run: Run): 'negative' | 'wording' | null {
  const source = text.toLowerCase(), spans = [...source.matchAll(/[\p{L}\p{N}]+/gu)];
  const separated = (left: number, right: number, introduction = false) => {
    if (left < 0 || right >= spans.length) return false;
    const punctuation = source.slice(spans[left].index! + spans[left][0].length, spans[right].index!);
    return /[.!?]/.test(punctuation) || introduction && /[:;]/.test(punctuation);
  };
  const end = run.heard + run.length;
  let clauseEnd = heard.length;
  for (let index = end; index + 1 < heard.length; index++) if (separated(index, index + 1)) { clauseEnd = index + 1; break; }
  const sides = [
    { spoken: heard.slice(end), clause: heard.slice(end, clauseEnd), expected: verse.slice(run.verse + run.length), separateSentence: separated(end - 1, end), prefix: false },
    { spoken: heard.slice(0, run.heard).reverse(), clause: heard.slice(0, run.heard).reverse(), expected: verse.slice(0, run.verse).reverse(), separateSentence: separated(run.heard - 1, run.heard, true), prefix: true },
  ];
  for (const { spoken, clause, expected, separateSentence, prefix } of sides) {
    if (!spoken.length || !expected.length || spoken[0] === expected[0]) continue;
    const continuation = align(spoken.slice(0, 12), expected.slice(0, 16));
    if (continuation.matches >= 2 && continuation.negationMismatch) return 'negative';
    // A long unchanged tail does not verify a rewritten negative proposition
    // before it. Keep this local to the same sentence and to negative wording
    // on both sides; unrelated introductory commentary is not a contradiction.
    if (prefix && !separateSentence && meaningful(spoken.slice(0, 12)) >= 2
      && spoken.slice(0, 12).some(word => NEGATIONS.has(word))
      && expected.slice(0, 16).some(word => NEGATIONS.has(word))) return 'negative';
    // Short words immediately replacing a verse ending/start are review-only.
    // Do not mistake a one-word worship interjection for a substituted noun.
    const interjection = clause.length === 1 && ['amen','hallelujah','church','family','friends','beloved'].includes(clause[0]);
    // Sentence-delimited commentary is outside the quotation, not a substituted
    // verse word. Correlated negative continuation above still needs review,
    // even if ASR inserted punctuation before it.
    // Count only the continuation in this sentence. Later narration must not
    // turn a short changed ending into apparent unrelated sermon filler.
    if (clause.length <= 3 && !interjection && !separateSentence && meaningful(clause) > 0) return 'wording';
  }
  return null;
}

const empty = (reason: string): ScriptureQuoteMatch => ({ selection: null, score: 0, eligible: false, reason });

/**
 * Listening-only lookup. Every candidate and every ambiguity check starts with
 * the installed edition's FTS index. No corpus scan, fuzzy publication, model,
 * manual-search behaviour, output mutation or cross-edition substitution.
 */
function matchOrderedQuote(db: Database.Database, versionId: string, text: string): ScriptureQuoteMatch {
  const heard = words(text, MAX_HEARD_WORDS + 1);
  // Bounds must not hide a contradictory ending and accidentally authorise a
  // truncated prefix. Ordinary five-second listening windows are much shorter.
  if (heard.length > MAX_HEARD_WORDS || text.length > 12000) return empty('Too much speech in one window to identify a quotation safely; waiting for a clearer phrase.');
  if (heard.length < 4 || meaningful(heard) < 2) return empty('Quotation is too short or common to identify a verse reliably.');
  const rows = new Map<number, Row>();
  const select = db.prepare(`SELECT v.id,v.versionId,v.book,v.chapter,v.verse,v.endVerse,v.text ${BASE} ORDER BY rank,v.id LIMIT ${CANDIDATE_LIMIT}`);
  const retrieve = (expressions: string[]) => {
    if (!expressions.length) return;
    for (const row of select.all(expressions.join(' OR '), versionId) as Row[]) rows.set(row.id, row);
  };
  // Every eight-word run with three distinct content words contains a four-word
  // run with two. If the shorter query is exhaustive, another long-run query
  // cannot add a row. At the cap, keep the independent long-run query so common
  // short hits cannot bury a distinctive quotation. All terms remain quoted.
  retrieve(phrases(heard, 4, 2));
  if(rows.size>=CANDIDATE_LIMIT)retrieve(phrases(heard, 8, 3));
  if (!rows.size) retrieve(phrases(heard, 3, 1));
  if (!rows.size) {
    const content = [...new Set(heard.filter(word => word.length > 1 && !CONNECTORS.has(word)))].slice(0, 24);
    // Two ordered neighbours need not survive ASR intact. Exact content pairs
    // may retrieve a suggestion, but this route can never make it eligible.
    retrieve(content.slice(0, -1).map((word, index) => `(${phrase([word])} AND ${phrase([content[index + 1]])})`));
  }
  if (!rows.size) return empty('No reliable quoted verse found in the selected version.');
  const candidates: Candidate[] = [...rows.values()].map(row => {
    const tokens = words(row.text, MAX_VERSE_WORDS), run = longestRun(heard, tokens), alignment = align(heard, tokens);
    // Ranking is lexical evidence, not probability. Exact contiguous evidence
    // dominates an unrelated verse with many scattered connector words.
    const score = Math.min(.99, run.length / 24 + alignment.matches / Math.max(heard.length, tokens.length) * .25 + Math.min(alignment.meaningful, 8) * .025);
    return { row, tokens, run, alignment, score };
  }).filter(candidate => candidate.alignment.matches >= 4 && candidate.alignment.meaningful >= 2 && candidate.alignment.matches / (candidate.alignment.matches + candidate.alignment.edits) >= .65)
    .sort((a, b) => b.run.length - a.run.length || b.score - a.score || a.row.id - b.row.id);
  const best = candidates[0];
  if (!best) return empty('Only weak quotation matches were found; waiting for clearer speech.');
  const selection: ScriptureSelection = { kind: 'scripture', versionId, book: best.row.book, chapter: best.row.chapter, verse: best.row.verse, ...(best.row.endVerse != null ? { endVerse: best.row.endVerse } : {}) };
  const result: ScriptureQuoteMatch = { selection, score: Math.round(best.score * 100) / 100, eligible: false, reason: '' };
  const quote = heard.slice(best.run.heard, best.run.heard + best.run.length);
  // A short shared fragment is not a useful suggestion even in review mode.
  // Probe the complete edition, not just the ranked candidate window.
  if (best.run.length < 8 || meaningful(quote) < 3) {
    const broaderEvidence=best.alignment.meaningful>=3&&best.alignment.matches>=9&&(!candidates[1]||best.score>candidates[1].score*1.15);
    if (!broaderEvidence&&(best.run.length < 5 || meaningful(quote) < 2) || best.alignment.matches / heard.length < .5)
      return empty('Waiting for a longer, distinctive quotation.');
    const rival=db.prepare(`SELECT 1 ${BASE} AND v.id<>? LIMIT 1`).get(phrase(quote),versionId,best.row.id);
    if(rival&&!broaderEvidence)return empty('This short phrase occurs in multiple passages. Listening for more words.');
  }
  const boundary = boundaryDifference(text, heard, best.tokens, best.run);
  if (best.alignment.negationMismatch || boundary === 'negative') {
    result.reason = 'Possible quoted verse, but negative wording differs. Review before sending live.';
    return result;
  }
  if (best.run.length < 8 || meaningful(quote) < 3) {
    // A common fragment inside a longer prayer or instruction is not evidence
    // that the whole utterance quotes this verse. Short suggestions need broad
    // support from the heard words; strong long quotations may retain filler.
    if(best.alignment.matches / heard.length < .5)
      return empty('Only a small part of the speech matches this verse. Waiting for a more distinctive quotation.');
    result.reason = best.alignment.edits ? 'Possible quoted verse with different wording. Prepared for review only.' : 'Quoted phrase is too short or common for automatic publishing. Prepared for review.';
    return result;
  }
  const rival = db.prepare(`SELECT 1 ${BASE} AND v.id<>? LIMIT 1`);
  const other = (expressions: string[]) => expressions.length && !!rival.get(expressions.join(' OR '), versionId, best.row.id);
  // These independent indexed probes are deliberately NOT restricted to the
  // truncated ranked candidates. A duplicate/common phrase at row 30,000 still
  // prevents publication, as does a rival within a 20% exact-phrase margin.
  const marginLength = Math.max(6, Math.ceil(best.run.length * .8));
  if (other(phrases(quote, marginLength, 2))) {
    // A near match still needs operator review, but a unique full phrase can
    // be prepared promptly once a distinguishing word arrives.
    // Approximate wording cannot distinguish near-identical references using
    // only its unchanged prefix. Keep the same ambiguity guard for review
    // candidates, rather than suggesting whichever common phrase ranked first.
    result.ambiguous=!!rival.get(phrase(quote),versionId,best.row.id)||boundary==='wording'||!!best.alignment.edits;
    result.reviewEvidence = 'shared-prefix';
    result.reason = 'Quoted wording is shared by multiple verses in this version. Choose the intended passage.';
    return result;
  }
  // If the ordered alignment extends the exact run with changed wording, it is
  // an approximate quote, not a licence to publish its unchanged prefix.
  if (boundary === 'wording' || best.alignment.edits && best.alignment.matches > best.run.length) {
    result.reason = 'Possible quoted verse with different wording. Prepared for review only.';
    return result;
  }
  // An unchanged prefix ending at "has not" cannot certify the changed verb
  // that follows it. The negative proposition has not actually been matched.
  if(NEGATIONS.has(quote.at(-1)??'')&&best.run.verse+best.run.length<best.tokens.length){
    result.reason='Possible quotation, but the negative statement is incomplete. Review the passage before sending live.';
    return result;
  }
  // Multiple independent long quotations in one window are not an instruction
  // to choose whichever ranked first. Search their complete indexed hit set.
  const independent = phrases(heard.slice(0, best.run.heard), 8, 3).concat(phrases(heard.slice(best.run.heard + best.run.length), 8, 3));
  if (other(independent)) {
    result.ambiguous=true;
    result.reason = 'More than one quoted verse was heard. Choose the intended passage.';
    return result;
  }
  result.eligible = true;
  result.score = Math.max(.9, result.score);
  result.reason = 'Distinctive exact quotation matched one verse in the selected version.';
  return result;
}

// Sermon paraphrases often change word order and lose all long exact runs.
// This secondary retriever uses shared content words only to prepare a review
// candidate. It is deliberately separate from the exact-quotation publisher:
// lexical overlap is neither semantic equivalence nor recognition confidence.
const PARAPHRASE_FILLER = new Set(['god','lord','jesus','christ','said','says','say','church','today','now','amen','hallelujah','let','listen','look','well',
  // Generic time/degree adverbs cannot supply the fourth identifying content
  // word for an otherwise common devotional phrase.
  'always','again','still','just','also','even','only',
]);
function contentWords(tokens:string[]) { return [...new Set(tokens.filter(word=>word.length>2&&!CONNECTORS.has(word)&&!NEGATIONS.has(word)&&!/^\d+$/.test(word)))]; }
function matchParaphraseWords(db:Database.Database,versionId:string,heard:string[]):ScriptureQuoteMatch|null {
  const content=contentWords(heard).filter(word=>!PARAPHRASE_FILLER.has(word)).slice(0,24);
  if(content.length<4)return null;
  const rows=db.prepare(`SELECT v.id,v.versionId,v.book,v.chapter,v.verse,v.endVerse,v.text ${BASE} ORDER BY rank,v.id LIMIT ${CANDIDATE_LIMIT}`).all(content.map(word=>phrase([word])).join(' OR '),versionId) as Row[];
  const candidates=rows.map(row=>{
    const tokens=contentWords(words(row.text,MAX_VERSE_WORDS)).filter(word=>!PARAPHRASE_FILLER.has(word));
    const common=content.filter(word=>tokens.includes(word)).length;
    const coverage=common/content.length,verseCoverage=common/Math.max(1,tokens.length);
    // Both sides must contribute evidence. Four words buried in a long,
    // unrelated verse or a long sermon paragraph are not a useful suggestion.
    return {row,common,coverage,verseCoverage,score:2*coverage*verseCoverage/Math.max(.001,coverage+verseCoverage)};
  }).filter(candidate=>candidate.common>=4&&candidate.coverage>=.5&&candidate.verseCoverage>=.35)
    .sort((a,b)=>b.score-a.score||b.common-a.common||a.row.id-b.row.id);
  const best=candidates[0];if(!best)return null;
  const rival=candidates[1],ambiguous=rival&&rival.score>=best.score*.9;
  return {
    selection:{kind:'scripture',versionId,book:best.row.book,chapter:best.row.chapter,verse:best.row.verse,...(best.row.endVerse!=null?{endVerse:best.row.endVerse}:{})},
    score:Math.round(Math.min(.85,best.score)*100)/100,
    eligible:false,ambiguous:!!ambiguous,reviewEvidence:'unordered-overlap',
    reason:ambiguous?'Similar wording appears in multiple passages. Review this suggestion and choose the intended verse.':'Possible paraphrase from shared distinctive words. Check the meaning and wording before sending live.',
  };
}

// A conservative English inflection key for retrieval only. This must never
// change the words examined by the exact-quotation publication checks above.
function inflection(word:string) {
  let root=word;
  if(root.length>5&&/(?:eth|est)$/.test(root))root=root.slice(0,-3);
  else if(root.length>5&&/ies$/.test(root))root=root.slice(0,-3)+'y';
  else if(root.length>5&&/ing$/.test(root))root=root.slice(0,-3).replace(/([^s])\1$/,'$1');
  else if(root.length>4&&/ed$/.test(root))root=root.slice(0,-2).replace(/([^s])\1$/,'$1');
  else if(root.length>4&&/s$/.test(root)&&!/(?:ss|ous|is|us)$/.test(root))root=root.slice(0,-1);
  if(root.length>=4&&root.endsWith('e'))root=root.slice(0,-1);
  return root.length>=3?root:word;
}
const QUOTATION_FILLER=new Set(['god','lord','jesus','christ','church','today','now','amen','hallelujah','listen','look']);
function quotationRoots(tokens:string[]) {
  return [...new Set(contentWords(tokens).filter(word=>!QUOTATION_FILLER.has(word)).map(inflection))];
}

/** Short distinctive quotations can lose their exact runs to pronouns or
 * archaic verbs (crown/crownest). Require EVERY content root, meaningful verse
 * coverage and a unique result before preparing them. No automatic publishing,
 * semantic claim, synonym dictionary or sermon-specific verse mapping. */
function matchInflectedWords(db:Database.Database,versionId:string,heard:string[]):ScriptureQuoteMatch|null {
  const language=(db.prepare('SELECT language FROM bible_versions WHERE id=?').get(versionId) as {language:string}|undefined)?.language;
  if(!/^en(?:[-_]|$)/i.test(language??''))return null;
  const roots=quotationRoots(heard);
  if(roots.length<3||roots.length>16||roots.filter(root=>root.length>=4).length<2)return null;
  const rows=db.prepare(`SELECT v.id,v.versionId,v.book,v.chapter,v.verse,v.endVerse,v.text ${BASE} ORDER BY rank,v.id LIMIT ${CANDIDATE_LIMIT+1}`)
    .all(roots.map(root=>`${phrase([root])}*`).join(' AND '),versionId) as Row[];
  const candidates=rows.map(row=>{
    const verseRoots=quotationRoots(words(row.text,MAX_VERSE_WORDS));
    return {row,coverage:roots.length/Math.max(1,verseRoots.length),all:roots.every(root=>verseRoots.includes(root))};
  }).filter(candidate=>candidate.all&&candidate.coverage>=.35)
    .sort((a,b)=>b.coverage-a.coverage||a.row.id-b.row.id);
  const best=candidates[0];if(!best)return null;
  const ambiguous=rows.length>CANDIDATE_LIMIT||!!candidates[1];
  return {
    selection:{kind:'scripture',versionId,book:best.row.book,chapter:best.row.chapter,verse:best.row.verse,...(best.row.endVerse!=null?{endVerse:best.row.endVerse}:{})},
    score:Math.round(Math.min(.85,best.coverage)*100)/100,eligible:false,ambiguous,
    reason:ambiguous?'Similar wording appears in multiple passages. Review this suggestion and choose the intended verse.':'Possible quotation with changed pronouns or word forms. Check the passage before sending live.',
  };
}

/** Edition-local evidence is also used by the bounded cross-edition retriever. */
export function matchScriptureQuoteInEdition(db:Database.Database,versionId:string,text:string):ScriptureQuoteMatch {
  const ordered=matchOrderedQuote(db,versionId,text);
  if(ordered.selection)return ordered;
  const heard=words(text,MAX_HEARD_WORDS+1);
  if(heard.length>MAX_HEARD_WORDS||text.length>12000)return ordered;
  return matchParaphraseWords(db,versionId,heard)??matchInflectedWords(db,versionId,heard)??ordered;
}

/** Surrounding commentary should not hide an otherwise useful short quote.
 * This bounded sentence pass prepares only: separating sentences must never
 * remove a correction/negation and turn it into automatic-publication evidence. */
function matchQuotedSentences(db:Database.Database,versionId:string,text:string):ScriptureQuoteMatch|null {
  if(text.length>12000||words(text,385).length>384)return null;
  const sentences=text.split(/[.!?;]+|\n\s*\n/).map(part=>part.trim()).filter(Boolean);
  if(sentences.length<2||sentences.length>8)return null;
  const candidates:ScriptureQuoteMatch[]=[];
  for(const sentence of sentences){
    const tokens=words(sentence,49);
    if(tokens.length<4||tokens.length>48||meaningful(tokens)<2)continue;
    // Only pay for alignment when an indexed five-word phrase exists. This
    // review pass targets short quotations, not another broad paraphrase scan
    // for each sentence of ordinary preaching.
    const expressions=phrases(tokens,5,2);
    const hasPhrase=expressions.length&&db.prepare(`SELECT 1 ${BASE} LIMIT 1`).get(expressions.join(' OR '),versionId);
    const ordered=hasPhrase?matchOrderedQuote(db,versionId,sentence):empty('No distinctive quotation in this sentence.');
    const candidate=ordered.selection?ordered:matchInflectedWords(db,versionId,tokens);
    if(candidate?.selection)candidates.push(candidate);
  }
  if(!candidates.length)return null;
  const references=new Set(candidates.map(candidate=>JSON.stringify(candidate.selection)));
  const best=candidates.reduce((a,b)=>a.score>=b.score?a:b);
  const ambiguous=references.size>1||candidates.some(candidate=>candidate.ambiguous);
  return {...best,score:Math.min(.85,best.score),eligible:false,ambiguous,
    reason:ambiguous?'Different passages occur within these sentences. Review the intended reference.':'Possible quotation within surrounding speech. Review the passage before sending live.'};
}

export function matchScriptureQuote(db:Database.Database,versionId:string,text:string):ScriptureQuoteMatch {
  const selected=matchScriptureQuoteInEdition(db,versionId,text);
  const match=matchCrossEditionQuote(db,versionId,text,selected,(edition,input)=>matchScriptureQuoteInEdition(db,edition,input));
  if (match.selection) {
    // Common prefixes and unordered word overlap can be reconsidered using
    // broader passage evidence.
    // Independent quotations, changed negatives and other established matches
    // retain their existing selection/publication decisions.
    if ((match.ambiguous && match.reviewEvidence === 'shared-prefix') || match.reviewEvidence === 'unordered-overlap') {
      const passage = matchScripturePassage(db, versionId, text);
      if (passage && !passage.ambiguous && (match.reviewEvidence === 'shared-prefix' || JSON.stringify(passage.selection) !== JSON.stringify(match.selection))) return passage;
    }
    return match;
  }
  if (match.ambiguous) return match;
  return matchQuotedSentences(db,versionId,text) ?? matchScripturePassage(db,versionId,text) ?? matchScriptureClause(db,versionId,text) ?? matchScriptureEvent(db,versionId,text) ?? match;
}
