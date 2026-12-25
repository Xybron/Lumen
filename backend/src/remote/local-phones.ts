import type { WebSocket } from 'ws';
import { RemotePipe } from '../../../shared/remote-link.js';
import { guard } from './guard.js';
import type { AcceptRemotePipe } from './types.js';

// A phone's socket at the computer's own address. It hears what the public relay says and may do what the relay
// allows (remote-relay/src/station.js), so the phone page knows only one way to talk.

const KB = 1024;
/** The relay's close codes. */
export const LEFT = 4001;
const ENDED = 4002, SILENT = 1001, FAST = 4008, BIG = 4009;

export const PHONE_RULES = {
  /** One message. */
  bytes: 64 * KB,
  /** A healthy phone answers up to 250 times in ten seconds while someone drags a slider. */
  frames: 600, windowMs: 10_000,
  /** In all, until the station lets it in. Pings don't count: someone may take a minute to type a name. */
  strangerFrames: 20, strangerBytes: 16 * KB,
  /** A hidden page says something every 20 s, and phones slow that down. */
  silentMs: 90_000,
  /** On its way to the phone. One that is further behind is sooner back with a new connection. */
  backlog: 4 * KB * KB,
};

/** Hands the phone to the door. The answer sends it away again. `flooded` hears of one that sends without end. */
export function welcomePhone(ws: WebSocket, accept: AcceptRemotePipe, rules: typeof PHONE_RULES, flooded: () => void) {
  let admitted = false, count = 0, frames = 0, bytes = 0, from = performance.now(), heard = from;
  const pipe: RemotePipe = new RemotePipe({
    send: data => { if (ws.bufferedAmount > rules.backlog) pipe.close('slow'); else ws.send(data); },
    close: () => ws.close(ENDED, 'ended'),
  });
  const leave = (code: number, why: string) => { if (!pipe.closed) { ws.close(code, why); pipe.ended(why); } };
  const pulse = setInterval(guard('a silent phone', () => { if (performance.now() - heard > rules.silentMs) leave(SILENT, 'silent'); }), rules.silentMs / 3);
  pulse.unref();

  /** Everything it sends takes time from the service, also after it was sent away. Past the limit nothing more is read. */
  function tooMuch() {
    heard = performance.now();
    if (heard - from > rules.windowMs) { from = heard; count = 0; }
    if (++count <= rules.frames) return false;
    leave(FAST, 'fast'); ws.pause(); flooded(); return true;
  }
  function received(data: Buffer, binary: boolean) {
    if (tooMuch() || pipe.closed) return;
    if (!binary) { if (String(data) === 'ping') ws.send('pong'); else leave(FAST, 'text'); return; }
    if (!admitted) { frames++; bytes += data.length; }
    if (data.length > rules.bytes || bytes > rules.strangerBytes && !admitted) leave(BIG, 'big');
    else if (frames > rules.strangerFrames && !admitted) leave(FAST, 'fast');
    else pipe.received(new Uint8Array(data.buffer, data.byteOffset, data.length));
  }
  ws.on('message', guard('a message from a phone', received, () => pipe.close('error')));
  // The kind that belongs to the protocol. Browsers send none, and `ws` answers them by itself.
  for (const kind of ['ping', 'pong']) ws.on(kind, guard('a ping from a phone', tooMuch));
  ws.on('close', guard('the end of a phone’s connection', () => { clearInterval(pulse); pipe.ended('closed'); }));
  ws.send('{"t":"station","on":true,"local":true}');
  guard('a new phone', accept, () => pipe.close('error'))(pipe, 'local', () => { admitted = true; });
  return leave;
}
