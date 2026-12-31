import type { PhoneMessage, RemoteAction, RemoteArea, RemoteEnd, RemoteLinkInfo, StationMessage } from '../../../../shared/remote-control';
import { cleanRemoteName, REMOTE_MESSAGES } from '../../../../shared/remote-control.js';
import { toBase64Url, type RemoteLinkParts, type RemotePipe } from '../../../../shared/remote-link.js';
import type { RemoteOutcome, RemoteStage } from '../types';
import { StationTime } from './clock';
import { Door, type Said } from './door';
import { Health } from './health';
import { Kept } from './kept';
import { Lanes } from './lanes';
import { openLine, type Line } from './line';
import { Meter } from './meter';
import { Questions } from './questions';
import { loadAgain, loadedWell } from './reload';
import { Sections } from './sections';
import { Sockets } from './sockets';
import { Taps } from './taps';
import type { Times } from './times';

/** The station knows what became of a page's taps for ten minutes after it was gone. */
const REMEMBERED = 5 * 60_000;
/** For the last words on a direct connection. */
const LAST = 200;
type Welcome = Extract<StationMessage, { t: 'welcome' }>;
export type DirectMessage = Extract<StationMessage, { t: 'rtc-offer' | 'rtc-ice' | 'rtc-off' }>;
export interface VisitOptions { link: RemoteLinkParts & { route: string }; url: string; local: boolean; device: Promise<string>; times: Times }
export interface VisitWays {
  show(stage: RemoteStage): void;
  changed(): void;
  /** About the direct connection, which someone else makes. */
  direct(message: DirectMessage): void;
}
export interface View { areas: RemoteArea[]; scenes: boolean }

/** One page load: everything this phone and the station say to each other, over whatever connections there are. */
export class Visit {
  readonly sections = new Sections();
  me: { id: string; name: string } | null = null;
  readonly meter = new Meter(() => this.ways.changed());
  /** What is on the screen now. */
  view: View = { areas: [], scenes: false };
  kept: Kept | null = null;
  readonly sockets: Sockets;
  readonly lanes: Lanes;
  readonly door: Door;
  readonly health: Health;
  private readonly time = new StationTime();
  private readonly taps: Taps;
  private readonly questions: Questions;
  private readonly page = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  private readonly prepared: Promise<[Kept, string]>;
  /** Counts hello, use and view, so that the station can tell an old one that was stuck somewhere. */
  private n = 0; private heardAt = 0; private seen = true; private strangers = 0;
  /** Where the door waits for an answer. By the time it is late, something else may work. */
  private asked: Line | null = null;

  constructor(private readonly options: VisitOptions, private readonly ways: VisitWays) {
    const { times, link } = options;
    this.prepared = Promise.all([Kept.open(link), options.device]);
    void this.prepared.then(([kept]) => { this.kept = kept; this.changed(); });
    this.health = new Health(times, () => this.ways.changed());
    this.door = new Door({
      show: stage => { if (stage.at !== 'in') this.out(); ways.show(stage); },
      say: message => { this.asked = this.lanes.line; this.asked?.send(message); return !!this.asked; },
      connect: () => this.sockets.start(),
      stuck: () => this.asked?.close(),
    }, times);
    this.sockets = new Sockets(options.url, options.local, times, {
      pipe: pipe => this.open(pipe, options.local ? 'local' : 'internet'),
      changed: () => this.changed(),
      wanted: () => this.door.wanted && (!this.sockets.count || this.door.stage.at === 'in' && !this.lanes.holds),
      stuck: () => void loadAgain(() => !this.sockets.open && !this.lanes.on), opened: loadedWell,
    });
    this.lanes = new Lanes({
      hello: (line, carry) => this.hello(line, carry),
      use: line => { line.send({ t: 'use', n: ++this.n, have: this.sections.have() }); this.tell([line]); },
      moved: line => { this.taps.moved(line); this.questions.next(); },
      ping: (line, at) => line.send({ t: 'ping', at }),
      another: () => this.sockets.another(),
      changed: () => this.changed(),
    }, times);
    this.taps = new Taps({
      line: () => this.health.connection === 'on' ? this.lanes.open : null, other: than => this.lanes.other(than), time: () => this.time.tap(),
      slow: () => this.lanes.slow(), late: () => { this.time.start(); this.lanes.ask(); this.changed(); },
    }, times);
    this.questions = new Questions(() => this.lanes.open, times.question);
  }

  /** Also when the page is back from where browsers keep pages for the Back button. */
  start() {
    const { door, door: { stage } } = this;
    if (!door.wanted) return;
    this.sockets.start(); if (stage.at === 'connecting' || stage.at === 'away') door.connecting();
  }
  /** The page is put aside, or closed. Nothing is said: it may come back in a moment. */
  stop() { this.lanes.close(); this.sockets.stop(); this.changed(); }
  close() { this.stop(); this.door.close(); this.health.close(); this.taps.forget(); this.questions.forget(); }

