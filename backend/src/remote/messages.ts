import { z } from 'zod';
import { REMOTE_AREAS, REMOTE_MESSAGES } from '../../../shared/remote-control.js';
import type { RemoteAction, RemoteArea, RemoteQuestion } from '../../../shared/remote-control.js';
import { SelectionSchema } from '../worship-library.js';

// What a phone may say. Everything that arrives passes here first. What isn't known is left out, not refused:
// the page is updated for every church at once, and this computer isn't.

const count = z.number().int().nonnegative().safe(), key = (length: number) => z.string().regex(new RegExp(`^[\\w-]{${length}}$`));
const id = z.string().min(1).max(200), long = z.string().max(400), area = z.enum(REMOTE_AREAS as [RemoteArea, ...RemoteArea[]]);
const areas = z.array(z.string()).transform(list => REMOTE_AREAS.filter(area => list.includes(area)));
const versions = z.record(z.string(), z.string()), via = z.enum(['any', 'internet']);
const candidate = z.object({ candidate: z.string().max(1024), sdpMid: z.string().max(64).nullish(), sdpMLineIndex: count.nullish(), usernameFragment: z.string().max(256).nullish() });

const message = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), v: z.literal(REMOTE_MESSAGES), n: count, secret: key(22), page: key(22), token: key(43), device: z.string(), name: z.string().optional(), have: versions.optional() }),
  z.object({ t: z.literal('name'), name: z.string() }),
  z.object({ t: z.literal('email'), name: z.string(), address: z.string() }),
  z.object({ t: z.literal('code'), code: z.string().max(40) }),
  z.object({ t: z.literal('resend') }), z.object({ t: z.literal('desk') }), z.object({ t: z.literal('again') }),
  z.object({ t: z.literal('use'), n: count, have: versions }),
  z.object({ t: z.literal('got'), n: count }),
  z.object({ t: z.literal('view'), n: count, visible: z.boolean(), areas, pictures: z.object({ program: z.boolean(), scenes: z.boolean() }) }),
  // What they ask for is looked at later, so that a phone hears why nothing came of it.
  z.object({ t: z.literal('do'), id, at: z.number(), action: z.unknown() }),
  z.object({ t: z.literal('ask'), id, question: z.unknown() }),
  z.object({ t: z.literal('rtc-start'), n: count, via }),
  z.object({ t: z.literal('rtc-answer'), n: count, u: count, sdp: z.string().max(32 * 1024) }),
  z.object({ t: z.literal('rtc-ice'), n: count, candidate }),
  z.object({ t: z.literal('rtc-restart'), n: count }),
  z.object({ t: z.literal('rtc-path'), n: count, inside: z.boolean() }),
  z.object({ t: z.literal('rtc-end'), n: count }),
  z.object({ t: z.literal('ping'), at: z.number() }),
  z.object({ t: z.literal('leave') }),
]);
export type Heard = z.infer<typeof message>;
export type HeardAs<T extends Heard['t']> = Extract<Heard, { t: T }>;
/** Null for a message this version doesn't know, or one that isn't what it says it is. */
export const readMessage = (value: unknown): Heard | null => message.safeParse(value).data ?? null;

// A fade is as long as one in Studio can be.
const taken = { how: z.enum(['cut', 'fade']), ms: z.number().transform(ms => Math.round(Math.min(3000, Math.max(100, ms)))).optional(), saw: long };
const action = z.union([
  z.object({ do: z.literal('take'), scene: id, ...taken }),
  z.object({ do: z.literal('show'), channel: id, item: z.union([SelectionSchema, z.object({ kind: z.literal('slide'), id })]) }),
  z.object({ do: z.literal('step'), channel: id, by: z.union([z.literal(1), z.literal(-1)]), from: long }),
  z.object({ do: z.literal('hide'), channel: id, hidden: z.boolean() }),
  z.object({ do: z.literal('program'), channel: id, ...taken }),
  z.object({ do: z.literal('audio'), source: id, muted: z.boolean() }),
  z.object({ do: z.literal('audio'), source: id, volume: z.number().min(0).max(1) }),
  z.object({ do: z.literal('workflow'), run: id, step: count }),
  z.object({ do: z.literal('hold'), area, take: z.boolean() }),
]);
const channel = id, book = z.number().int().min(1).max(66), chapter = z.number().int().min(1).max(150);
const question = z.discriminatedUnion('ask', [
  z.object({ ask: z.literal('versions') }),
  z.object({ ask: z.literal('search'), channel, text: z.string().max(1000), versionId: id.optional() }),
  z.object({ ask: z.literal('chapter'), channel, versionId: id, book, chapter }),
  z.object({ ask: z.literal('recent'), channel }), z.object({ ask: z.literal('pinned'), channel }), z.object({ ask: z.literal('groups'), channel }),
  z.object({ ask: z.literal('song'), channel, song: id }),
  z.object({ ask: z.literal('slides'), channel, group: id }),
]);
export const readAction = (value: unknown): RemoteAction | null => action.safeParse(value).data ?? null;
export const readQuestion = (value: unknown): RemoteQuestion | null => question.safeParse(value).data ?? null;
