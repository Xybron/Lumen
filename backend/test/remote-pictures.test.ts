import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { RemotePeers } from '../../frontend/src/lib/studio/remote-peer.js';
import { PhonePictures, pictureBitrates, PicturePace, PictureSender, scenesScale, type PictureName, type PicturePhone } from '../../frontend/src/lib/studio/remote-pictures.js';
import { multiviewCanvasSize } from '../../shared/multiview-layout.js';
import type { RemotePeerOrder } from '../../shared/remote-direct.js';
import { decodeRelayFrame, encodeRelayFrame, RelayFrame } from '../../shared/remote-link.js';

// What phones' pictures may cost, and the engine page's half of direct connections where time and failures matter.
// The real browsers are in remote-direct-browser.mjs.

const turn = () => new Promise(resolve => setImmediate(resolve));

test('phones give way step by step while the engine is slow, and get their pictures back one step at a time', () => {
  const pace = new PicturePace(), now = () => [pace.frames('program'), pace.frames('scenes'), pace.rest, pace.allows('program'), pace.allows('scenes')];
  const all = [undefined, undefined, null, true, true], half = [8, 4, null, true, true], noScenes = [8, 4, 'scenes', true, false], nothing = [8, 4, 'all', false, false];
  /** Seconds at this speed, with what phones get after each. */
  const run = (fps: number, seconds: number) => Array.from({ length: seconds }, () => { pace.read(fps); return now(); });
  assert.deepEqual(run(0, 10), Array(10).fill(all), 'Nothing was measured yet');
  assert.deepEqual([...run(30, 5), ...run(20, 1), ...run(30, 1), ...run(26, 1), ...run(27, 5)], Array(13).fill(all), 'One slow second, or 27, is nothing');
  assert.deepEqual(run(26, 8), [all, half, half, noScenes, noScenes, nothing, nothing, nothing]);
  assert.deepEqual([...run(28, 30), ...run(29, 14)], Array(44).fill(nothing), '28 is not good enough');
  assert.deepEqual(run(29, 1), [noScenes]); assert.deepEqual(run(30, 15).slice(-2), [noScenes, half]); assert.deepEqual(run(30, 15).slice(-2), [half, all]);
  // Slow again: the first time 15 seconds are still enough, after the second it takes a minute.
  run(10, 2); assert.deepEqual(now(), half); assert.deepEqual(run(30, 15).slice(-2), [half, all]);
  run(10, 2); assert.deepEqual(run(30, 59), Array(59).fill(half)); assert.deepEqual(run(30, 1), [all]);
  run(10, 4); assert.deepEqual(run(30, 60).slice(-2), [noScenes, half]); assert.deepEqual(run(30, 60).slice(-2), [half, all]);
  // Ten good minutes with everything on, and it starts fresh.
  run(30, 599); run(10, 2); assert.deepEqual(run(30, 59).at(-1), half); run(30, 1); assert.deepEqual(now(), all);
  run(30, 600); run(10, 2); assert.deepEqual(run(30, 15).slice(-2), [half, all]);
  assert.deepEqual(run(0, 2), [all, half], 'A computer that stands still for seconds counts no frame at all');
});

test('phones give way as well when the recording or the stream loses pictures while Program is still drawn', () => {
  const pace = new PicturePace(), run = (kept: number | null, seconds: number, fps = 30) => Array.from({ length: seconds }, () => { pace.read(fps, kept); return `${pace.frames('program') ?? 'all'} ${pace.rest ?? ''}`.trim(); });
  assert.deepEqual([...run(null, 10), ...run(1, 10), ...run(0.67, 10), ...run(0.6, 1), ...run(0.7, 1), ...run(0.6, 1), ...run(1, 1)], Array(34).fill('all'), 'Nothing is recorded, or nearly all of it, or one bad second');
  // What an encoder delivers comes in pieces of two seconds, so what a step changed shows only after some more.
  assert.deepEqual(run(0, 16), ['all', ...Array(6).fill('8'), ...Array(6).fill('8 scenes'), ...Array(3).fill('8 all')]);
  assert.deepEqual(run(0.79, 60).at(-1), '8 all', 'Not good enough yet'); assert.deepEqual(run(0.8, 15).slice(-2), ['8 all', '8 scenes']);
  assert.deepEqual(run(null, 15).slice(-2), ['8 scenes', '8'], 'The recording ended'); assert.deepEqual(run(1, 15).slice(-2), ['8', 'all']);
  assert.deepEqual(run(1, 5, 20), ['all', '8', '8', '8 scenes', '8 scenes'], 'A Program drawn too slowly counts at once, as ever');
});

