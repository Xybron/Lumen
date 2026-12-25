import type { PhoneMessage, RemotePath, StationMessage } from '../../../../shared/remote-control';
import { connectAsPhone, RemoteLinkError, type RemotePipe, type SecureChannel } from '../../../../shared/remote-link.js';

/** One sealed conversation with the station, whichever way it goes. */
export interface Line {
  readonly path: RemotePath;
  send(message: PhoneMessage): void;
  /** Says one last thing first. */
  end(message: PhoneMessage): Promise<void>;
  close(): void;
}
export interface LineWays {
  /** The handshake is done and nothing was said yet. */
  ready(line: Line): void;
  heard(line: Line, message: StationMessage): void;
  /** Once. Without a line it ended before it was ready. station-mismatch: not the station this link was made on. */
  ended(line: Line | null, why: 'closed' | 'station-mismatch' | 'version'): void;
}

export async function openLine(pipe: RemotePipe, path: RemotePath, station: Uint8Array, timeoutMs: number, ways: LineWays) {
  let channel: SecureChannel;
  try { channel = await connectAsPhone(pipe, { station, timeoutMs }); }
  catch (error) {
    const code = error instanceof RemoteLinkError ? error.code : 'closed';
    ways.ended(null, code === 'station-mismatch' || code === 'version' ? code : 'closed');
    return;
  }
  const line: Line = {
    path, send: message => { void channel.send(message); }, close: () => channel.close(),
    end: async message => { await channel.send(message); channel.close(); },
  };
  let ready = false;
  channel.listen(message => ways.heard(line, message as StationMessage), () => ways.ended(ready ? line : null, 'closed'));
  if (channel.closed) return;
  ready = true; ways.ready(line);
}