  act(action: RemoteAction): Promise<RemoteOutcome> { return this.taps.act(action); }
  now() { return this.time.now(); }
  readonly ask: Questions['ask'] = question => this.questions.ask(question);
  /** Over whichever connection works. */
  send(message: PhoneMessage) { const line = this.lanes.socket ?? this.lanes.open; line?.send(message); return !!line; }
  /** A name is kept as it was typed. The one in `me` may have a number. */
  answer(message: Said) { if ('name' in message && this.kept) this.kept.called = cleanRemoteName(message.name); this.door.say(message); }
  look(view: View) { if (JSON.stringify(view) !== JSON.stringify(this.view)) { this.view = view; if (this.lanes.open) this.tell([this.lanes.open]); } }
  /** Nothing is closed when nobody looks: most people are back in a moment. `doubt`: what there was is probably dead by now. */
  see(seen: boolean, doubt = false) {
    this.seen = seen;
    if (!seen) this.tell(this.lanes.all);
    if (doubt) this.sockets.another(0);
    this.sockets.rest(!seen); this.door.rest(!seen);
    if (seen) { this.time.start(); this.health.break(); this.lanes.wake(); this.tell(this.lanes.all); } else { this.health.rest(); this.lanes.rest(); }
    this.changed();
  }
  /** The phone is on another network. What there is may be dead, or not. */
  moved(patience = 0) { this.lanes.ask(); this.sockets.another(patience); }
  retry() { if (this.door.stage.at === 'refused') this.door.say({ t: 'again' }); else this.moved(this.options.times.patient); }
  /** The station forgets this phone, and this phone everything about the station. */
  async leave() {
    const line = this.lanes.socket ?? this.lanes.line;
    this.kept?.forget();
    await line?.end({ t: 'leave' });
    // It is closed whole, with everything it hasn't sent yet.
    if (line?.path === 'direct') await new Promise(done => setTimeout(done, LAST));
    this.stop(); this.door.connecting(); this.sockets.start();
  }

  /** Any way to the station, whichever it is. */
  open(pipe: RemotePipe, path: Line['path']) {
    const { link, times } = this.options;
    void openLine(pipe, path, link.station, times.handshake, {
      ready: line => { this.strangers = 0; this.lanes.ready(line); },
      heard: (line, message) => this.heard(line, message),
      ended: (line, why) => {
        if (line) this.lanes.ended(line);
        // Beside one that works it doesn't matter. A late answer to an older hello looks like a stranger's too, so that is asked again twice.
        else if (why !== 'closed' && !this.lanes.all.length && (why === 'version' || ++this.strangers > 2)) this.over(why === 'version' ? 'version' : 'ended');
      },
    });
  }
  private hello(line: Line, carry: boolean) {
    void this.prepared.then(([kept, device]) => {
      kept.keep();
      const { secret } = this.options.link;
      line.send({ t: 'hello', v: REMOTE_MESSAGES, n: ++this.n, secret: toBase64Url(secret), page: this.page, token: kept.token, device, ...kept.called ? { name: kept.called } : {}, ...carry ? { have: this.sections.have() } : {} });
      if (carry) { this.asked = line; this.door.greeted(); }
    });
  }
  private heard(line: Line, message: StationMessage) {
    const silent = Date.now() - this.heardAt; this.heardAt = Date.now(); this.lanes.heard(line);
    switch (message.t) {
      case 'wait': case 'refused':
        // A second connection has no say in this.
        if (!this.lanes.carries(line)) { line.close(); return; }
        if (message.t === 'wait') this.call(message.link, message);
        this.sockets.good(); this.door.hear(message); break;
      case 'welcome': this.welcome(line, message, silent); break;
      case 'state':
        if (!this.lanes.state(line)) return;
        if (this.sections.apply(message) && this.sections.values.link) this.call(this.sections.values.link.name, this.sections.values.link);
        line.send({ t: 'got', n: message.n }); break;
      case 'done': this.taps.done(message); return;
      case 'answer': this.questions.answer(message); return;
      case 'level': this.meter.set(message.level); return;
      case 'pong': this.time.pong(message.at, message.clock); this.lanes.pong(line, message.at); break;
      case 'bye': this.over(message.reason); return;
      case 'rtc-offer': case 'rtc-ice': case 'rtc-off': this.ways.direct(message); return;
    }
    this.changed();
  }
  private welcome(line: Line, { clock, phone }: Welcome, silent: number) {
    // Only the station that ran a tap can say so, and not forever.
    if (!this.time.welcome(clock) || silent > REMEMBERED) this.taps.forget();
    this.time.start(this.lanes.on);
    if (this.door.stage.at !== 'in') this.health.break();
    this.me = phone; this.sockets.good(); this.door.welcomed();
    this.lanes.welcome(line);
    if (this.lanes.carries(line)) this.tell([line]);
    if (line.path !== 'direct') this.kept!.seal();
  }
  private tell(lines: Line[]) {
    const { seen, view: { areas, scenes } } = this, n = ++this.n;
    for (const line of lines) line.send({ t: 'view', n, visible: seen, areas, pictures: { program: seen, scenes: seen && scenes } });
  }
  private call(link: string, { station, logo }: Pick<RemoteLinkInfo, 'station' | 'logo'>) {
    const { kept } = this, title = kept?.title;
    if (kept && (title?.link !== link || title.station !== station || title.logo?.image !== logo?.image || title.logo?.tile !== logo?.tile)) kept.title = { link, station, ...logo && { logo } };
  }
  private over(reason: RemoteEnd) {
    this.door.over(reason); this.stop();
    if (reason === 'released') this.kept?.forget();
  }
  /** Not in, or not any more. What was here belongs to nobody now. */
  private out() { this.taps.forget(); this.questions.forget(); this.sections.clear(); this.me = null; this.meter.set(0); }
  private changed() {
    const { sockets, health } = this, was = health.connection;
    // While a socket is only being opened, nobody knows yet who is missing.
    if (sockets.station === false) this.door.lacks('station'); else if (sockets.open) this.door.lacks(null); else if (sockets.failing || !navigator.onLine) this.door.lacks('phone');
    health.set(this.lanes.on && this.time.known);
    if (was !== 'on' && health.connection === 'on') { this.taps.back(); this.questions.next(); }
    this.ways.changed();
  }
}