test('the picture of all scenes needs one thread to encode however many there are, and phones can cut whole tiles out of it', () => {
  for (let scenes = 0; scenes <= 500; scenes++) {
    const { width, height } = multiviewCanvasSize(scenes), scale = scenesScale(scenes), [w, h] = [width, height].map(side => Math.floor(side / scale)), rows = height / 180;
    assert.ok(scale >= 1 && w * h <= 640 * 480 && w >= 64, `${scenes} scenes: ${w} × ${h}`); assert.deepEqual([w % 32, h % 2, h / rows * 16], [0, 0, w / 2 * 9], `${scenes} scenes: ${w} × ${h}`);
  }
  assert.deepEqual([0, 4, 5, 8, 12, 20].map(scenes => Math.floor(320 / scenesScale(scenes))), [320, 320, 288, 256, 208, 160]);
});

test('all phones together keep to one budget, smaller while a stream is live', () => {
  assert.deepEqual(pictureBitrates(0, 0, true), { inside: 1_000_000, outside: 350_000 });
  assert.deepEqual(pictureBitrates(12, 5, false), { inside: 1_000_000, outside: 350_000 });
  assert.deepEqual([pictureBitrates(16, 16, false), pictureBitrates(16, 16, true)], [{ inside: 750_000, outside: 125_000 }, { inside: 500_000, outside: 62_500 }]);
  for (let inside = 0; inside <= 16; inside++) for (const live of [true, false]) {
    const outside = 16 - inside, each = pictureBitrates(inside, outside, live);
    assert.ok(each.inside * inside <= (live ? 8e6 : 12e6) && each.outside * outside <= (live ? 1e6 : 2e6) && each.inside <= 1e6 && each.outside <= 35e4);
  }
});

/** Refuses a second change while one is on its way, as browsers do. */
class Sender {
  track: unknown = null; asked: string[] = []; parameters = { encodings: [{ active: false }] as RTCRtpEncodingParameters[], degradationPreference: undefined as string | undefined };
  private busy = false; error: Error | null = null;
  getParameters() { return structuredClone(this.parameters); }
  private async change(what: string, apply: () => void) {
    if (this.busy) throw new Error('two at once'); this.busy = true; this.asked.push(what);
    await turn(); this.busy = false; if (this.error) throw this.error; apply();
  }
  replaceTrack(track: { id: string }) { return this.change(track.id, () => { this.track = track; }); }
  setParameters(parameters: Sender['parameters']) { const [{ active, maxBitrate, maxFramerate }] = parameters.encodings; return this.change(active ? `${maxBitrate}/${maxFramerate ?? 'all'}` : 'off', () => { this.parameters = parameters; }); }
}
const settled = async () => { for (let i = 0; i < 12; i++) await turn(); };

