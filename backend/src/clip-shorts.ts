import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { authoringRequest, type CloudAuthoring } from '../../shared/authoring-cloud.js';
import { textAIKey } from './authoring-assist.js';
import { internetFetch } from './internet-fetch.js';
import type { ClipShortCandidate, ClipShortRange, ClipShortsAnalysis, ClipTranscript, ClipTranscriptWord } from '../../shared/clips.js';

export interface TranscriptSentence { index: number; text: string; startMs: number; endMs: number; firstWord: number; lastWord: number }
const SENTENCE_END = /[.!?…]["')\]]*$/;
const PAUSE_MS = 900, MAX_SENTENCE_WORDS = 40, PAD_MS = 150;

/** Sentences from punctuation, long pauses, or a word limit. */
export function transcriptSentences(words: readonly ClipTranscriptWord[]): TranscriptSentence[] {
  const sentences: TranscriptSentence[] = [];
  let first = 0;
  for (let index = 0; index < words.length; index++) {
    const word = words[index]!, next = words[index + 1];
    const end = !next || SENTENCE_END.test(word.text) || next.startMs - word.endMs > PAUSE_MS || index - first + 1 >= MAX_SENTENCE_WORDS;
    if (!end) continue;
    const slice = words.slice(first, index + 1);
    sentences.push({ index: sentences.length, text: slice.map(value => value.text).join(' '), startMs: slice[0]!.startMs, endMs: slice.at(-1)!.endMs, firstWord: first, lastWord: index });
    first = index + 1;
  }
  return sentences;
}

const LIMITS = { moment: [15_000, 75_000], cut: [30_000, 90_000], summary: [10_000, 90_000] } as const;
const rawCandidate = z.object({
  kind: z.enum(['moment', 'summary', 'cut']), title: z.string(), hook: z.string(), caption: z.string(),
  hashtags: z.array(z.string()), score: z.number(), reason: z.string(),
  ranges: z.array(z.object({ start: z.number().int(), end: z.number().int() })).min(1).max(8),
});
export type RawShortCandidate = z.infer<typeof rawCandidate>;
const clean = (value: string, max: number) => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const hashtag = (value: string) => { const word = value.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, ''); return word ? `#${word.slice(0, 40)}` : ''; };
const overlap = (a: ClipShortRange, b: ClipShortRange) => Math.max(0, Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs));
const total = (ranges: readonly ClipShortRange[]) => ranges.reduce((sum, range) => sum + range.endMs - range.startMs, 0);

/**
 * Turns sentence-index ranges into validated source-time ranges. A single
 * passage is re-labelled to the kind its length fits; anything that fits no
 * kind is dropped, never stretched or invented.
 */
