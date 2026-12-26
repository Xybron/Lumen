import { cleanRemoteName } from '../../../shared/remote-control.js';
import type { RemoteEnd, StationMessage } from '../../../shared/remote-control.js';
import type { Caller, JoiningOptions } from './callers.js';
import { remoteAddress } from './codes.js';
import { guard } from './guard.js';
import { phoneIdOf, type KnownPhone, type StoredLink } from './links.js';
import type { HeardAs } from './messages.js';
import type { Asking } from './requests.js';
import { visitKey } from './visit.js';
import { PAGES } from './visits.js';

/** So many new phones a link lets in by itself. After that the computer is asked, whatever the link says. */
const CROWD = 20, CROWD_MS = 10 * 60_000;
/** With too many waiting, or no place left. */
const AGAIN_MS = 20_000;

type Answer = { for: 'name' } | { for: 'email'; problem?: 'email' } | { for: 'code'; address: string; resend: number; problem?: 'code' | 'expired' } | { for: 'approval'; number: number };
/** Decides whether a phone comes in, waits or is sent away. */
export class Joining {
  private readonly crowds = new Map<string, number[]>();
  /** The last code could not be emailed. */
  private failing = false;
  constructor(private readonly options: JoiningOptions, private readonly callers: Set<Caller>) {}

  /** The door's rules, in this order: for a hello, and whenever the answer may be another one by now. */
  greet(caller: Caller, { again = false, problem }: { again?: boolean; problem?: 'code' | 'expired' } = {}) {
    const { links, requests, visits, codes, clock, news } = this.options, hello = caller.hello!, { hash } = hello;
    // The secret says which link is meant.
    const found = links.find(hello.secret), over = found && links.over(found.link);
    if (!found || over) { this.refuse(caller, over ?? 'ended', null); return; }
    const link = caller.link = found.link, known = links.phone(link, hash);
    // The token says who it is.
    if (known && !links.mustGo(link, known)) { this.welcome(caller, link, known); return; }
    if (found.old) { this.refuse(caller, 'ended', null); return; }
    if (caller.direct) { caller.connection.close('hello'); return; }
    // Go on where this phone was, also after a reload or in a second tab.
    const asking = requests.of(link.id, hash);
    if (asking?.at === 'waiting') { this.wait(caller, { for: 'approval', number: asking.number }); return; }
    if (asking?.at === 'declined' || asking?.at === 'unanswered') {
      const left = asking.again === null ? null : Math.max(0, asking.again - clock());
      if (left !== 0 || !again) { this.refuse(caller, asking.at, left); return; }
    }
    let who: { name: string; device: string } = hello;
    if (link.who === 'people') {
      if (!asking?.address) { this.wait(caller, { for: 'email' }); return; }
      if (!asking.desk) {
        const why = problem ?? (codes.waits(link.id, asking.address) ? undefined : 'expired');
        this.wait(caller, { for: 'code', address: asking.address, resend: codes.pause(asking.address), ...(why && { problem: why }) }); return;
      }
      who = asking;
    } else {
      hello.name ||= asking?.name ?? '';
      if (!hello.name) { this.wait(caller, { for: 'name' }); return; }
      // One that is known and still got here has to be allowed again.
      if (!link.ask && !known && !links.wasRemoved(link, hash) && !this.crowded(link)) {
        if (!visits.room(phoneIdOf(hello), false)) { this.refuse(caller, 'full', AGAIN_MS); return; }
        this.crowds.get(link.id)!.push(clock());
        this.welcome(caller, link, links.join(link, { hash, name: hello.name, device: hello.device, letIn: 'open' })); return;
      }
    }
    const card = requests.ask(link.id, hash, { name: who.name, device: who.device });
    if (!card) { this.refuse(caller, 'slow-down', AGAIN_MS); return; }
    this.wait(caller, { for: 'approval', number: card.number }); news(true);
  }
  private crowded(link: StoredLink) {
    const now = this.options.clock(), times = (this.crowds.get(link.id) ?? []).filter(at => now - at < CROWD_MS);
    this.crowds.set(link.id, times);
    return times.length >= CROWD;
  }
  /** Every tab of a phone that isn't in yet hears the same. */
  greetAll(link: string, hash: string) { for (const caller of this.waiting(link, hash)) this.greet(caller); }
  private waiting(link: string, hash: string) { return [...this.callers].filter(caller => caller.link?.id === link && caller.hello?.hash === hash); }

  private wait(caller: Caller, answer: Answer) {
    caller.at = answer.for;
    if (answer.for === 'approval') {
      caller.admit();
      // Whoever waits isn't counted among strangers any more, so its tabs are counted here. The newest stay.
      const tabs = this.waiting(caller.link!.id, caller.hello!.hash).filter(({ at }) => at === 'approval');
      for (const older of tabs.slice(0, -PAGES)) { this.callers.delete(older); older.connection.close('busy'); }
    }
    void caller.connection.send({ t: 'wait', link: caller.link!.name, station: this.options.station(), logo: this.options.logo?.(), ...answer });
  }
  refuse(caller: Caller, reason: RemoteEnd, again: number | null) {
    const message: StationMessage = { t: 'refused', reason, again };
    caller.at = 'refused';
    if (again !== null) { void caller.connection.send(message); return; }
    this.callers.delete(caller); void this.options.parting.end(caller.connection, message);
  }
  private welcome(caller: Caller, link: StoredLink, known: KnownPhone) {
    const { connection, direct } = caller, hello = caller.hello!;
    if (direct && !(direct.visit.pictures.expects(direct.n) && direct.visit.key === visitKey(link, known, hello.page))) { connection.close('hello'); return; }
    if (!this.options.visits.enter(connection, hello, link, known)) { this.refuse(caller, 'full', AGAIN_MS); return; }
    this.callers.delete(caller); caller.admit(); this.options.requests.done(link.id, hello.hash);
  }