test('a sender is asked one thing at a time, only the newest, and nothing twice', async () => {
  const sender = new Sender(), errors: unknown[] = []; let tracks = 0;
  const picture = new PictureSender('scenes', sender as never, () => ({ id: `track ${++tracks}` }) as never, error => { errors.push(error); });
  const on = (maxBitrate: number, maxFramerate?: number, scaleResolutionDownBy = 1) => ({ on: true, maxBitrate, maxFramerate, scaleResolutionDownBy }), off = { on: false, maxBitrate: 5, maxFramerate: undefined, scaleResolutionDownBy: 1 };
  picture.set(off); await settled(); assert.deepEqual(sender.asked, [], 'It starts off');
  for (const rate of [1, 2, 3]) picture.set(on(rate)); await settled();
  assert.deepEqual([sender.asked, sender.parameters.degradationPreference], [['track 1', '1/all', '3/all'], 'maintain-resolution']);
  picture.set(on(3)); picture.set(on(3, 4)); await settled(); assert.deepEqual(sender.asked.splice(0), ['track 1', '1/all', '3/all', '3/4']);
  picture.set(on(3, 4, 1.25)); await settled(); assert.deepEqual([sender.asked.splice(0), sender.parameters.encodings[0].scaleResolutionDownBy], [['3/4'], 1.25], 'Another size is a change too'); picture.set(on(3, 4)); await settled(); sender.asked.splice(0);
  picture.set(on(3)); picture.set(off); picture.set({ ...off, maxBitrate: 9 }); await settled(); picture.set(on(3)); await settled();
  assert.deepEqual([sender.asked.splice(0), tracks], [['3/all', 'off', 'track 2', '3/all'], 2], 'Asks for the capture again after it was off');
  // While the connection ends, nothing asks for a capture any more, or a picture nobody sees would be drawn for ever.
  picture.set(off); picture.set(on(8)); picture.stop(); await settled(); picture.set(on(9)); await settled(); assert.deepEqual([sender.asked.splice(0), tracks, errors], [['off'], 2, []]);
  const same = { id: 'track' }, last = new PictureSender('program', sender as never, () => same as never, error => { errors.push(error); });
  for (const wish of [on(1), off, on(1)]) { last.set(wish); await settled(); } last.set(on(2)); last.stop();
  await settled(); assert.deepEqual(sender.asked.splice(0), ['track', '1/all', 'off', '1/all', '2/all', 'off'], 'The same capture isn’t put on twice, and one that is on goes off');
  const [broken, closed] = [() => { throw new Error('no capture'); }, () => ({ id: 'track' }) as never].map(track => new PictureSender('program', sender as never, track, error => { errors.push(error); }));
  sender.error = new Error('closed'); closed.set(on(9)); broken.set(on(1)); await settled(); assert.deepEqual(errors.map(String), ['Error: no capture', 'Error: closed']);
});

test('a capture lives while a phone looks at it and ten seconds longer, and is released once', () => {
  const log: string[] = [], source = { rate: 30, live: false, kept: null as number | null, scenes: 4 }, streams = new Map<string, object>();
  const pictures = new PhonePictures({
    capture: output => { if (!streams.has(output)) { log.push(`+${output}`); streams.set(output, {}); } return { getVideoTracks: () => [streams.get(output)] } as never; },
    release: output => { log.push(`-${output}`); streams.delete(output); assert.equal(pictures.uses(output), false); }, fps: () => source.rate, live: () => source.live, kept: () => source.kept, scenes: () => source.scenes,
  });
  const phone = (inside = false): PicturePhone & { got: Map<PictureName, string> } => {
    const got = new Map<PictureName, string>();
    return { connected: true, inside, shown: { program: true, scenes: true }, got, pictures: (['program', 'scenes'] as const).map(name => ({ name, stop() {},
      set({ on, maxBitrate, maxFramerate }: { on: boolean; maxBitrate: number; maxFramerate?: number }) { if (on) pictures.track(name); got.set(name, on ? `${maxBitrate}/${maxFramerate ?? 'all'}` : 'off'); } }) as never) };
  };
  const a = phone(), b = phone(true); let time = 0;
  const at = (seconds: number, ...phones: PicturePhone[]) => { time = seconds * 1000; pictures.settle(phones, time); return log.splice(0); };
  a.connected = false; assert.deepEqual([at(0, a), a.got.get('program'), pictures.uses('multiview')], [[], 'off', false], 'Not before it is connected');
  a.connected = true; assert.deepEqual([at(1, a), pictures.uses('multiview'), pictures.uses('program')], [['+program-monitor', '+multiview'], true, false]);
  // One goes while another comes: the same capture goes on.
  assert.deepEqual([at(2, b), [...b.got.values()]], [[], ['1000000/all', '1000000/all']]);
  b.shown = { program: true, scenes: false }; assert.deepEqual([at(3, b), b.got.get('scenes'), at(11, b), at(12, b), at(13, b)], [[], 'off', [], ['-multiview'], []]);
  b.shown = { program: true, scenes: true }; assert.deepEqual([at(14, b), at(15), at(23), at(24), at(60)], [['+multiview'], [], [], ['-program-monitor', '-multiview'], []]);
  // A stream makes room, and pictures that are off cost nothing.
  source.live = true; const many = Array.from({ length: 8 }, () => phone(true)); a.shown = { program: true, scenes: false };
  at(61, a, ...many); assert.deepEqual([many[7].got.get('scenes'), a.got.get('program')], ['500000/all', '350000/all']);
  // An engine that is too slow is spared the drawing at once.
  source.rate = 20; const told = Array.from({ length: 6 }, (_, i) => [pictures.measure(), pictures.rest, at(62 + i, a), a.got.get('program')]);
  assert.deepEqual(told, [[false, null, [], '350000/all'], [false, null, [], '350000/8'], [false, null, [], '350000/8'], [true, 'scenes', ['-multiview'], '350000/8'], [false, 'scenes', [], '350000/8'], [true, 'all', ['-program-monitor'], 'off']]);
  source.rate = 30; for (let i = 0; i < 15; i++) pictures.measure(); assert.deepEqual([at(90, a, b), pictures.rest, b.got.get('scenes')], [['+program-monitor'], 'scenes', 'off']);
  pictures.close(); pictures.close(); assert.deepEqual(log, ['-program-monitor']);
});