export function buildCandidates(raw: readonly RawShortCandidate[], sentences: readonly TranscriptSentence[], words: readonly ClipTranscriptWord[], durationMs: number): ClipShortCandidate[] {
  const results: ClipShortCandidate[] = [];
  for (const value of raw) {
    const parsed = rawCandidate.safeParse(value);
    if (!parsed.success) continue;
    const candidate = parsed.data;
    let ranges = candidate.ranges
      .filter(range => range.start >= 0 && range.end >= range.start && range.end < sentences.length)
      .map(range => ({ startMs: Math.max(0, sentences[range.start]!.startMs - PAD_MS), endMs: Math.min(durationMs, sentences[range.end]!.endMs + PAD_MS), first: range.start, last: range.end }))
      .sort((a, b) => a.startMs - b.startMs);
    // Merge touching or overlapping passages.
    const merged: typeof ranges = [];
    for (const range of ranges) {
      const last = merged.at(-1);
      if (last && range.startMs <= last.endMs + 400) { last.endMs = Math.max(last.endMs, range.endMs); last.last = Math.max(last.last, range.last); }
      else merged.push({ ...range });
    }
    ranges = merged.filter(range => range.endMs - range.startMs >= 2500);
    if (!ranges.length) continue;
    let kind = candidate.kind;
    if (ranges.length === 1) {
      const length = total(ranges);
      if (kind === 'summary' || (kind === 'moment' && length > LIMITS.moment[1]) || (kind === 'cut' && length < LIMITS.cut[0])) kind = length <= LIMITS.moment[1] ? 'moment' : 'cut';
      if (length < LIMITS[kind][0] || length > LIMITS[kind][1]) continue;
    } else {
      kind = 'summary';
      while (ranges.length > 5 || total(ranges) > LIMITS.summary[1]) ranges = ranges.slice(0, -1);
      if (ranges.length < 2 || total(ranges) < LIMITS.summary[0]) continue;
    }
    const excerpt = clean(ranges.map(range => words.slice(sentences[range.first]!.firstWord, sentences[range.last]!.lastWord + 1).map(word => word.text).join(' ')).join(' … '), 280);
    const title = clean(candidate.title, 80) || clean(excerpt.split(' ').slice(0, 6).join(' '), 80);
    results.push({
      id: `short_${randomUUID()}`, kind, title, hook: clean(candidate.hook, 100) || title, caption: clean(candidate.caption, 300),
      hashtags: [...new Set(candidate.hashtags.map(hashtag).filter(Boolean))].slice(0, 5),
      score: Math.round(Math.min(100, Math.max(1, Number.isFinite(candidate.score) ? candidate.score : 50))), reason: clean(candidate.reason, 300),
      ranges: ranges.map(range => ({ startMs: Math.round(range.startMs), endMs: Math.round(range.endMs) })), excerpt, durationMs: Math.round(total(ranges)),
    });
  }
  // Strongest first; drop a clip that mostly repeats a stronger one.
  results.sort((a, b) => b.score - a.score);
  const kept: ClipShortCandidate[] = [];
  for (const candidate of results) {
    const duplicate = kept.some(other => {
      const shared = candidate.ranges.reduce((sum, range) => sum + other.ranges.reduce((inner, value) => inner + overlap(range, value), 0), 0);
      return shared > .5 * Math.min(candidate.durationMs, other.durationMs) && (candidate.kind === other.kind || candidate.kind !== 'summary' && other.kind !== 'summary');
    });
    if (!duplicate) kept.push(candidate);
  }
  return kept.slice(0, 12);
}

const CUES: [RegExp, number, string][] = [
  [/\b(?:god|lord|jesus|christ|holy spirit|father)\b/gi, 1.2, '#jesus'],
  [/\b(?:faith|believe|trust)\b/gi, 1.4, '#faith'],
  [/\b(?:grace|mercy|forgive(?:n|ness)?)\b/gi, 1.4, '#grace'],
  [/\b(?:love|loved|loves)\b/gi, 1.1, '#love'],
  [/\b(?:hope|purpose|destiny|future|promise)\b/gi, 1.2, '#hope'],
  [/\b(?:pray|prayer|praying)\b/gi, 1.1, '#prayer'],
  [/\b(?:i tell you|listen|hear me|today|right now|never|always|remember)\b/gi, 1, ''],
  [/\b(?:the (?:bible|word|scripture) says|it is written)\b/gi, 1.6, '#bible'],
];
const SCRIPTURE = /\b(?:[1-3]\s?)?[A-Z][a-z]+\s\d{1,3}:\d{1,3}\b/g;
const OFF_TOPIC = /\b(?:offering|tithe|announcement|parking|welcome (?:to|everyone)|good morning|please be seated|turn to your neighbou?r)\b/i;

export function scoreSentence(sentence: TranscriptSentence) {
  const text = sentence.text, words = text.split(/\s+/).filter(Boolean), seconds = Math.max(.5, (sentence.endMs - sentence.startMs) / 1000);
  let score = 0;
  const tags = new Set<string>();
  for (const [pattern, weight, tag] of CUES) { const count = text.match(pattern)?.length ?? 0; if (count) { score += Math.min(3, count) * weight; if (tag) tags.add(tag); } }
  const references = text.match(SCRIPTURE)?.length ?? 0;
  if (references) { score += 2 * references; tags.add('#bible'); }
  if (/\?$/.test(text)) score += .8;
  if (/!$/.test(text)) score += .8;
  const counts = new Map<string, number>();
  for (const word of words) { const key = word.toLowerCase().replace(/[^\p{L}]/gu, ''); if (key.length > 3) counts.set(key, (counts.get(key) ?? 0) + 1); }
  score += Math.min(2, [...counts.values()].filter(count => count > 1).length * .5);
  // Sung worship is slow and repetitive; preaching runs at about 2–3 words a second.
  const rate = words.length / seconds;
  if (rate < 1.4) score *= .35;
  if (OFF_TOPIC.test(text)) score *= .2;
  if (words.length < 4) score *= .5;
  return { score, tags };
}

