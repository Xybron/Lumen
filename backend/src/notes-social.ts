import { z } from 'zod';
import { AUTHORING_MODEL, authoringRequest, type CloudAuthoring } from '../../shared/authoring-cloud.js';
import { plainText, referenceList } from '../../shared/social-text.js';
import { SOCIAL_KEYS, SOCIAL_SCRIPTURES } from '../../shared/social.js';
import type { NotesRecap, RecapContent, RecapSection, SocialContent, SocialKey } from '../../shared/recap.js';
import { textAIKey } from './authoring-assist.js';
import { ProductionError } from './production-store.js';
import { internetFetch } from './internet-fetch.js';
import { SCRIPTURE_LINE_MAX, referencesIn, sermonScriptures } from './sermon-scriptures.js';
export { referencesIn } from './sermon-scriptures.js';

// The Social set: a short carousel (cover, key points, This week, Scriptures)
// written from a creative set's recap. AI writes it when the station can; otherwise, or if
// AI fails, a draft is assembled from the recap's own words. Neither path ever
// adds a Bible reference the recap does not contain.
const text = (max: number) => z.string().max(max);
export const SOCIAL_HASHTAG = /^#[\p{L}\p{N}_]{1,60}$/u;
export const SocialContentSchema = z.object({
  title: text(120), hook: text(240),
  keys: z.array(z.object({ statement: text(140), line: text(320), refs: z.array(text(60)).max(4) }).strict()).min(1).max(SOCIAL_KEYS),
  week: z.object({ statement: text(140), actions: z.array(text(90)).min(1).max(3), refs: z.array(text(60)).max(8) }).strict(),
  scriptures: z.object({ title: text(120), refs: z.array(text(SCRIPTURE_LINE_MAX)).max(SOCIAL_SCRIPTURES) }).strict().optional(),
  cta: z.object({ title: text(80), detail: text(120) }).strict(),
  caption: text(1200), hashtags: z.array(z.string().regex(SOCIAL_HASHTAG)).max(8),
  origin: z.enum(['ai', 'draft']), generatedAt: text(40),
}).strict();
// The model's answer before it is fitted to the card limits.
const loose = (max: number) => z.string().max(max);
const SocialAISchema = z.object({
  title: loose(400), hook: loose(800),
  keys: z.array(z.object({ statement: loose(600), line: loose(1200), refs: z.array(loose(120)).max(12) }).strict()).min(1).max(6),
  week: z.object({ statement: loose(600), actions: z.array(loose(400)).min(1).max(10), refs: z.array(loose(120)).max(20) }).strict(),
  caption: loose(4000), hashtags: z.array(loose(120)).max(20),
}).strict();
type SocialDraft = z.infer<typeof SocialAISchema>;
export type SocialCta = SocialContent['cta'];
export const DEFAULT_SOCIAL_CTA: SocialCta = { title: 'Watch the full message', detail: 'Link in bio' };