/** The page's half with a scripted station and scripted connections. */
function page(t: TestContext) {
  let time = 0; const errors: unknown[][] = [], sockets: Socket[] = [], connections: Connection[] = [], captured: string[] = [], control = { fps: 30, capture: true, codecs: ['video/VP8', 'video/rtx', 'video/H264'], thrownAway: () => {} };
  class Channel { binaryType = 'blob'; bufferedAmount = 0; sent: Uint8Array[] = []; onopen!: () => void; onmessage!: (event: { data: unknown }) => void; onclose!: () => void; closed = false; send(bytes: Uint8Array) { this.sent.push(bytes); } close() { this.closed = true; } }
  class Connection {
    connectionState = 'new'; channel = new Channel(); senders: Sender[] = []; log: string[] = []; fail = ''; way = 'host'; readonly sctp = { transport: { iceTransport: { getSelectedCandidatePair: () => ({ local: { type: this.way } }) } } }; onconnectionstatechange!: () => void; onicecandidate!: (event: unknown) => void; ondatachannel!: (event: unknown) => void;
    constructor(readonly options: { iceServers: RTCIceServer[]; bundlePolicy?: string }) { if (options.iceServers.length) throw new Error('that address'); connections.push(this); }
    private async step(what: string) { this.log.push(what); await turn(); if (this.fail === what) throw new DOMException('v=0 with private things', 'OperationError'); }
    createDataChannel(name: string) { this.log.push(name); return this.channel; }
    addTransceiver() { const sender = new Sender(); this.senders.push(sender); return { sender, setCodecPreferences: (codecs: { mimeType: string }[]) => { this.log.push(codecs.map(codec => codec.mimeType).join()); } }; }
    async createOffer() { await this.step('offer'); return { sdp: `offer ${this.log.filter(each => each === 'offer').length}` }; }
    setLocalDescription() { return this.step('local'); } setRemoteDescription() { return this.step('answer'); } addIceCandidate() { return this.step('ice'); } restartIce() { this.log.push('restart'); }
    close() { this.log.push('closed'); if (this.fail === 'closed') throw new Error('no'); queueMicrotask(() => this.channel.onclose()); }
    become(state: string) { this.connectionState = state; this.onconnectionstatechange(); }
  }
  class Socket {
    static OPEN = 1; readyState = 0; said: Record<string, unknown>[] = []; frames: { kind: number; phone: number; payload: Uint8Array }[] = []; onopen!: () => void; onmessage!: (event: { data: unknown }) => void; onclose: ((event: { code: number }) => void) | null = null;
    constructor(readonly url: string) { sockets.push(this); }
    send(data: string | Uint8Array) { assert.equal(this.readyState, 1); if (typeof data === 'string') this.said.push(JSON.parse(data)); else this.frames.push(decodeRelayFrame(data)!); }
    open() { this.readyState = 1; this.onopen(); } drop(code = 1006) { this.readyState = 3; this.onclose?.({ code }); } close() { this.readyState = 3; queueMicrotask(() => this.onclose?.({ code: 1005 })); }
    order(order: RemotePeerOrder) { this.onmessage({ data: JSON.stringify(order) }); } frame(kind: 1 | 2 | 3, phone: number, payload?: Uint8Array) { this.onmessage({ data: encodeRelayFrame(kind, phone, payload).buffer }); }
  }
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] }); t.mock.method(performance, 'now', () => time); t.mock.method(console, 'error', (...values: unknown[]) => { errors.push(values); });
  const fakes = { window: globalThis, location: { protocol: 'http:', host: 'station' }, WebSocket: Socket, RTCPeerConnection: Connection, FinalizationRegistry: class { constructor(gone: () => void) { control.thrownAway = gone; } register() {} }, RTCRtpSender: { getCapabilities: () => ({ codecs: control.codecs.map(mimeType => ({ mimeType })) }) } };
  const before = Object.keys(fakes).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name, value] of Object.entries(fakes)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  const start = () => new RemotePeers({ capture: output => { if (!control.capture) throw new Error('no capture'); captured.push(`+${output}`); return { getVideoTracks: () => [{ id: output }] } as never; }, release: output => { captured.push(`-${output}`); }, fps: () => control.fps, live: () => false, kept: () => null, scenes: () => 2 });
  t.after(() => { for (const [name, descriptor] of before) if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete (globalThis as Record<string, unknown>)[name]; });
  const tick = async (seconds = 1) => { for (let i = 0; i < seconds; i++) { time += 1000; t.mock.timers.tick(1000); await settled(); } };
  const open = async (socket: Socket, phone: number, change: Partial<Extract<RemotePeerOrder, { t: 'open' }>> = {}) => { socket.order({ t: 'open', phone, tiles: true, pictures: { program: true, scenes: true }, ice: [], ...change }); await settled(); return connections.at(-1)!; };
  /** A fifth of a second: what changed meanwhile reaches the pictures. */
  const beat = async () => { t.mock.timers.tick(200); await settled(); };
  return { sockets, connections, captured, control, errors, start, tick, beat, open, later: (ms: number) => { time += ms; } };
}
const offers = (socket: { said: Record<string, unknown>[] }, phone: number) => socket.said.filter(message => message.t === 'offer' && message.phone === phone).map(message => `${message.u} ${message.sdp}${message.full ? ' full' : ''}`);
const ended = (socket: { frames: { kind: number; phone: number }[] }) => socket.frames.filter(frame => frame.kind === RelayFrame.CLOSE).map(frame => frame.phone);

