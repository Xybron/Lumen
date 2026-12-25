import { decodeRelayFrame, encodeRelayFrame, RelayFrame, RemotePipe } from '../../../shared/remote-link.js';

/** More than the door keeps. The rest are sent away at once. */
const MOST = 64;
/** A socket this far behind is stuck. Ending one phone's connection costs that phone a second. */
const BACKLOG = 4 * 1024 * 1024;

/** Many phones in one socket. The public relay and Studio's engine page both send them as
 * numbered frames; this turns each number into a pipe of its own. */
export class RemoteFrames {
  private readonly pipes = new Map<number, RemotePipe>();
  private over = false;
  constructor(private readonly options: {
    send(frame: Uint8Array): void;
    /** Bytes the socket has not sent yet. */
    waiting(): number;
    onopen(pipe: RemotePipe, phone: number): void;
  }) {}
  get size() { return this.pipes.size; }
  received(frame: Uint8Array) {
    const message = this.over ? null : decodeRelayFrame(frame);
    if (!message) return;
    const { kind, phone, payload } = message, pipe = this.pipes.get(phone);
    // Data for a pipe that has just been closed here is already on its way. Ignore it.
    if (kind === RelayFrame.DATA) { if (pipe) this.alone(pipe, () => pipe.received(payload)); return; }
    // A number that opens again is another phone, never the old one continuing.
    if (pipe) { this.pipes.delete(phone); this.alone(pipe, () => pipe.ended('closed')); }
    if (kind === RelayFrame.OPEN) this.open(phone);
  }
  /** An error in what reads one phone's messages ends that phone's connection, and no other. */
  private alone(pipe: RemotePipe, run: () => void) {
    try { run(); } catch (error) {
      console.error('[remote] A connection was closed after an error:', error);
      try { pipe.close('error'); } catch { /* It is closed all the same. */ }
    }
  }
  private open(phone: number) {
    const end = () => { if (!this.over) this.options.send(encodeRelayFrame(RelayFrame.CLOSE, phone)); };
    if (this.pipes.size >= MOST) { end(); return; }
    const pipe: RemotePipe = new RemotePipe({
      send: bytes => {
        if (this.options.waiting() > BACKLOG) pipe.close('slow');
        else this.options.send(encodeRelayFrame(RelayFrame.DATA, phone, bytes));
      },
      close: () => { if (this.pipes.get(phone) === pipe) { this.pipes.delete(phone); end(); } },
    });
    this.pipes.set(phone, pipe);
    this.alone(pipe, () => this.options.onopen(pipe, phone));
  }
  /** The socket is gone, and every phone's connection with it. */
  ended(reason = 'closed') {
    if (this.over) return;
    this.over = true;
    const pipes = [...this.pipes.values()]; this.pipes.clear();
    for (const pipe of pipes) this.alone(pipe, () => pipe.ended(reason));
  }
}
