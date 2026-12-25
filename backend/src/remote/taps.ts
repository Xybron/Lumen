import type { RemoteDone } from './types.js';
import type { StationMessage } from '../../../shared/remote-control.js';
import { ProductionError } from '../production-store.js';
import type { Connection } from './connection.js';
import { readAction, readQuestion, type HeardAs } from './messages.js';
import type { Visit } from './visit.js';

/** Of one page, not done yet, and how many of them may be questions. */
const WAITING = 8, QUESTIONS = 4;
/** Taps whose end is remembered. */
const REMEMBERED = 64;
const OUTDATED = 'This page and Lumen on the computer don’t match. Reload the page.', FAILED = 'That didn’t work. Check the computer, then try again.';
const BUSY = 'Lumen is still working on the last taps. Try again in a moment.', OVER = 'This phone can’t control Lumen any more.';

/** What became of one tap, and which connections still want to hear it. */
interface Tap { asked: Set<Connection>; done: Extract<StationMessage, { t: 'done' }> | null }

/** What one page asks for. This outlives its visit for a while: the page may come back and ask what became of a tap. */
export class Taps {
  private readonly taps = new Map<string, Tap>();
  private acting = 0; private asking = 0;
  private turn: Promise<void> = Promise.resolve();
  get size() { return this.taps.size; }

  do(visit: Visit, connection: Connection, { id, at, action }: HeardAs<'do'>) {
    // The same tap again, over another connection or because no answer came. It never runs twice.
    const before = this.taps.get(id);
    if (before) { if (before.done) void connection.send(before.done); else before.asked.add(connection); return; }
    const tap: Tap = { asked: new Set([connection]), done: null };
    this.taps.set(id, tap);
    for (const [old, { done }] of this.taps) { if (this.taps.size <= REMEMBERED) break; if (done) this.taps.delete(old); }
    const settle = (result: RemoteDone) => { tap.done = { t: 'done', id, ...result }; for (const asked of tap.asked) void asked.send(tap.done); tap.asked.clear(); };
    const wanted = readAction(action);
    if (!wanted) { settle({ ok: false, why: 'error', message: OUTDATED }); return; }
    if (this.acting + this.asking >= WAITING) { settle({ ok: false, why: 'busy', message: BUSY }); return; }
    this.acting++;
    this.turn = this.turn.then(async () => {
      try {
        // Its turn may come later: ask again whether this phone may still do anything.
        if (visit.over) { settle({ ok: false, why: 'late', message: OVER }); return; }
        const ready = visit.ready();
        settle(ready.ok ? await visit.act(wanted, at) : { ok: false, why: 'paused', message: ready.message ?? '' });
      } catch (error) { console.error('[remote] An action failed:', error); settle({ ok: false, why: 'error', message: FAILED }); }
      finally { this.acting--; }
    });
  }

  /** May simply be asked again, so nothing is remembered. */
  async ask(visit: Visit, connection: Connection, { id, question }: HeardAs<'ask'>) {
    const wanted = readQuestion(question);
    if (!wanted || this.asking >= QUESTIONS || this.acting + this.asking >= WAITING) { void connection.send({ t: 'answer', id, ok: false, message: wanted ? BUSY : OUTDATED }); return; }
    this.asking++;
    try {
      const value = await visit.ask(wanted);
      if (!visit.over) void connection.send({ t: 'answer', id, ok: true, value });
    } catch (error) {
      if (!(error instanceof ProductionError)) console.error('[remote] A question failed:', error);
      void connection.send({ t: 'answer', id, ok: false, message: error instanceof ProductionError ? error.message : FAILED });
    } finally { this.asking--; }
  }
}