test('the engine page offers, restarts and ends connections in the right order', async t => {
  const it = page(t), peers = it.start(), [socket] = it.sockets; assert.equal(socket.url, 'ws://station/studio/remote'); socket.open();
  const first = await it.open(socket, 1), only = 'video/VP8,video/rtx'; assert.deepEqual([first.log, offers(socket, 1)], [['lumen', only, only, 'offer', 'local'], ['1 offer 1']]);
  assert.deepEqual([first.options, first.channel.binaryType], [{ iceServers: [], bundlePolicy: 'max-bundle' }, 'arraybuffer']);
  // A restart while an offer waits for its answer: only the newest counts, and an older answer is too late.
  socket.order({ t: 'restart', phone: 1 }); socket.order({ t: 'restart', phone: 1 }); await settled(); assert.deepEqual(offers(socket, 1), ['1 offer 1', '3 offer 3']);
  socket.order({ t: 'restart', phone: 1 }); await turn(); socket.order({ t: 'restart', phone: 1 }); await settled(); assert.deepEqual([offers(socket, 1).slice(2), first.log.filter(each => each === 'restart').length], [['5 offer 5'], 4]);
  socket.order({ t: 'answer', phone: 1, u: 1, sdp: 'x' }); await settled(); assert.ok(!first.log.includes('answer'));
  first.fail = 'ice'; socket.order({ t: 'answer', phone: 1, u: 5, sdp: 'x' }); socket.order({ t: 'ice', phone: 1, candidate: { candidate: 'x' } }); await settled();
  assert.deepEqual([first.log.at(-2), it.captured, ended(socket)], ['answer', [], []], 'An address that doesn’t fit is no reason to end');
  first.become('connected'); await settled(); assert.deepEqual([it.captured.sort(), peers.uses('multiview'), first.senders.map(sender => sender.asked.at(-1))], [['+multiview', '+program-monitor'], true, ['350000/all', '350000/all']]);
  first.become('disconnected'); await it.tick(60); assert.equal(first.log.includes('closed'), false, 'Disconnected means nothing');
  // Failed: 30 seconds to come back, counted again from each new try. Its pictures stop meanwhile.
  first.become('failed'); await it.tick(9); assert.equal(it.captured.length, 2); await it.tick(11);
  assert.deepEqual([first.senders.map(sender => sender.asked.at(-1)), it.captured.splice(0).sort()], [['off', 'off'], ['+multiview', '+program-monitor', '-multiview', '-program-monitor']]); socket.order({ t: 'restart', phone: 1 }); await it.tick(29); assert.deepEqual(ended(socket), []);
  await it.tick(4); assert.deepEqual([ended(socket), first.log.at(-1), it.captured], [[1], 'closed', []]);
  // One that was never answered goes the same way.
  await it.open(socket, 2); await it.tick(31); assert.deepEqual(ended(socket), [1, 2]);
  peers.close(); assert.equal(socket.readyState, 3); await it.tick(10); assert.equal(it.sockets.length, 1);
});

