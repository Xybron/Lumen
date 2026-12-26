import { DETAIL_LIMITS as most, plainWords } from '../../../shared/identity-details.js';

// Keeps a church's logo, name and place, and each person's own name and photo, for the next computer
// they sign in on. A station proves itself with its activation or, before that, with the account that
// just signed in on it. Details go to nobody but the account they belong to.
/** `age` is how long ago it was changed, in milliseconds. Null: nobody knows, so it only fills a gap. */
interface Change { value: string | null; age: number | null }
export interface Details {
  workspaceId?: string;
  /** Fingerprints of the pictures the computer already has. */
  have: { logo?: string; photo?: string };
  church: { name?: Change; location?: Change; logo?: Change };
  person: { name?: Change; photo?: Change };
}
export type Proof = { deviceId: string; secretHash: string } | { owner: string };
interface Dependencies {
  /** Whose access token this is, once their email is confirmed. */
  account: (token: string) => Promise<string | undefined>;
  /** Whether a computer's activation is good. Asked before its pictures are handed on, so a stranger's large request ends here. */
  installed: (deviceId: string, secretHash: string) => Promise<boolean>;
  /** Checks the proof, counts the attempt, takes the changes and returns what counts now, in one transaction. */
  sync: (proof: Proof, details: Details) => Promise<{ available?: boolean; status?: number; error?: string; workspaceId?: string | null; church?: unknown; person?: unknown }>;
}

/** Our own words for a failed step, safe to log. Any other error may quote someone's details. */
export class StepError extends Error {}
export const failureReason = (e: unknown) => e instanceof StepError ? e.message.slice(0, 120) : e instanceof Error ? e.name : 'Unknown';

/** Both pictures at their largest, and the words. */
export const BODY_LIMIT = 820_000;
const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Bound the body before allocating it, including chunked requests. Null when it's too large.
async function boundedText(body: ReadableStream<Uint8Array> | null, limit: number) {
  if (!body) return '';
  const reader = body.getReader(), decoder = new TextDecoder();
  let raw = '', size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return raw + decoder.decode();
      if ((size += value.length) > limit) { await reader.cancel(); return null; }
      raw += decoder.decode(value, { stream: true });
    }
  } finally { reader.releaseLock(); }
}
const sha256 = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), x => x.toString(16).padStart(2, '0')).join('');

class Invalid extends Error {}
type Read = (value: unknown) => string | null;
// Stations send words clean already. Names go into emails and alerts too, so nothing else gets in.
const text = (max: number, required: boolean): Read => value => {
  if (typeof value !== 'string' || value.length > max || value !== plainWords(value) || required && !value) throw new Invalid();
  return value;
};
// The first bytes say which kind of picture it is, whatever it is called. Null removes one.
const picture = (start: RegExp, max: number): Read => value => {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > max || value.length % 4 || !start.test(value) || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Invalid();
  return value;
};
const churchFields = { name: text(most.name, true), location: text(most.location, false), logo: picture(/^iVBORw0KGgo/, most.logo) };
const personFields = { name: text(most.displayName, true), photo: picture(/^UklGR.{6}XRUJQ/, most.photo) };

const record = (value: unknown, allowed: string[]) => {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) throw new Invalid();
  return value as Record<string, unknown>;
};
function changes(value: unknown, fields: Record<string, Read>) {
  const result: Record<string, Change> = {};
  for (const [name, change] of Object.entries(record(value, Object.keys(fields)))) {
    const { value: next, age } = record(change, ['value', 'age']);
    if (age !== null && (typeof age !== 'number' || age < 0)) throw new Invalid();
    result[name] = { value: fields[name](next), age };
  }
  return result;
}
function details(body: Record<string, unknown>): Details {
  const { workspaceId } = body, have = record(body.have, ['logo', 'photo']);
  if (workspaceId !== undefined && (typeof workspaceId !== 'string' || !uuid.test(workspaceId))) throw new Invalid();
  if (Object.values(have).some(hash => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) throw new Invalid();
  return { ...(workspaceId ? { workspaceId } : {}), have, church: changes(body.church, churchFields), person: changes(body.person, personFields) };
}

export function createIdentityHandler(deps: Dependencies) {
  return async (req: Request): Promise<Response> => {
    if (new URL(req.url).pathname.split('/').pop() !== 'sync') return json({ error: 'Not found.' }, 404);
    if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    try {
      const raw = await boundedText(req.body, BODY_LIMIT);
      if (raw === null) return json({ error: 'Request is too large.' }, 413);
      const body = record(JSON.parse(raw) ?? null, ['deviceId', 'secret', 'workspaceId', 'have', 'church', 'person']), sent = details(body);
      const token = req.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
      let proof: Proof;
      if (token) {
        const owner = await deps.account(token);
        if (!owner) return json({ error: 'Confirm your email and sign in to continue.' }, 401);
        proof = { owner };
      } else {
        if (typeof body.deviceId !== 'string' || !uuid.test(body.deviceId) || typeof body.secret !== 'string' || !/^[a-f0-9]{64}$/.test(body.secret)) return json({ error: 'Invalid activation.' }, 401);
        const { deviceId } = body, secretHash = await sha256(body.secret);
        if ((sent.church.logo?.value || sent.person.photo?.value) && !await deps.installed(deviceId, secretHash)) return json({ error: 'This computer activation is no longer valid. Sign in to continue.' }, 403);
        proof = { deviceId, secretHash };
      }
      const { available, status, error, workspaceId, church, person } = await deps.sync(proof, sent);
      if (!available) return json({ error: error || 'Your details could not be kept online.' }, status || 403);
      return json({ workspaceId, church, person });
    } catch (e) {
      if (e instanceof Invalid || e instanceof SyntaxError) return json({ error: 'Invalid request.' }, 400);
      console.error('lumen-identity: sync failed:', failureReason(e));
      return json({ error: 'Your details could not be kept online just now. They are safe on this computer.' }, 503);
    }
  };
}