const words = (value: string) => value.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
const tidyEnd = (value: string) => value.replace(/[\s,;:–—-]+$/u, '');
/** At most `max` characters, cut between words. */
export function clipText(value: string, max: number) {
  const clean = value.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1), space = cut.lastIndexOf(' ');
  return `${tidyEnd(space > max * .5 ? cut.slice(0, space) : cut)}…`;
}
const clipWords = (value: string, max: number) => { const list = words(value); return list.length <= max ? list.join(' ') : `${tidyEnd(list.slice(0, max).join(' '))}…`; };
const firstSentence = (value: string) => { const clean = value.replace(/\s+/g, ' ').trim(); return (/^.+?[.!?](?=\s+[\p{Lu}“"‘'(]|$)/u.exec(clean)?.[0] ?? clean).trim(); };
const statementOf = (value: string) => value.replace(/[.!?]+$/u, '').trim();

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const comparable = (value: string) => value.toLowerCase().replace(/[–—]/g, '-').replace(/\bpsalms\b/g, 'psalm').replace(/\s*([:-])\s*/g, '$1').replace(/\s+/g, ' ').trim();
const recapText = (content: RecapContent) => [content.title, content.mainScripture, ...content.sections.flatMap(section => [section.heading, ...section.paragraphs, ...section.points])].join('\n');
/** Only references the recap itself contains, so a card never cites a verse the sermon did not. */
export function knownReferences(refs: string[], content: RecapContent, limit: number) {
  const haystack = comparable(recapText(content)), seen = new Set<string>();
  return refs.map(ref => plainText(ref)).filter(ref => {
    const key = comparable(ref);
    // Whole references only: Psalm 14 is not Psalm 145, and John 3 is not 1 John 3.
    if (!key || seen.has(key) || !new RegExp(`(?<![\\p{L}\\p{N}]|[123] )${escapeRegExp(key)}(?!\\p{N})`, 'u').test(haystack)) return false;
    seen.add(key); return true;
  }).slice(0, limit);
}

const SMALL_WORD = /^(?:a|an|and|as|at|by|for|from|her|his|in|its|my|of|on|or|our|the|their|to|with|your)$/i;
function emphasize(statement: string) {
  if (statement.includes('*')) return statement;
  const verb = /^(.+?\b(?:is|are|was|were|means|brings|gives|requires|makes)\s+)(.+)$/iu.exec(statement);
  if (verb && words(verb[2]).length <= 4) return `${verb[1]}*${verb[2]}*`;
  const list = words(statement);
  if (list.length < 2) return list.length ? `*${list[0]}*` : '';
  const count = list.length >= 5 && !SMALL_WORD.test(list.at(-2)!) ? 2 : 1;
  return `${list.slice(0, -count).join(' ')} *${list.slice(-count).join(' ')}*`;
}
const sectionText = (section: RecapSection) => [section.heading, ...section.paragraphs, ...section.points].join('\n');
const sentences = (value: string) => value.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=[\p{Lu}“"‘'(])/u).filter(Boolean);
// A recap often reports ("The preacher urged listeners…"). A card speaks to its reader instead.
const REPORTED = /^(?:the (?:preacher|speaker|pastor|minister|bishop|sermon|message|teaching)|he|she|his|her)\b/iu;
// These need the sentence before them, so they cannot stand on a card alone.
const LEANS = /^(?:also|and|but|it|its|so|such|that|these|they|this|those)\b/iu;
function lessonKey(section: RecapSection): SocialKey {
  const point = section.points.find(item => words(item).length <= 10 && !REPORTED.test(item) && !LEANS.test(item));
  const heading = section.heading.replace(/^(?:(?:lesson|key|point|teaching|part)\s*)?\d+\s*[:.)–—-]\s*/iu, '').trim();
  const statement = emphasize(clipWords(statementOf(point ?? heading), 10)), said = [...section.paragraphs, ...section.points.filter(item => item !== point)].flatMap(sentences);
  return { statement, line: clipText(said.find(sentence => !REPORTED.test(sentence)) ?? said[0] ?? '', 320), refs: referencesIn(sectionText(section)).slice(0, 2) };
}
const pointKey = (point: string): SocialKey => ({ statement: emphasize(clipWords(statementOf(firstSentence(point)), 12)), line: '', refs: referencesIn(point).slice(0, 2) });
const pascal = (value: string) => words(plainText(value)).map(word => word.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean).map(word => word[0].toLocaleUpperCase() + word.slice(1)).join('');

const isLesson = (section: RecapSection) => section.kind === 'lesson' && section.points.length + section.paragraphs.length > 0;
const fitKey = (key: SocialKey, content: RecapContent): SocialKey => ({ statement: clipText(key.statement, 140), line: clipText(key.line, 320), refs: knownReferences(key.refs, content, 2) });
const COMMON_WORDS = new Set('about after also because been before being both could does done each even ever every from have into just like made make many more most must only other over same should some such than that their them then there these they this those through under upon very want were what when where which while will with would your yours'.split(' '));
/** The words that say what a text is about. The sermon's own title is in most of them, so it does not count. */
const topicWords = (value: string, title = new Set<string>()) => new Set((plainText(value).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter(word => !COMMON_WORDS.has(word)).map(word => word.slice(0, 6)).filter(word => !title.has(word)));
const likeness = (a: Set<string>, b: Set<string>) => { const size = Math.min(a.size, b.size); return size ? [...a].filter(word => b.has(word)).length / size : 0; };
/** Adds points from the recap until the set has three. Each is a lesson the set does not make yet, so nothing is said twice. */
export function threePoints(keys: SocialKey[], content: RecapContent): SocialKey[] {
  const result = [...keys], title = topicWords(content.title), about = (key: SocialKey) => topicWords(`${key.statement} ${key.line}`, title);
  const lessons = content.sections.filter(isLesson), topics = lessons.map(section => topicWords(sectionText(section), title));
  // The lesson each point came from shares its verse and most of its words. One written in
  // other words is taken for the lesson after the last, because points follow the sermon.
  const cited = lessons.map(section => new Set(referencesIn(sectionText(section)).map(comparable))), made = new Set<number>();
  for (const key of keys) {
    const scores = topics.map((topic, index) => likeness(about(key), topic) + (key.refs.some(ref => cited[index].has(comparable(ref))) ? .34 : 0)), best = Math.max(0, ...scores);
    made.add(best >= .34 ? scores.indexOf(best) : Math.max(-1, ...made) + 1);
  }
  // Follow the sermon: the next lesson first, then an earlier one, then the shorter points.
  const last = Math.max(-1, ...made), open = lessons.map((_, index) => index).filter(index => !made.has(index)), next = [...open.filter(index => index > last), ...open.filter(index => index < last)];
  const extra = [...content.sections.filter(section => section.kind === 'teachings'), ...lessons].flatMap(section => section.points).filter(point => !REPORTED.test(point) && !LEANS.test(point) && words(firstSentence(point)).length <= 12);
  for (const key of [...next.map(index => lessonKey(lessons[index])), ...extra.map(pointKey)]) {
    if (result.length >= SOCIAL_KEYS) break;
    const words = about(key), statement = plainText(key.statement).toLowerCase();
    if (statement && !result.some(item => plainText(item.statement).toLowerCase() === statement || likeness(about(item), words) >= .75)) result.push(fitKey(key, content));
  }
  return result;
}
/** A set saved before there were three points and a Scriptures page gets both when it is opened. Its own words stay. */
export function completeSocial(recap: NotesRecap): NotesRecap {
  const { social } = recap;
  if (!social || social.scriptures) return recap;
  return { ...recap, social: { ...social, keys: threePoints(social.keys, recap.content), scriptures: { title: '', refs: sermonScriptures(recap.content, recap.source?.text) } } };
}

/** A Social set made from the recap's own words, with no AI. */
export function draftSocial(content: RecapContent, cta: SocialCta = DEFAULT_SOCIAL_CTA, now = new Date(), transcript = ''): SocialContent {
  const short = content.title.split(/\s*(?::|\s[–—-]\s)\s*/u)[0]?.trim() || content.title;
  const titleWords = words(clipWords(short, 7)), lastWord = titleWords.at(-1) ?? '';
  const title = titleWords.length > 1 ? `${titleWords.slice(0, -1).join(' ')} *${lastWord}*` : `*${lastWord}*`;
  const closing = content.sections.find(section => section.kind === 'closing'), summary = content.sections.find(section => section.kind === 'summary');
  const hookSource = closing?.paragraphs[0] ?? closing?.points[0] ?? summary?.paragraphs[0] ?? summary?.points[0] ?? '';
  const hookSentence = firstSentence(hookSource).replace(/^remember(?:\s+that|,)?\s+/iu, '');
  const hook = clipWords(hookSentence ? hookSentence[0].toLocaleUpperCase() + hookSentence.slice(1) : '', 18);
  const keys = threePoints(content.sections.filter(isLesson).map(section => fitKey(lessonKey(section), content)).filter(key => plainText(key.statement)).slice(0, SOCIAL_KEYS), content);
  if (!keys.length) keys.push({ statement: emphasize(clipWords(statementOf(firstSentence(hookSource)), 10)) || '*Sunday message*', line: '', refs: [] });
  const application = content.sections.find(section => section.kind === 'application');
  const actions = (application?.points ?? []).map(point => clipWords(statementOf(point), 10)).filter(Boolean).slice(0, 3);
  const listed = content.sections.filter(section => section.kind === 'references').flatMap(section => referencesIn(sectionText(section)));
  const weekRefs = knownReferences([...listed, ...referenceList(content.mainScripture, 8)], content, 6);
  const plainTitle = plainText(short);
  const caption = clipText(`Sunday's message: ${plainTitle}${content.preacher ? `, with ${content.preacher}` : ''}. ${plainText(hook)} ${cta.title}${cta.detail ? ` · ${cta.detail}` : ''}.`.replace(/\.\s*\./g, '.'), 1200);
  const tags = [pascal(lastWord), 'SundayMessage', 'Sermon'].filter(Boolean).map(tag => `#${tag}`).filter(tag => SOCIAL_HASHTAG.test(tag));
  return {
    title: clipText(title, 120), hook: clipText(hook, 240),
    keys: keys.map(key => fitKey(key, content)),
    week: { statement: 'Live it out *this week*', actions: actions.length ? actions : ['Read the Scriptures from this message', 'Pray about what you learned', 'Share this message with a friend'], refs: weekRefs },
    scriptures: { title: '', refs: sermonScriptures(content, transcript) },
    cta, caption, hashtags: [...new Set(tags)], origin: 'draft', generatedAt: now.toISOString(),
  };
}

/** Fits the model's answer to the card limits and keeps only the recap's references. */
export function finishSocial(draft: SocialDraft, content: RecapContent, cta: SocialCta = DEFAULT_SOCIAL_CTA, now = new Date(), transcript = ''): SocialContent {
  const fallback = draftSocial(content, cta, now, transcript);
  const keys = draft.keys.map(key => fitKey(key, content)).filter(key => plainText(key.statement)).slice(0, SOCIAL_KEYS);
  const actions = draft.week.actions.map(action => clipText(action, 90)).filter(Boolean).slice(0, 3);
  const seen = new Set<string>(), hashtags: string[] = [];
  for (const tag of draft.hashtags) {
    const clean = `#${tag.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')}`;
    if (SOCIAL_HASHTAG.test(clean) && !seen.has(clean.toLowerCase()) && hashtags.length < 5) { seen.add(clean.toLowerCase()); hashtags.push(clean); }
  }
  return {
    title: clipText(draft.title, 120) || fallback.title, hook: clipText(draft.hook, 240),
    // A writing service that still answers with two points is topped up from the recap.
    keys: keys.length ? threePoints(keys, content) : fallback.keys,
    week: { statement: clipText(draft.week.statement, 140) || fallback.week.statement, actions: actions.length ? actions : fallback.week.actions, refs: knownReferences(draft.week.refs, content, 6) },
    scriptures: fallback.scriptures, cta, caption: clipText(draft.caption, 1200), hashtags, origin: 'ai', generatedAt: now.toISOString(),
  };
}

const failed = (message = 'The writing service could not write this Social set.') => new ProductionError(502, message);
async function boundedJSON(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw failed();
  let size = 0; const chunks: Uint8Array[] = [];
  try { while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > 500000) throw Error(); chunks.push(value); } }
  catch { await reader.cancel().catch(() => {}); throw failed(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export interface SocialOptions { signal?: AbortSignal; fetch?: typeof fetch; key?: () => Promise<string>; model?: string; remote?: CloudAuthoring }
/** The Social set written by AI, through this station's key or Lumen's cloud. */
export async function generateSocial(content: RecapContent, options: SocialOptions = {}): Promise<{ draft: SocialDraft; model: string }> {
  const input = { recap: { title: content.title, preacher: content.preacher, mainScripture: content.mainScripture, serviceDate: content.serviceDate, sections: content.sections } };
  const key = await (options.key ?? textAIKey)();
  if (!key && options.remote) {
    const result = await options.remote('social', input, options.signal);
    const parsed = SocialAISchema.safeParse(result.result);
    if (!parsed.success) throw failed();
    return { draft: parsed.data, model: result.model };
  }
  if (!key) throw new ProductionError(503, 'AI writing is not set up on this station.');
  const model = options.model ?? process.env.LUMEN_TEXT_MODEL ?? AUTHORING_MODEL;
  const signal = AbortSignal.any([AbortSignal.timeout(90000), ...(options.signal ? [options.signal] : [])]);
  let response: Response;
  try { response = await (options.fetch ?? internetFetch)('https://api.openai.com/v1/chat/completions', { method: 'POST', redirect: 'error', signal, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...authoringRequest('social', input), model }) }); }
  catch { if (options.signal?.aborted) throw new ProductionError(499, 'Writing cancelled.'); throw new ProductionError(503, 'The writing service could not be reached.'); }
  if (!response.ok) { await response.body?.cancel(); throw new ProductionError(response.status === 429 ? 429 : 503, 'The writing service is busy. Try again later.'); }
  try {
    const choice = (await boundedJSON(response)).choices?.[0];
    if (choice?.finish_reason !== 'stop' || choice.message?.refusal) throw Error();
    return { draft: SocialAISchema.parse(JSON.parse(choice.message.content)), model };
  } catch (error) { if (error instanceof ProductionError) throw error; throw failed(); }
}