test('eight phones have pictures, and a place that comes free goes to the one that waited longest', async t => {
  const it = page(t), peers = it.start(), [socket] = it.sockets; socket.open();
  for (let phone = 1; phone <= 11; phone++) await it.open(socket, phone, { tiles: phone !== 1 });
  assert.deepEqual(it.connections.map(connection => connection.senders.length), [1, 2, 2, 2, 2, 2, 2, 2, 0, 0, 0]);
  assert.deepEqual([offers(socket, 8), offers(socket, 9)], [['1 offer 1'], ['1 offer 1 full']]);
  assert.deepEqual(socket.said.filter(message => message.t === 'offer' && [1, 2, 9].includes(message.phone as number)).map(message => message.pictures), [{ program: true, scenes: false }, { program: true, scenes: true }, { program: false, scenes: false }]);
  socket.frame(RelayFrame.CLOSE, 10); socket.frame(RelayFrame.CLOSE, 3); await it.open(socket, 12); await it.tick(3);
  assert.deepEqual([offers(socket, 9), offers(socket, 11), offers(socket, 12), it.connections.map(connection => connection.senders.length)], [['1 offer 1 full', '2 offer 2'], ['1 offer 1 full'], ['1 offer 1 full'], [1, 2, 2, 2, 2, 2, 2, 2, 2, 0, 0, 0]]);
  assert.deepEqual(ended(socket), [], 'The station knows about what it ended');
  it.connections[4].channel.onclose(); assert.deepEqual(ended(socket), [5], 'but not that a phone closed its side');
  it.connections[0].become('connected'); await it.beat(); peers.close(); await it.tick(12); assert.deepEqual([it.captured, it.connections.every(connection => connection.log.at(-1) === 'closed')], [['+program-monitor', '-program-monitor'], true]);
});

test('however often a phone changes its mind, everyone’s pictures change five times a second at most', async t => {
  const it = page(t); it.start(); const [socket] = it.sockets; socket.open(); for (let phone = 1; phone <= 8; phone++) (await it.open(socket, phone)).become('connected'); await it.beat();
  const senders = it.connections.flatMap(connection => connection.senders), last = () => [...new Set(senders.map(sender => sender.asked.at(-1)))]; for (const sender of senders) sender.asked.length = 0;
  // The first change counts at once, and the newest wins in the end.
  await it.beat(); socket.order({ t: 'inside', phone: 1, inside: true }); await settled(); assert.deepEqual(last(), ['1000000/all', '142857/all']);
  for (let i = 0; i < 60; i++) { t.mock.timers.tick(16); socket.order({ t: 'inside', phone: 1, inside: i % 2 === 0 }); await settled(); }
  await it.beat(); assert.deepEqual(last(), ['125000/all']); assert.ok(senders.every(sender => sender.asked.length <= 7), String(senders[0].asked.length));
});

