import test from 'node:test';
import assert from 'node:assert/strict';
import { RemoteFrames } from '../src/remote/frames.js';
import { acceptAsStation, connectAsPhone, createStationKey, decodeRelayFrame, encodeRelayFrame, openStationKey, RelayFrame, RemotePipe } from '../../shared/remote-link.js';

const bytes = (...values: number[]) => Uint8Array.from(values);
function socket() {
  const sent: { kind: number; phone: number; payload: number[] }[] = [], opened: { phone: number; pipe: RemotePipe }[] = [];
  let waiting = 0;
  const frames = new RemoteFrames({
    send: frame => { const f = decodeRelayFrame(frame)!; sent.push({ kind: f.kind, phone: f.phone, payload: [...f.payload] }); },
    waiting: () => waiting, onopen: (pipe, phone) => opened.push({ phone, pipe }),
  });
  return { frames, sent, opened, slow: (value: number) => { waiting = value; } };
}
const read = (pipe: RemotePipe) => { const got: number[][] = [], ends: string[] = []; pipe.read(b => got.push([...b]), reason => ends.push(reason)); return { got, ends }; };

test('one socket carries many phones, each with its own pipe', () => {
  const { frames, sent, opened } = socket();
  frames.received(encodeRelayFrame(RelayFrame.OPEN, 7)); frames.received(encodeRelayFrame(RelayFrame.OPEN, 4_000_000_000));
  const [a, b] = opened.map(o => read(o.pipe));
  frames.received(encodeRelayFrame(RelayFrame.DATA, 4_000_000_000, bytes(2))); frames.received(encodeRelayFrame(RelayFrame.DATA, 7, bytes(1)));
  opened[1].pipe.send(bytes(9, 9));
  assert.deepEqual([a.got, b.got], [[[1]], [[2]]]);
  assert.deepEqual(sent, [{ kind: RelayFrame.DATA, phone: 4_000_000_000, payload: [9, 9] }]);
  // One phone leaves, the other stays.
  frames.received(encodeRelayFrame(RelayFrame.CLOSE, 7));
  assert.deepEqual([a.ends, b.ends, frames.size], [['closed'], [], 1]);
  // Data that was already on its way, unknown numbers and nonsense change nothing.
  for (const frame of [encodeRelayFrame(RelayFrame.DATA, 7, bytes(1)), encodeRelayFrame(RelayFrame.CLOSE, 99), bytes(), bytes(1, 0, 0), bytes(9, 0, 0, 0, 1)]) frames.received(frame);
  assert.deepEqual([a.got.length, frames.size], [1, 1]);
});

test('closing a pipe tells the other side once, and a number can be used again', () => {
  const { frames, sent, opened } = socket();
  frames.received(encodeRelayFrame(RelayFrame.OPEN, 1));
  const first = read(opened[0].pipe);
  opened[0].pipe.close('ended'); opened[0].pipe.close('ended');
  assert.deepEqual([sent, frames.size, first.ends], [[{ kind: RelayFrame.CLOSE, phone: 1, payload: [] }], 0, ['ended']]);
  frames.received(encodeRelayFrame(RelayFrame.OPEN, 1));
  // The same number opening twice is a new phone. The old pipe ends and says nothing about the new one.
  frames.received(encodeRelayFrame(RelayFrame.OPEN, 1));
  assert.deepEqual([opened.length, opened[1].pipe.closed, opened[2].pipe.closed, frames.size, sent.length], [3, true, false, 1, 1]);
  opened[1].pipe.close(); opened[1].pipe.send(bytes(1));
  assert.deepEqual([frames.size, sent.length], [1, 1]);
});

test('too many phones, or a socket that is stuck, never fill the memory', () => {
  const { frames, sent, opened, slow } = socket();
  for (let phone = 1; phone <= 70; phone++) frames.received(encodeRelayFrame(RelayFrame.OPEN, phone));
  assert.deepEqual([opened.length, frames.size, sent.length, sent[0].kind], [64, 64, 6, RelayFrame.CLOSE]);
  slow(5 * 1024 * 1024);
  const ends = read(opened[0].pipe).ends;
  opened[0].pipe.send(bytes(1));
  assert.deepEqual([ends, sent.at(-1), frames.size], [['slow'], { kind: RelayFrame.CLOSE, phone: 1, payload: [] }, 63]);
});

test('when the socket goes, every pipe ends and nothing more is sent', () => {
  const { frames, sent, opened } = socket();
  frames.received(encodeRelayFrame(RelayFrame.OPEN, 1)); frames.received(encodeRelayFrame(RelayFrame.OPEN, 2));
  const both = opened.map(o => read(o.pipe));
  frames.ended('station left'); frames.ended();
  for (const o of opened) { o.pipe.send(bytes(1)); o.pipe.close(); }
  frames.received(encodeRelayFrame(RelayFrame.OPEN, 3));
  assert.deepEqual([both.map(b => b.ends), sent, opened.length, frames.size], [[['station left'], ['station left']], [], 2, 0]);
});

test('an error with one phone ends that phone’s connection and no other', t => {
  const logged = t.mock.method(console, 'error', () => {}), { frames, sent, opened } = socket(), fail = () => { throw new Error('Broken reader'); };
  for (const phone of [1, 2, 3]) frames.received(encodeRelayFrame(RelayFrame.OPEN, phone));
  opened[0].pipe.read(fail, fail); opened[1].pipe.read(() => {}, fail);
  const third = read(opened[2].pipe);
  frames.received(encodeRelayFrame(RelayFrame.DATA, 1, bytes(1)));
  assert.deepEqual([opened[0].pipe.closed, frames.size, sent], [true, 2, [{ kind: RelayFrame.CLOSE, phone: 1, payload: [] }]]);
  frames.received(encodeRelayFrame(RelayFrame.DATA, 3, bytes(3)));
  frames.ended('station left');
  assert.deepEqual([third.got, third.ends, logged.mock.callCount()], [[[3]], ['station left'], 2]);
});

test('a phone and a station talk privately through frames', async () => {
  const key = await openStationKey(await createStationKey());
  let toPhone: (frame: Uint8Array) => void = () => {};
  const station = new Promise<unknown>(resolve => {
    const frames = new RemoteFrames({ send: frame => toPhone(frame), waiting: () => 0, onopen: async pipe => { const channel = await acceptAsStation(pipe, { key }); channel.listen(message => { resolve(message); void channel.send({ t: 'pong' }); }); } });
    const phone = new RemotePipe({ send: b => frames.received(encodeRelayFrame(RelayFrame.DATA, 5, b)), close: () => frames.received(encodeRelayFrame(RelayFrame.CLOSE, 5)) });
    toPhone = frame => { const f = decodeRelayFrame(frame)!; if (f.kind === RelayFrame.DATA) phone.received(f.payload.slice()); };
    frames.received(encodeRelayFrame(RelayFrame.OPEN, 5));
    void connectAsPhone(phone, { station: key.id }).then(channel => { channel.listen(message => { answered(message); }); void channel.send({ t: 'ping', at: 1 }); });
  });
  let answered: (message: unknown) => void = () => {};
  const answer = new Promise<unknown>(resolve => { answered = resolve; });
  assert.deepEqual([await station, await answer], [{ t: 'ping', at: 1 }, { t: 'pong' }]);
});