  // ── An email address and its code ─────────────────────────────────────────
  address(caller: Caller, { name, address }: HeardAs<'email'>) {
    const { requests, links } = this.options, { link, hello } = caller, typed = cleanRemoteName(name), clean = remoteAddress(address);
    if (links.over(link!)) { this.greet(caller); return; }
    if (!typed || !clean) { this.wait(caller, { for: 'email', ...(!clean && { problem: 'email' }) }); return; }
    this.sendCode(link!, requests.note(link!.id, hello!.hash, { name: typed, device: hello!.device, address: clean, desk: false }));
  }
  coded(caller: Caller, message: HeardAs<'code'> | HeardAs<'resend'> | HeardAs<'desk'>) {
    const { links, requests, codes, news } = this.options, link = caller.link!, { hash } = caller.hello!, asking = requests.of(link.id, hash);
    if (!asking?.address || links.over(link)) { this.greet(caller); return; }
    const { address } = asking;
    if (message.t === 'resend') { this.sendCode(link, requests.note(link.id, hash, { ...asking, address })); return; }
    if (message.t === 'desk') { asking.desk = true; this.greetAll(link.id, hash); return; }
    const result = codes.try(link.id, address, message.code, link.people.includes(address));
    if (result !== 'right') { this.greet(caller, { problem: result }); return; }
    links.join(link, { hash, name: asking.name, device: asking.device, letIn: 'code', email: address });
    this.greetAll(link.id, hash); news();
  }
  /** The phone has its answer before the cloud is asked, and the same one for an address that isn't on the list. */
  private sendCode(link: StoredLink, asking: Asking) {
    const { codes, requests, email } = this.options, address = asking.address!, listed = link.people.includes(address);
    const code = email() === false ? 'limit' : codes.make(link.id, address, listed);
    if (code === 'limit') asking.desk = true;
    this.greetAll(link.id, asking.hash);
    if (!code || code === 'limit') return;
    guard('emailing a code', async () => {
      const sent = listed ? await this.email(address, code) : await this.working();
      if (sent || asking.at !== 'code' || asking.address !== address || requests.of(link.id, asking.hash) !== asking) return;
      asking.desk = true; this.greetAll(link.id, asking.hash);
    })();
  }
  private async email(address: string, code: string) {
    try { await this.options.cloud.emailCode({ address, code }); this.failing = false; return true; }
    // Its words stay out of the log: they may have the address in them.
    catch (error) { this.failing = true; console.error('[remote] A code could not be emailed:', (error as { status?: unknown } | null)?.status ?? 'unknown'); return false; }
  }
  /** Whether an email would go out now. Asked for an address that gets none. */
  private async working() {
    const key = this.options.key();
    if (this.failing || this.options.offline() || !key) return false;
    return this.options.cloud.pass(key.route).then(({ email }) => email, () => false);
  }

  // ── At the computer ───────────────────────────────────────────────────────
  /** Allow works while the phone is away as well: it finds the door open when it comes back. */
  answer(id: string, allow: boolean) {
    const { links, requests, assertPlan } = this.options;
    const asking = requests.answer(id, allow, ({ link, hash, name, device }) => {
      if (!allow) return;
      assertPlan(); links.join(links.get(link), { hash, name, device, letIn: 'operator' });
    });
    this.greetAll(asking.link, asking.hash);
  }
  leave(caller: Caller) {
    const { link, hello, at, connection } = caller;
    this.callers.delete(caller); connection.close();
    if (!link || at !== 'approval' || this.waiting(link.id, hello!.hash).some(other => other.at === 'approval')) return;
    this.options.requests.done(link.id, hello!.hash, true); this.options.news();
  }
  /** After a change to a link: some phones can't go on, and others have to be asked something else. */
  review() {
    const { links, requests } = this.options;
    for (const id of requests.links) { const link = links.links.find(link => link.id === id); if (!link || links.over(link)) requests.drop(id); }
    for (const caller of [...this.callers]) guard('someone at the door', () => {
      if (!caller.hello || !caller.link) return;
      const found = links.find(caller.hello.secret), over = !found || found.old || links.over(found.link);
      if (over || caller.at === 'name' && found.link.who === 'people' || (caller.at === 'email' || caller.at === 'code') && found.link.who === 'link') this.greet(caller);
    }, () => caller.connection.close('error'))();
  }
  /** Requests nobody answered. */
  sweep() {
    const over = this.options.requests.sweep();
    for (const { link, hash } of over) this.greetAll(link, hash);
    if (over.length) this.options.news();
  }
}