test('a phone that says it is inside the building only gets more when it reaches this computer at its own address', async t => {
  const it = page(t); it.start(); const [socket] = it.sockets; socket.open(); const phone = await it.open(socket, 1); phone.become('connected');
  const given = async (way: string) => { phone.way = way; await it.tick(); return phone.senders[0].asked.at(-1); };
  assert.equal(await given('host'), '350000/all', 'It has to say so'); socket.order({ t: 'inside', phone: 1, inside: true });
  // Through a router, or a server on the internet: anyone could say it, and take what a live stream needs.
  assert.deepEqual([await given('prflx'), await given('host'), await given('relay'), await given('srflx')], ['350000/all', '1000000/all', '350000/all', '350000/all']);
});

test('pictures go off at once when phones leave, and their connections close later and one at a time', async t => {
  const it = page(t); it.start(); const [socket] = it.sockets, all = Array.from({ length: 9 }, (_, i) => i + 1); socket.open(); for (const phone of all) (await it.open(socket, phone)).become('connected'); await it.beat();
  // Everyone leaves in the same moment, as when a link is turned off. A browser that closes an encoder at work holds Program up.
  for (const phone of all) socket.frame(RelayFrame.CLOSE, phone); assert.deepEqual(it.connections.map(({ channel }) => [channel.closed, channel.onmessage]), all.map(() => [true, null]), 'Nothing is heard from them any more');
  await settled(); assert.deepEqual(it.connections.map(({ senders }) => senders.map(sender => sender.asked.at(-1))), [...Array(8).fill(['off', 'off']), []], 'The ninth isn’t given a place while it leaves too');
  it.connections[0].fail = 'closed'; const closed = []; for (const ms of [0, 1999, 1, 49, 1, 50]) { t.mock.timers.tick(ms); await settled(); closed.push(it.connections.filter(({ log }) => log.at(-1) === 'closed').length); }
  assert.deepEqual(closed, [0, 0, 1, 1, 2, 3]);
  // One that leaves while its first offer is made: nobody looks for its addresses any more.
  socket.order({ t: 'open', phone: 10, tiles: true, pictures: { program: true, scenes: true }, ice: [] }); socket.frame(RelayFrame.CLOSE, 10); await settled(); assert.equal(it.connections.at(-1)!.log.at(-1), 'offer');
});

test('what goes wrong with one phone never reaches the page or another phone', async t => {
  const it = page(t); it.start(); const [socket] = it.sockets; socket.open(); const steady = await it.open(socket, 1); steady.become('connected'); await settled();
  await it.open(socket, 2, { ice: [{ urls: 'stun:bad' }] }); assert.deepEqual([ended(socket), it.connections.length], [[2], 1], 'A connection that can’t even be made');
  for (const [phone, step] of [[3, 'offer'], [4, 'local'], [5, 'answer']] as const) { socket.order({ t: 'open', phone, tiles: true, pictures: { program: true, scenes: true }, ice: [] }); it.connections.at(-1)!.fail = step; await settled(); socket.order({ t: 'answer', phone, u: 1, sdp: 'x' }); await settled(); }
  const sender = await it.open(socket, 6); sender.senders[1].error = new Error('no'); sender.become('connected'); await it.beat();
  const channel = await it.open(socket, 7); channel.channel.send = () => { throw new DOMException('full', 'OperationError'); }; socket.frame(RelayFrame.DATA, 7, Uint8Array.of(1)); await settled();
  const stuck = await it.open(socket, 8); stuck.channel.bufferedAmount = 5e6; socket.frame(RelayFrame.DATA, 8, Uint8Array.of(1));
  assert.deepEqual([ended(socket), stuck.channel.sent], [[2, 3, 4, 5, 6, 7, 8], []]);
  // From the phone: anything but bytes, too long, or more than 600 messages in 10 seconds. Nothing of it is passed on.
  for (const [phone, data] of [[9, 'text'], [10, new ArrayBuffer(65537)]] as const) { const { channel } = await it.open(socket, phone); channel.onopen(); channel.onmessage({ data }); }
  const own = await it.open(socket, 12); own.ondatachannel({ channel: {} }); assert.deepEqual(ended(socket).at(-1), 12, 'Nobody counts what comes through a channel the phone made itself');
  const busy = await it.open(socket, 11); busy.channel.onopen(); const say = (count: number) => { for (let i = 0; i < count; i++) busy.channel.onmessage({ data: new ArrayBuffer(65536) }); };
  say(600); it.later(10_000); say(600); assert.deepEqual(ended(socket).slice(-3), [9, 10, 12]); it.later(9999); say(1); assert.deepEqual(ended(socket).at(-1), 11);
  assert.deepEqual([9, 10, 11].map(phone => socket.frames.filter(frame => frame.phone === phone && frame.kind === RelayFrame.DATA).length), [0, 0, 1200]);
  for (const noise of ['{', '{"t":"show","phone":99}', new Uint8Array(3).buffer]) socket.onmessage({ data: noise });
  steady.channel.onopen(); steady.channel.onmessage({ data: Uint8Array.of(5).buffer }); socket.frame(RelayFrame.DATA, 1, Uint8Array.of(6)); await settled();
  assert.deepEqual([[...socket.frames.at(-1)!.payload], steady.channel.sent.map(bytes => [...bytes]), steady.log.includes('closed')], [[5], [[6]], false]);
  assert.ok(it.errors.length >= 7 && !it.errors.flat().some(value => String(value).includes('private')), 'Each error is noted, without the browser’s words');
});

