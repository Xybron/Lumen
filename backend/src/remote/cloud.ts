import { randomUUID } from 'node:crypto';
import type { RemoteIssue } from '../../../shared/remote-control.js';
import { ProductionError } from '../production-store.js';
import { stationClock } from './clock.js';
import type { RemoteCloud } from './types.js';

// What this computer asks Lumen's cloud for: a pass that lets it use the public relay, and an
// email with a join code. The cloud is never told about links, or about who is in.

/** Sends one request to the lumen-remote function with this computer's activation, and resolves with
 * the parsed answer. When the cloud says no it rejects with the answer's `status` and with Lumen's own
 * sentence as the message. An error without a `status` means that the cloud wasn't reached or, with the
 * name TimeoutError, that it didn't answer: the reason of the given signal, as fetch passes it on. */
export type RemoteCloudRequest = (action: 'pass' | 'email-code', body: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;

/** `issue` is the reason the dialog can explain and help with. */
export class RemoteCloudError extends ProductionError {
  constructor(status: number, message: string, readonly issue: RemoteIssue) { super(status, message); }
}

type Pass = Awaited<ReturnType<RemoteCloud['pass']>>;
/** `ahead` is how far the time of day was ahead of a clock that never jumps. */
interface Last { pass: Pass; asked: number; ahead: number }
/** What is known for the one address this computer has. During a pause the last pass is given, or the last no. */
interface Own { route: string; last?: Last; no?: unknown; noes: number; pausedAt: number; pause: number; asking?: Promise<Pass> }
export interface StationRemoteCloud extends RemoteCloud {
  /** `refused` is a pass the relay just turned down, though its time wasn't over. */
  pass(route: string, refused?: string): Promise<Pass>;
}

/** The next pass is asked for while the old one is still good for this long, which is after an hour and a half. So
 * there is always time for a morning of services when the cloud goes down. */
const RENEW_MS = 4.5 * 60 * 60_000;
/** Nobody waits longer than this for the next one while the old one still works. Whoever asks later gets it. */
const PATIENCE_MS = 3000;
/** While the old pass still works, a cloud that didn't answer is left alone this long. One that keeps saying no
 * is asked less and less, down to once in this time. After an hour of that, once in the long one: the relay tries every
 * few seconds, for weeks if need be, and when passes are switched off every station does. */
const PAUSE_MS = 60_000, LONG_PAUSE_MS = 5 * 60_000;
/** A pass turned down this young won't be better the second time, and a church gets only so many a day. */
const YOUNG_MS = 15 * 60_000;
/** Clocks are put right by a little all the time. More than this, and the end of a pass isn't where it seems to be. */
const PUT_BACK_MS = 5 * 60_000;
const SORRY = {
  pass: 'Remote links are temporarily unavailable. Please try again.',
  'email-code': 'The code could not be emailed. Let the phone in at the computer instead.',
};
const REASONS: Record<number, RemoteIssue> = { 401: 'activation', 403: 'activation', 409: 'other-computer' };

export function createRemoteCloud({ request, now = Date.now, clock = stationClock }: { request: RemoteCloudRequest; now?: () => number; clock?: () => number }): StationRemoteCloud {
  async function ask(action: keyof typeof SORRY, body: Record<string, unknown>, ms: number): Promise<any> {
    try { return await request(action, body, AbortSignal.timeout(ms)); }
    catch (error) {
      // Always a new error with checked words: the old one may carry the request, and with it an address or a pass.
      const { status, message, name } = (error ?? {}) as { status?: unknown; message?: unknown; name?: unknown };
      // Without a way out the lookup or the connection fails first, and says so.
      if (name === 'TimeoutError') throw new RemoteCloudError(503, SORRY[action], 'service');
      if (typeof status !== 'number') throw new RemoteCloudError(503, 'Lumen’s cloud could not be reached. Check this computer’s internet connection.', 'internet');
      // This app can be out before the function is.
      if (status === 404) throw new RemoteCloudError(503, 'Remote links aren’t available yet. Please try again later.', 'service');
      const words = typeof message === 'string' && message && message.length <= 200 && !/@|\d{5}|[\w-]{21}/.test(message) ? message : SORRY[action];
      // A web filter or a gateway can refuse too, for everyone at once, and says nothing about this computer. Only
      // Lumen's own words do. Whoever is sent to activate again for nothing may end all links by releasing the computer.
      const issue = Object.values(SORRY).includes(words) ? undefined : REASONS[status];
      throw new RemoteCloudError(status >= 400 && status < 600 ? status : 503, words, issue ?? 'service');
    }
  }
  async function newPass(route: string): Promise<Last> {
    const asked = now(), ahead = asked - clock();
    const answer = await ask('pass', { route }, 15_000);
    try {
      // It travels in a header, so nothing that isn't a pass may get that far.
      if (answer.pass.length > 1000 || !/^[\w-]+\.[\w-]+$/.test(answer.pass)) throw Error();
      const claims = JSON.parse(Buffer.from(answer.pass.split('.')[0], 'base64url').toString('utf8'));
      if (claims.route !== route || !(claims.exp > claims.iat)) throw Error();
      // The clock of a church computer can be wrong. The cloud's times count from the moment we asked.
      const here = (cloudTime: number) => asked + cloudTime - claims.iat * 1000;
      return { asked, ahead, pass: {
        pass: answer.pass, expiresAt: here(claims.exp * 1000), email: answer.email === true,
        ...(typeof answer.askAgainBefore === 'number' ? { askAgainBefore: here(answer.askAgainBefore) } : {}),
      } };
    } catch { throw new RemoteCloudError(503, SORRY.pass, 'service'); }
  }

  /** Replaced as a whole with the address, so a late answer for the old one changes nothing. */
  let own: Own = { route: '', noes: 0, pausedAt: 0, pause: 0 };
  async function renew(mine: Own) {
    try {
      mine.last = await newPass(mine.route); mine.noes = mine.pause = 0;
      return mine.last.pass;
    } catch (error) {
      const { issue } = error as RemoteCloudError;
      mine.pausedAt = now();
      if (mine.last && mine.last.pass.expiresAt > mine.pausedAt && issue !== 'activation') { mine.pause = PAUSE_MS; return mine.last.pass; }
      mine.last = undefined; mine.no = error;
      // Not reaching the cloud costs it nothing, and the internet can be back any moment.
      mine.pause = issue === 'internet' ? 0 : Math.min(++mine.noes > 60 ? LONG_PAUSE_MS : PAUSE_MS, 1000 * 2 ** mine.noes);
      throw error;
    }
  }
  return {
    async pass(route, refused) {
      if (own.route !== route) own = { route, noes: 0, pausedAt: 0, pause: 0 };
      const mine = own, at = now(), old = mine.last;
      if (old && (at < old.asked || at - clock() < old.ahead - PUT_BACK_MS || old.pass.expiresAt <= at || old.pass.pass === refused && at - old.asked >= YOUNG_MS)) { mine.last = undefined; mine.pause = 0; }
      // A pause that hasn't begun yet means that the clock was put back.
      const paused = at >= mine.pausedAt && at < mine.pausedAt + mine.pause;
      if (mine.last && (paused || mine.last.pass.expiresAt - at > RENEW_MS)) return mine.last.pass;
      if (paused) throw mine.no;
      const next = mine.asking ??= renew(mine).finally(() => { mine.asking = undefined; });
      if (!mine.last) return next;
      const { pass } = mine.last, patience = new Promise<void>(done => { setTimeout(done, PATIENCE_MS).unref(); });
      return Promise.race([next, patience.then(() => pass.expiresAt > now() ? pass : next)]);
    },
    async emailCode({ address, code }) {
      const answer = await ask('email-code', { to: address, code, requestId: randomUUID() }, 30_000);
      if (answer?.sent !== true) throw new RemoteCloudError(503, SORRY['email-code'], 'service');
    },
  };
}