/** Offline analysis: dense emphasis windows for moments and cuts, plus one summary across the message. */
export function quickShorts(transcript: Pick<ClipTranscript, 'words' | 'durationMs'>): ClipShortCandidate[] {
  const sentences = transcriptSentences(transcript.words);
  if (sentences.length < 3) return [];
  const scored = sentences.map(sentence => ({ sentence, ...scoreSentence(sentence) }));
  const raw: RawShortCandidate[] = [];
  const windows = (minimum: number, maximum: number) => {
    const found: { start: number; end: number; value: number }[] = [];
    for (let start = 0; start < sentences.length; start++) {
      let end = start, value = 0;
      while (end < sentences.length && sentences[end]!.endMs - sentences[start]!.startMs <= maximum) {
        value += scored[end]!.score;
        const length = sentences[end]!.endMs - sentences[start]!.startMs;
        if (length >= minimum) found.push({ start, end, value: value / Math.sqrt(length / 1000) });
        end++;
      }
    }
    return found.sort((a, b) => b.value - a.value);
  };
  const pick = (found: ReturnType<typeof windows>, count: number, kind: RawShortCandidate['kind']) => {
    const used: [number, number][] = [];
    for (const window of found) {
      if (raw.filter(value => value.kind === kind).length >= count) break;
      if (used.some(([a, b]) => window.start <= b && window.end >= a)) continue;
      used.push([window.start, window.end]);
      const best = scored.slice(window.start, window.end + 1).reduce((a, b) => b.score > a.score ? b : a);
      const tags = new Set(['#sermon', '#church']);
      scored.slice(window.start, window.end + 1).forEach(value => value.tags.forEach(tag => tags.add(tag)));
      const lead = best.sentence.text.split(/\s+/);
      raw.push({
        kind, title: lead.slice(0, 6).join(' ').replace(/[,.;:!?]+$/, ''), hook: lead.slice(0, 10).join(' ').replace(/[,;:]+$/, ''),
        caption: clean(best.sentence.text, 200), hashtags: [...tags].slice(0, 5), score: Math.min(95, Math.round(40 + window.value * 6)),
        reason: kind === 'cut' ? 'A sustained passage with strong teaching cues.' : 'A dense, emphatic passage that stands on its own.',
        ranges: [{ start: window.start, end: window.end }],
      });
    }
  };
  pick(windows(20_000, 60_000), 5, 'moment');
  pick(windows(40_000, 80_000), 3, 'cut');
  // Summary: the strongest sentence from each part of the message, with a little context.
  const parts = 4, ranges: { start: number; end: number }[] = [];
  for (let part = 0; part < parts; part++) {
    const from = Math.floor(sentences.length * part / parts), to = Math.floor(sentences.length * (part + 1) / parts);
    const slice = scored.slice(from, to); if (!slice.length) continue;
    const best = slice.reduce((a, b) => b.score > a.score ? b : a), index = best.sentence.index;
    let start = index, end = index;
    while (sentences[end]!.endMs - sentences[start]!.startMs < 8000 && end + 1 < to) end++;
    if (best.score > 0) ranges.push({ start, end });
  }
  if (ranges.length >= 2) raw.push({ kind: 'summary', title: 'The message in one minute', hook: 'The message in one minute', caption: 'Key moments from this message.', hashtags: ['#sermon', '#church', '#faith'], score: 70, reason: 'The strongest point from each part of the message.', ranges });
  return buildCandidates(raw, sentences, transcript.words, transcript.durationMs);
}

const QUICK_NOTICE = 'AI analysis was unavailable, so these suggestions come from quick offline scoring. Review each one before publishing.';
const sentenceInput = (sentences: readonly TranscriptSentence[]) => sentences.map(sentence => ({ i: sentence.index, t: sentence.text.slice(0, 800), s: Math.round(sentence.startMs / 100) / 10 }));