test('phones that start over and over never use up the connections the browser allows this page', async t => {
  const it = page(t); it.start(); const [socket] = it.sockets; socket.open();
  for (let phone = 1; phone <= 260; phone++) { socket.order({ t: 'open', phone, tiles: true, pictures: { program: true, scenes: true }, ice: [] }); socket.frame(RelayFrame.CLOSE, phone); }
  assert.deepEqual([it.connections.length, ended(socket)], [250, Array.from({ length: 10 }, (_, i) => 251 + i)], 'The browser counts closed ones too, and refuses the 500th');
  it.control.thrownAway(); await it.open(socket, 261); await it.open(socket, 262); assert.deepEqual([it.connections.length, offers(socket, 261), ended(socket).at(-1)], [251, ['1 offer 1'], 262]);
});

test('without the station every connection ends, and the page comes back unless a newer one took over', async t => {
  const it = page(t), peers = it.start(); it.sockets[0].open(); const phone = await it.open(it.sockets[0], 1); phone.become('connected'); await settled();
  it.control.fps = 20; await it.tick(5); assert.deepEqual(it.sockets[0].said.filter(message => message.t === 'rest'), [{ t: 'rest', rest: 'scenes' }]);
  it.sockets[0].drop(); assert.deepEqual([phone.channel.closed, peers.diagnostic], [true, { phones: 0, withPictures: 0, rest: 'scenes', station: false }]);
  const waits: number[] = []; for (let i = 1; i < 8; i++) { let waited = 0; while (it.sockets.length === i) { t.mock.timers.tick(250); waited += 250; } waits.push(waited); it.sockets[i].drop(); }
  assert.deepEqual(waits, [250, 500, 1000, 2000, 4000, 5000, 5000]);
  t.mock.timers.tick(5000); it.sockets.at(-1)!.open(); assert.deepEqual(it.sockets.at(-1)!.said, [{ t: 'rest', rest: peers.diagnostic.rest }], 'The station hears again what phones don’t get');
  it.sockets.at(-1)!.drop(); t.mock.timers.tick(250); it.sockets.at(-1)!.open(); const count = it.sockets.length; assert.equal(count, 10, 'It was there, so it waits no longer than the first time'); it.sockets.at(-1)!.drop(4001); t.mock.timers.tick(20_000); assert.equal(it.sockets.length, count); peers.close();
  // One that closes while it waits to come back.
  const waiting = it.start(); it.sockets.at(-1)!.drop(); waiting.close(); t.mock.timers.tick(20_000); assert.equal(it.sockets.length, count + 1);
  it.control.codecs = ['video/H264']; it.start(); assert.deepEqual([it.sockets.length, String(it.errors.at(-1))], [count + 1, '[remote] This browser can’t send VP8, so phones can’t connect directly.']);
});
