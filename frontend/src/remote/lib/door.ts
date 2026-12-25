import type { PhoneMessage, StationMessage } from '../../../../shared/remote-control';
import type { RemoteStage } from '../types';
import type { Times } from './times';

type Wait = Extract<StationMessage, { t: 'wait' }>;
type Refusal = Extract<StationMessage, { t: 'refused' }>;
/** What someone answers at the door. */
export type Said = Extract<PhoneMessage, { t: 'name' | 'email' | 'code' | 'resend' | 'desk' | 'again' }>;
/** Who can't be reached: `phone` has no internet, `station` isn't at the relay. */
export type Missing = 'phone' | 'station' | null;

/** The screen for what the station says. */
export function stageOf(message: Wait | Refusal, now: number): RemoteStage {
  if (message.t === 'refused') return { at: 'refused', reason: message.reason, againAt: message.again === null ? null : now + message.again };
  switch (message.for) {
    case 'name': return { at: 'name', busy: false };
    case 'email': return { at: 'email', busy: false, problem: message.problem ?? null };
    case 'code': return { at: 'code', busy: false, problem: message.problem ?? null, address: message.address, resendAt: now + message.resend };
    case 'approval': return { at: 'approval', number: message.number };
  }
}
/** The station still asks what was answered: the connection broke before it heard. */
function unheard(said: Said, message: Wait | Refusal) {
  if (message.t === 'refused') return said.t === 'again' && message.again === 0;
  if (message.for === 'code') return said.t !== 'name' && said.t !== 'again';
  return message.for === said.t;
}

export interface DoorWays {
  show(stage: RemoteStage): void;
  /** False when nobody is listening. */
  say(message: Said): boolean;
  /** Open a connection, because a refusal ended the last one. */
  connect(): void;
  /** The station doesn't answer, though the connection looks fine. */
  stuck(): void;
}

/** What fills the screen until the person is in, and what became of their answer. */
export class Door {
  stage: RemoteStage = { at: 'connecting', slow: false };
  private said: Said | null = null;
  /** It went out on the connection there is now. */
  private sent = false;
  /** Hello went out there and has no answer yet. */
  private greeting = false;
  private missing: Missing = null;
  private since = 0;
  private hidden = false;
  /** slow: connecting takes long. wait: someone is missing. answer: the station should have said something. alone: ask again. */
  private readonly timers: Partial<Record<'slow' | 'wait' | 'answer' | 'alone', ReturnType<typeof setTimeout>>> = {};
  constructor(private readonly ways: DoorWays, private readonly times: Times) {}

  /** Nobody has to keep trying to connect after a refusal, unless the page asks again. */
  get wanted() { return this.stage.at !== 'refused' || !!this.said; }
  connecting() { this.show({ at: 'connecting', slow: false }); }
  /** Hello went out on a new connection. */
  greeted() { this.sent = false; this.greeting = true; this.expect(); }
  hear(message: Wait | Refusal) {
    this.found();
    const { said } = this;
    if (said && !this.sent && unheard(said, message)) { this.give(said); return; }
    this.said = null; this.show(stageOf(message, Date.now()));
  }
  welcomed() { this.found(); this.said = null; if (this.stage.at !== 'in') this.show({ at: 'in' }); }
  /** The station ended it, or it isn't the station this link was made on. */
  over(reason: Refusal['reason']) { this.found(); this.said = null; this.show({ at: 'refused', reason, againAt: null }); }
  /** The person answered. The screen stays and is busy until the station says something. */
  say(message: Said) {
    const { stage } = this;
    if (message.t === 'again') this.connecting();
    else if (stage.at === 'name' || stage.at === 'email' || stage.at === 'code') this.show({ ...stage, busy: true });
    this.pass(message);
  }
  /** Who is missing now. Short breaks show nothing, and a form someone fills in never disappears under their fingers. */
  lacks(who: Missing) {
    if (who !== this.missing) { this.missing = who; this.since = Date.now(); this.stop('wait'); }
    const { stage } = this;
    if (!who || !this.wanted || stage.at === 'in' || 'busy' in stage && !stage.busy) return;
    const away = () => { this.stop('wait'); this.show({ at: 'away', who, since: this.since }); };
    if (stage.at !== 'away') this.timers.wait ??= setTimeout(away, this.times.patient);
    else if (stage.who !== who) away();
  }
  rest(hidden: boolean) {
    this.hidden = hidden;
    const { stage } = this;
    if (hidden) { this.stop('alone'); return; }
    if (stage.at !== 'refused') return;
    // The link may have been turned on again since. This disturbs nobody at the computer.
    if (stage.reason === 'ended' || stage.reason === 'expired') this.pass({ t: 'again' });
    else this.alone();
  }
  close() { for (const name of ['slow', 'wait', 'answer', 'alone'] as const) this.stop(name); }

  private stop(name: keyof Door['timers']) { clearTimeout(this.timers[name]); this.timers[name] = undefined; }
  /** Someone answered, so nobody is missing. */
  private found() { this.greeting = false; this.missing = null; this.stop('wait'); this.stop('answer'); }
  private expect() { this.stop('answer'); this.timers.answer = setTimeout(() => this.ways.stuck(), this.times.hello); }
  private pass(message: Said) {
    this.said = message; this.sent = false;
    if (this.give(message)) return;
    this.ways.connect();
    if (this.missing) this.lacks(this.missing);
  }
  private give(message: Said) {
    // Before the station answered hello it isn't asking anything. hear() gives it then.
    if (this.greeting || !this.ways.say(message)) return false;
    this.sent = true; this.expect();
    return true;
  }
  private show(stage: RemoteStage) {
    this.stage = stage; this.stop('slow'); this.stop('alone');
    if (stage.at === 'connecting' && !stage.slow) this.timers.slow = setTimeout(() => this.show({ at: 'connecting', slow: true }), this.times.slow);
    this.ways.show(stage); this.alone();
  }
  /** Where others are only being let in first, the page asks again by itself while someone looks at it. */
  private alone() {
    const { stage } = this;
    if (this.hidden || stage.at !== 'refused' || stage.againAt === null || stage.reason !== 'slow-down' && stage.reason !== 'full') return;
    this.stop('alone'); this.timers.alone = setTimeout(() => this.pass({ t: 'again' }), Math.max(0, stage.againAt - Date.now()));
  }
}
