import { cleanRemoteName, REMOTE_LIMITS, REMOTE_MESSAGES } from '../../../shared/remote-control.js';
import type { RemoteEnd, RemotePath } from '../../../shared/remote-control.js';
import { acceptAsStation, type RemotePipe } from '../../../shared/remote-link.js';
import type { Caller, JoiningOptions } from './callers.js';
import { Connection } from './connection.js';
import { guard } from './guard.js';
import { Joining } from './joining.js';
import { digest } from './links.js';
import { readMessage } from './messages.js';
import type { Visit } from './visit.js';

const HANDSHAKE_MS = 5000, HELLO_MS = 10_000;
/** On each path: connections of phones that aren't in or waiting, new ones a second, and new ones at once. */
const STRANGERS = 20, A_SECOND = 10, AT_ONCE = 40;

/** Everyone starts here. Strangers have little room, and a conversation of a few words. */
export class Door {
  private readonly callers = new Set<Caller>();
  private readonly buckets = new Map<RemotePath, { left: number; at: number }>();
  private closed = false;
  readonly joining: Joining;
  constructor(private readonly options: JoiningOptions) { this.joining = new Joining(options, this.callers); }

  // ── A new connection ──────────────────────────────────────────────────────
  readonly accept = (pipe: RemotePipe, path: RemotePath, admit: () => void) => {
    if (this.closed || !this.room(path)) pipe.close('busy'); else this.meet(pipe, path, admit, null);
  };
  /** The station asked for this one, so it needs no place among strangers. */
  readonly meetDirect = (pipe: RemotePipe, visit: Visit, n: number) => { this.meet(pipe, 'direct', () => {}, { visit, n }); };
  private meet(pipe: RemotePipe, path: RemotePath, admit: () => void, direct: Caller['direct']) {
    const { clock } = this.options, key = this.options.key(), connection = new Connection(path, pipe, clock);
    if (!key) { pipe.close('busy'); return; }
    let admitted = false;
    const once = () => { if (!admitted) { admitted = true; admit(); } };
    const caller: Caller = { connection, admit: once, direct, since: Infinity, hello: null, link: null, at: null };
    this.callers.add(caller);
    guard('a new connection', async () => {
      // What fails here is a stranger's doing, or a network's. Nobody needs to read about it.
      const channel = await acceptAsStation(pipe, { key, timeoutMs: HANDSHAKE_MS }).catch(() => null);
      if (!channel) { this.gone(caller); return; }
      connection.channel = channel; caller.since = clock();
      channel.listen(value => this.heard(caller, value), () => this.gone(caller));
    }, () => { connection.close('error'); this.gone(caller); })();
  }
  private room(path: RemotePath) {
    const now = this.options.clock(), before = this.buckets.get(path) ?? { left: AT_ONCE, at: now };
    const left = Math.min(AT_ONCE, before.left + (now - before.at) * A_SECOND / 1000);
    this.buckets.set(path, { left: left < 1 ? left : left - 1, at: now });
    if (left < 1) return false;
    const strangers = [...this.callers].filter(({ connection, at }) => connection.path === path && at !== 'approval');
    if (strangers.length >= STRANGERS) this.drop(strangers.reduce((silent, caller) => caller.connection.heardAt < silent.connection.heardAt ? caller : silent), 'busy');
    return true;
  }
  private drop(caller: Caller, reason: string) { this.callers.delete(caller); caller.connection.close(reason); }
  private gone(caller: Caller) {
    const { connection: { visit }, connection, direct } = caller;
    this.callers.delete(caller);
    if (visit) visit.lost(connection);
    // It closed before anyone said who they are. The page has to hear that nothing came of it.
    else if (direct?.visit.pictures.expects(direct.n)) direct.visit.pictures.lost();
  }

  // ── Messages ──────────────────────────────────────────────────────────────
  private heard(caller: Caller, value: unknown) {
    const { connection, hello } = caller, { joining } = this;
    if (!connection.heard()) { connection.close('flood'); return; }
    if (connection.visit) { connection.visit.heard(connection, value); return; }
    if (!this.callers.has(caller)) return;
    const { t, v } = value as { t?: unknown; v?: unknown };
    if (t === 'hello' && v !== REMOTE_MESSAGES) { joining.refuse(caller, 'version', null); return; }
    const message = readMessage(value);
    if (!hello || message?.t === 'hello') {
      if (hello || message?.t !== 'hello') { connection.close('hello'); return; }
      const { token, name, device, secret, page, n, have } = message;
      caller.hello = { secret, page, n, have, hash: digest(token), name: cleanRemoteName(name), device: cleanRemoteName(device, REMOTE_LIMITS.device) };
      joining.greet(caller); return;
    }
    switch (message?.t) {
      case 'ping': void connection.send({ t: 'pong', at: message.at, clock: this.options.clock() }); return;
      case 'name': if (caller.at === 'name') { hello.name = cleanRemoteName(message.name); joining.greet(caller); } return;
      case 'email': if (caller.at === 'email' || caller.at === 'code') joining.address(caller, message); return;
      case 'code': case 'resend': case 'desk': if (caller.at === 'code') joining.coded(caller, message); return;
      case 'again': if (caller.at === 'refused') joining.greet(caller, { again: true }); return;
      case 'leave': joining.leave(caller); return;
    }
  }

  /** Once a second. */
  tick() {
    const now = this.options.clock();
    for (const caller of [...this.callers]) if (!caller.hello && now - caller.since >= HELLO_MS) this.drop(caller, 'hello');
    this.joining.sweep();
  }
  /** Everyone who isn't in hears why. */
  endAll(reason: RemoteEnd) { for (const caller of [...this.callers]) if (caller.hello) this.joining.refuse(caller, reason, null); else this.drop(caller, 'closed'); }
  close() { this.closed = true; for (const caller of [...this.callers]) this.drop(caller, 'closed'); }
}
