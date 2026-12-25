import type { RemotePath, StationMessage } from '../../../shared/remote-control.js';
import type { RemotePipe, SecureChannel } from '../../../shared/remote-link.js';
import { StateFeed } from './state.js';
import type { Visit } from './visit.js';

/** Far more than a phone ever says, also after a break. */
const MOST = 600, WINDOW_MS = 10_000;

/** One phone's connection, whichever way it came. */
export class Connection {
  readonly feed = new StateFeed(message => { void this.send(message); });
  /** Null until the handshake is done. */
  channel: SecureChannel | null = null;
  /** Null until the phone is in. */
  visit: Visit | null = null;
  /** When it last said something. */
  heardAt: number;
  private from = 0; private count = 0;
  constructor(readonly path: RemotePath, private readonly pipe: RemotePipe, private readonly clock: () => number) { this.heardAt = clock(); }
  /** False when it says too much. */
  heard() {
    this.heardAt = this.clock();
    if (this.heardAt - this.from >= WINDOW_MS) { this.from = this.heardAt; this.count = 0; }
    return ++this.count <= MOST;
  }
  /** Never rejects. */
  async send(message: StationMessage) { await this.channel?.send(message); }
  close(reason = 'closed') { (this.channel ?? this.pipe).close(reason); }
}

const PARTING_MS = 300;
/** Connections that were told one last thing. What a phone is still reading when its connection ends is lost,
 * and only these messages may end a link there: so the connection stays open for a moment more. */
export class Parting {
  private readonly all = new Map<Connection, number>();
  constructor(private readonly clock: () => number) {}
  /** Resolves when the message is on its way, and never rejects. */
  async end(connection: Connection, message: StationMessage) {
    this.all.set(connection, Infinity); await connection.send(message);
    if (this.all.has(connection)) this.all.set(connection, this.clock() + PARTING_MS);
  }
  /** Once a second. */
  tick() { const now = this.clock(); for (const [connection, at] of this.all) if (now >= at) { this.all.delete(connection); connection.close(); } }
  close() { for (const connection of this.all.keys()) connection.close(); this.all.clear(); }
}