export interface ShortsAI { remote?: CloudAuthoring; assertAI?: () => void; key?: () => Promise<string>; fetch?: typeof fetch; model?: string }
async function readBounded(response: Response) {
  const reader = response.body?.getReader(); if (!reader) throw new Error('empty');
  let size = 0; const chunks: Uint8Array[] = [];
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > 1_000_000) throw new Error('large'); chunks.push(value); } }
  catch (error) { await reader.cancel().catch(() => {}); throw error; }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
/** AI analysis by the station key, else the managed service; returns null when neither is available. */
export async function aiShorts(transcript: ClipTranscript, focus: string, ai: ShortsAI, signal?: AbortSignal): Promise<{ candidates: ClipShortCandidate[]; model: string } | null> {
  const sentences = transcriptSentences(transcript.words);
  if (sentences.length < 3) return null;
  try { ai.assertAI?.(); } catch { return null; }
  const input = { sentences: sentenceInput(sentences), focus: focus.slice(0, 200), durationSeconds: Math.max(1, Math.round(transcript.durationMs / 1000)) };
  const request = authoringRequest('shorts', input);
  const key = await (ai.key ?? textAIKey)();
  let content: unknown, model = String(request.model);
  if (key) {
    model = ai.model ?? process.env.LUMEN_SHORTS_MODEL ?? process.env.LUMEN_TEXT_MODEL ?? model;
    const response = await (ai.fetch ?? internetFetch)('https://api.openai.com/v1/chat/completions', {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(120_000), ...(signal ? [signal] : [])]),
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...request, model }),
    });
    if (!response.ok) { await response.body?.cancel(); throw new Error(`AI service ${response.status}`); }
    const result = await readBounded(response), choice = result.choices?.[0];
    if (choice?.finish_reason !== 'stop' || choice.message?.refusal) throw new Error('incomplete');
    content = JSON.parse(choice.message.content);
  } else if (ai.remote) {
    const result = await ai.remote('shorts', input, signal);
    content = result.result; model = result.model;
  } else return null;
  const raw = (content as { candidates?: unknown })?.candidates;
  if (!Array.isArray(raw)) throw new Error('invalid');
  return { candidates: buildCandidates(raw as RawShortCandidate[], sentences, transcript.words, transcript.durationMs), model };
}

const MAX_SHORTS = 40;
/** Share of the shorter suggestion that the two cover in common. */
function sharedShare(a: ClipShortCandidate, b: ClipShortCandidate) {
  let shared = 0;
  for (const x of a.ranges) for (const y of b.ranges) shared += overlap(x, y);
  return shared / Math.max(1, Math.min(total(a.ranges), total(b.ranges)));
}
/** Earlier suggestions stay, in order; new ones follow unless they mostly repeat one already found. */
export function mergeShorts(previous: ClipShortsAnalysis, next: ClipShortsAnalysis): ClipShortsAnalysis {
  const added = next.candidates.filter(candidate => previous.candidates.every(old => sharedShare(candidate, old) < .5));
  const ai = previous.method === 'ai' ? previous : next.method === 'ai' ? next : null;
  return {
    recordingId: previous.recordingId, createdAt: next.createdAt, method: ai ? 'ai' : 'quick',
    ...(ai?.model ? { model: ai.model } : {}), ...(!ai && (next.notice ?? previous.notice) ? { notice: next.notice ?? previous.notice } : {}),
    candidates: [...previous.candidates, ...added].slice(0, MAX_SHORTS),
  };
}

/** AI first; the offline analyzer whenever AI is unavailable, fails, or finds nothing usable. */
export async function analyzeShorts(transcript: ClipTranscript, focus: string, ai: ShortsAI, signal?: AbortSignal): Promise<ClipShortsAnalysis> {
  const base = { recordingId: transcript.recordingId, createdAt: new Date().toISOString() };
  try {
    const result = await aiShorts(transcript, focus, ai, signal);
    if (result?.candidates.length) return { ...base, method: 'ai', model: result.model, candidates: result.candidates };
  } catch (error) {
    if (signal?.aborted) throw error;
    console.warn('[clips] AI shorts analysis unavailable:', (error as Error).message);
  }
  return { ...base, method: 'quick', notice: QUICK_NOTICE, candidates: quickShorts(transcript) };
}
