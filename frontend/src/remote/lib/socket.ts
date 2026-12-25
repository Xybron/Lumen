import { RemotePipe } from '../../../../shared/remote-link.js';
import type { Times } from './times';

export interface SocketWays {
  /** The station is there: a new conversation can start. */
  pipe(pipe: RemotePipe): void;
  changed(): void;
  over(socket: PhoneSocket): void;
}

/** One WebSocket to whoever served this page: the public relay, or the computer itself. Both say the same few texts. */
export class PhoneSocket {
  /** It opened, and answers. */
  open = false;
  /** What the other side says about the station. Null until it says something. */
  station: boolean | null = null;
  /** Nothing at all came of it, though someone looked: it neither opened nor failed. */
  stuck = false;
  readonly since = Date.now();
  /** Sealed messages from the station. The first one is its half of the handshake. */
  private heard = 0;
  private readonly ws: WebSocket;
  private pipe: RemotePipe | null = null;
  private limit: ReturnType<typeof setTimeout> | undefined;
  private beat: ReturnType<typeof setTimeout> | undefined;
  private over = false;
  constructor(url: string, openMs: number, private hidden: boolean, private readonly times: Times, private readonly ways: SocketWays) {
    const ws = this.ws = new WebSocket(url); ws.binaryType = 'arraybuffer';
    this.limit = setTimeout(() => { this.stuck = !this.hidden; this.close(); }, openMs);
    ws.onopen = () => { this.answered(); this.open = true; this.next(); this.ways.changed(); };
    // Whatever arrives is an answer: on a slow network the pong waits behind a long message.
    ws.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => { this.answered(); if (typeof data === 'string') this.told(data); else { this.heard++; this.pipe?.received(new Uint8Array(data)); } };
    ws.onclose = () => this.close();
  }
  /** The station answers there. Before that this one is still on its way. */
  get talks() { return this.heard > 1; }
  /** Asks whether the other side is still there. The relay answers, not the station. */
  check() {
    if (!this.open || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send('ping');
    // Phones stop a hidden page's timers, and would then call a good connection silent.
    if (!this.hidden) this.limit ??= setTimeout(() => this.close(), this.times.textAnswer);
  }
  rest(hidden: boolean) { this.hidden = hidden; if (this.open) { this.answered(); this.next(); if (!hidden) this.check(); } }
  close() {
    if (this.over) return;
    this.over = true; this.open = false;
    clearTimeout(this.limit); clearTimeout(this.beat);
    this.ws.onopen = this.ws.onmessage = this.ws.onclose = null; this.ws.close();
    this.pipe?.ended('closed'); this.ways.over(this);
  }

  private answered() { clearTimeout(this.limit); this.limit = undefined; }
  private next() { clearTimeout(this.beat); this.beat = setTimeout(() => { this.check(); this.next(); }, this.hidden ? this.times.textHidden : this.times.text); }
  private told(text: string) {
    if (text === 'pong') return;
    const said = JSON.parse(text) as { t: string; on?: boolean };
    if (said.t !== 'station') return;
    const old = this.pipe;
    this.station = !!said.on; this.pipe = null; this.heard = 0; old?.ended('left');
    if (said.on) {
      const { ws } = this;
      this.pipe = new RemotePipe({ send: bytes => { if (ws.readyState === WebSocket.OPEN) ws.send(bytes as Uint8Array<ArrayBuffer>); }, close: () => this.close() });
      this.ways.pipe(this.pipe);
    }
    this.ways.changed();
  }
}
