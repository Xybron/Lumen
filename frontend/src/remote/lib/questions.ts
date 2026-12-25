import type { PhoneMessage, RemoteAnswers, RemoteQuestion, StationMessage } from '../../../../shared/remote-control';
import type { Line } from './line';

/** The station takes four at a time and refuses the rest, so the others wait here. */
const MOST = 3;
interface Question { message: Extract<PhoneMessage, { t: 'ask' }>; on: Line | null; settle(value: unknown): void; fail(error: Error): void; timer: ReturnType<typeof setTimeout> }

/** Questions change nothing, so they are simply asked again wherever the station can be reached. */
export class Questions {
  private readonly open = new Map<string, Question>();
  private count = 0;
  /** `line` is where the station answers now, or null. */
  constructor(private readonly line: () => Line | null, private readonly limitMs: number) {}

  ask<K extends RemoteQuestion['ask']>(question: Extract<RemoteQuestion, { ask: K }>): Promise<RemoteAnswers[K]> {
    // The station answers only the newest search and says of an older one that it found nothing. That would be wrong.
    if (question.ask === 'search') for (const older of [...this.open.values()]) if (older.message.question.ask === 'search') { this.drop(older); older.fail(new Error('Search again.')); }
    return new Promise((settle, fail) => {
      const id = `q${++this.count}`;
      const asked: Question = { message: { t: 'ask', id, question }, on: null, settle: settle as (value: unknown) => void, fail, timer: setTimeout(() => { this.drop(asked); fail(new Error('No answer came. Try again.')); this.next(); }, this.limitMs) };
      this.open.set(id, asked);
      this.next();
    });
  }
  answer(message: Extract<StationMessage, { t: 'answer' }>) {
    const asked = this.open.get(message.id);
    if (!asked) return;
    this.drop(asked);
    if (message.ok) asked.settle(message.value); else asked.fail(new Error(message.message));
    this.next();
  }
  /** Also after the connection moved: what was asked somewhere else is asked again here. */
  next() {
    const line = this.line();
    if (!line) return;
    for (const asked of [...this.open.values()].slice(0, MOST)) if (asked.on !== line) { asked.on = line; line.send(asked.message); }
  }
  forget() { for (const asked of [...this.open.values()]) { this.drop(asked); asked.fail(new Error('This phone isn’t connected.')); } }
  private drop(asked: Question) { clearTimeout(asked.timer); this.open.delete(asked.message.id); }
}
