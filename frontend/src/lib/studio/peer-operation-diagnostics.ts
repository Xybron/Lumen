type PeerIdentity = { peerId: string; key: string };
export type PeerOperation = PeerIdentity & {
  sequence: number;
  operation: string;
  startedAt: number;
  state: 'pending' | 'complete' | 'failed';
  elapsedMs?: number;
};

/** Keep lifecycle evidence after a failed encoder is replaced. No SDP, ICE
 * candidates or media are retained, and successful stats polling is omitted. */
export class PeerOperationDiagnostics {
  private entries: PeerOperation[] = [];
  private sequence = 0;
  constructor(private capacity = 96, private clock = () => performance.now(), private wallClock = () => Date.now()) {}
  private begin(peer: PeerIdentity, operation: string) {
    const entry: PeerOperation = { sequence: ++this.sequence, peerId: peer.peerId, key: peer.key,
      operation, startedAt: this.wallClock(), state: 'pending' };
    const started = this.clock();
    this.append(entry);
    return (failed = false) => {
      entry.state = failed ? 'failed' : 'complete';
      entry.elapsedMs = Math.round((this.clock() - started) * 10) / 10;
    };
  }
  private append(entry: PeerOperation) {
    this.entries.push(entry);
    if (this.entries.length > this.capacity) this.entries.splice(0, this.entries.length - this.capacity);
  }
  measure<T>(peer: PeerIdentity, operation: string, action: () => T): T {
    const finish = this.begin(peer, operation);
    try { const result = action(); finish(); return result; }
    catch (error) { finish(true); throw error; }
  }
  async measureAsync<T>(peer: PeerIdentity, operation: string, action: () => Promise<T>): Promise<T> {
    const finish = this.begin(peer, operation);
    try { const result = await action(); finish(); return result; }
    catch (error) { finish(true); throw error; }
  }
  async measureSlowAsync<T>(peer: PeerIdentity, operation: string, action: () => Promise<T>, thresholdMs = 100): Promise<T> {
    const started = this.clock(), startedAt = this.wallClock();
    let failed = false;
    try { return await action(); }
    catch (error) { failed = true; throw error; }
    finally {
      const elapsedMs = Math.round((this.clock() - started) * 10) / 10;
      if (failed || elapsedMs >= thresholdMs) this.append({ sequence: ++this.sequence, peerId: peer.peerId,
        key: peer.key, operation, startedAt, elapsedMs, state: failed ? 'failed' : 'complete' });
    }
  }
  snapshot() { return this.entries.map(entry => ({ ...entry })); }
}

export const peerOperations = new PeerOperationDiagnostics();
