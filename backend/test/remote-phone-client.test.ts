import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { PhoneMessage, RemoteAction, RemotePath, StationMessage } from '../../shared/remote-control.js';
import { acceptAsStation, createStationKey, openStationKey, RemotePipe, type StationKey } from '../../shared/remote-link.js';
import { Attempts, type Via } from '../../frontend/src/remote/lib/attempts.js';
import { StationTime } from '../../frontend/src/remote/lib/clock.js';
import { Direct, type Around } from '../../frontend/src/remote/lib/direct.js';
import { Door, type Said } from '../../frontend/src/remote/lib/door.js';
import { Health } from '../../frontend/src/remote/lib/health.js';
import { readCandidate, staysInside } from '../../frontend/src/remote/lib/inside.js';
import { Internet } from '../../frontend/src/remote/lib/internet.js';
import { Lanes } from '../../frontend/src/remote/lib/lanes.js';
import type { Line } from '../../frontend/src/remote/lib/line.js';
import { Meter } from '../../frontend/src/remote/lib/meter.js';
import { PictureWatch, Stillness } from '../../frontend/src/remote/lib/picture-watch.js';
import type { Pictures } from '../../frontend/src/remote/lib/pictures.js';
import { Questions } from '../../frontend/src/remote/lib/questions.js';
import { Sections } from '../../frontend/src/remote/lib/sections.js';
import { Sockets } from '../../frontend/src/remote/lib/sockets.js';
import { Taps } from '../../frontend/src/remote/lib/taps.js';
import { TIMES } from '../../frontend/src/remote/lib/times.js';
import { Visit } from '../../frontend/src/remote/lib/visit.js';
import type { RemoteOutcome, RemoteStage } from '../../frontend/src/remote/types.js';

// The decisions behind the phone page: everything that depends on time and on what the station says.
// remote-phone-connection-browser.mjs has the rest, in real browsers.

const START = 1_000_000;
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START }));
afterEach(() => { mock.timers.reset(); mock.restoreAll(); });
/** In small steps, because a mocked timer sees the time at the end of its step. */
const pass = (ms: number) => { for (let left = ms; left > 0; left -= 50) mock.timers.tick(Math.min(left, 50)); };
const soon = () => new Promise(done => setImmediate(done));
/** A line that keeps what was sent on it. */
function fakeLine(path: RemotePath, ended: (line: Line) => void = () => {}) {
  const line = { path, sent: [] as PhoneMessage[], closed: false, send(message: PhoneMessage) { if (!line.closed) line.sent.push(message); }, async end(message: PhoneMessage) { line.send(message); line.close(); }, close() { if (!line.closed) { line.closed = true; ended(line); } } };
  return line;
}
type FakeLine = ReturnType<typeof fakeLine>;
const only = <T extends PhoneMessage['t']>(line: FakeLine, t: T) => line.sent.filter((message): message is Extract<PhoneMessage, { t: T }> => message.t === t);

// ── The station's clock ─────────────────────────────────────────────────────
test('the station’s time comes from the shortest way there and back', () => {
  const time = new StationTime(); time.start();
  assert.equal(time.welcome(50_000), false, 'a station this phone never heard is a new one');
  assert.equal(time.known, false, 'a welcome alone says too little about the time');
  const at = Date.now(); pass(400); time.pong(at, 50_200);
  assert.equal(time.known, true); assert.equal(time.tap(), 50_400);
  const second = Date.now(); pass(100); time.pong(second, 50_450);
  assert.equal(time.tap(), 50_500, 'the shorter one counts');
  const third = Date.now(); pass(900); time.pong(third, 99_999);
  assert.equal(time.tap(), 51_400, 'a longer one changes nothing');
});
test('an answer from before the phone slept, or one that took too long, says nothing about the time', () => {
  const time = new StationTime(), before = Date.now(); pass(200); time.start(); time.pong(before, 50_000);
  assert.equal(time.known, false);
  const at = Date.now(); pass(3100); time.pong(at, 50_000);
  assert.equal(time.known, false);
});
test('the time of taps always rises, and starts again only with another run of the station', () => {
  const time = new StationTime(); time.start(); time.welcome(80_000); time.pong(Date.now(), 80_000);
  assert.deepEqual([time.tap(), time.tap(), time.tap()], [80_000, 80_001, 80_002]);
  pass(1000); assert.equal(time.welcome(81_100), true, 'the same run'); time.start(true);
  assert.equal(time.known, true, 'what was learned stays good while a second connection comes in');
  mock.timers.setTime(START - 60_000); time.start(); time.pong(Date.now(), 80_000);
  assert.equal(time.tap(), 80_003, 'also when the phone’s own clock was set back');
  assert.equal(time.welcome(5_000), false, 'started again'); assert.equal(time.known, false);
  time.pong(Date.now(), 5_000); assert.equal(time.tap(), 5_000);
});

// ── What the station shows ──────────────────────────────────────────────────
test('a section is replaced by a newer count, or by anything from another start of the station', () => {
  const sections = new Sections(), state = (set: Record<string, [string, unknown]>, drop: string[] = []) => sections.apply({ t: 'state', n: 1, drop, set: Object.fromEntries(Object.entries(set).map(([name, [v, d]]) => [name, { v, d }])) });
  assert.equal(state({ program: ['a.9', 'nine'], audio: ['a.1', 'one'] }), true);
  const before = sections.values;
  assert.equal(state({ program: ['a.9', 'again'] }), false); assert.equal(state({ program: ['a.8', 'old'] }), false);
  assert.equal(sections.values, before, 'nothing new, nothing to draw');
  assert.equal(state({ program: ['a.10', 'ten'] }), true); assert.notEqual(sections.values, before);
  assert.equal(state({ program: ['b.1', 'restarted'] }, ['audio', 'never there']), true);
  assert.deepEqual(sections.values, { program: 'restarted' }); assert.deepEqual(sections.have(), { program: 'b.1' });
  assert.equal(state({}), false); sections.clear(); assert.deepEqual([sections.values, sections.have()], [{}, {}], 'someone who comes in again has nothing');
});

// ── What people are told ────────────────────────────────────────────────────
test('a break says nothing for 1.5 seconds, and after 20 that nobody should wait', () => {
  const seen: string[] = [], health = new Health(TIMES, () => seen.push(health.connection));
  health.set(true); assert.equal(health.connection, 'on');
  health.set(false); assert.equal(health.connection, 'quiet');
  pass(1450); assert.equal(health.connection, 'quiet'); pass(100); assert.equal(health.connection, 'reconnecting');
  pass(18_400); assert.equal(health.connection, 'reconnecting'); pass(100); assert.equal(health.connection, 'lost');
  health.break(); assert.equal(health.connection, 'quiet', 'someone came back, so it counts from now');
  health.rest(); pass(60_000); assert.equal(health.connection, 'quiet', 'nobody looks, so there is nobody to tell');
  health.set(true); assert.deepEqual(seen, ['on', 'quiet', 'reconnecting', 'lost', 'quiet', 'on']);
});
test('the internet counts as down after 3 seconds, and the meter falls by itself', () => {
  const internet = new Internet(3000, () => {}), meter = new Meter(() => {});
  internet.set(false); pass(2900); internet.set(false); assert.equal(internet.on, true); pass(150); assert.equal(internet.on, false);
  internet.set(true); assert.equal(internet.on, true); internet.set(false); pass(500); internet.set(true); pass(5000); assert.equal(internet.on, true);
  meter.set(.4); pass(900); meter.set(.5); pass(900); assert.equal(meter.level, .5); pass(150); assert.equal(meter.level, 0);
});

// ── Taps ────────────────────────────────────────────────────────────────────
function tapping() {
  const relay = fakeLine('internet'), direct = fakeLine('direct'), calls: string[] = [];
  const state = { line: relay as FakeLine | null, others: [] as FakeLine[], clock: 0 };
  const taps = new Taps({ line: () => state.line, other: than => state.others.find(line => !than.has(line)) ?? null, time: () => ++state.clock, slow: () => calls.push('slow'), late: () => calls.push('late') }, TIMES);
  const done = (id: string, more: Partial<Extract<StationMessage, { t: 'done'; ok: false }>> | null = null) => taps.done((more ? { t: 'done', id, ok: false, why: 'changed', message: '', ...more } : { t: 'done', id, ok: true }) as Extract<StationMessage, { t: 'done' }>);
  return { relay, direct, calls, state, taps, done };
}
const cut = (scene: string): RemoteAction => ({ do: 'take', scene, how: 'cut', saw: 'run' });
const hide: RemoteAction = { do: 'hide', channel: 'c', hidden: true };
test('a tap is refused at once while nothing works, and nothing is sent later', async () => {
  const { state, taps, relay } = tapping(); state.line = null;
  assert.deepEqual(await taps.act(cut('a')), { ok: false, why: 'offline', message: 'This phone isn’t connected.' });
  taps.moved(relay); pass(20_000); assert.equal(relay.sent.length, 0);
});
test('a tap without an answer goes out once more on another connection, as the same tap', async () => {
  const { relay, direct, state, taps, calls, done } = tapping(); state.others = [relay, direct];
  const outcome = taps.act(cut('a')); pass(850); assert.deepEqual([relay.sent.length, direct.sent.length], [1, 0]);
  pass(100); assert.deepEqual(direct.sent, relay.sent); assert.deepEqual(relay.sent[0], { t: 'do', id: 't1', at: 1, action: cut('a') }); assert.deepEqual(calls, ['slow']);
  done('t1'); done('t1', {}); assert.deepEqual(await outcome, { ok: true }, 'the first answer counts');
  taps.moved(fakeLine('internet', () => {})); taps.moved(direct); pass(10_000); taps.back(); assert.deepEqual([relay.sent.length, direct.sent.length, calls.length], [1, 1, 1], 'and nothing is sent any more');
});
test('an older tap is never sent again once a newer one for the same thing went out', () => {
  const { relay, direct, state, taps } = tapping(); state.others = [direct];
  void taps.act(cut('a')); pass(300); void taps.act(cut('b')); void taps.act(hide); pass(700);
  assert.deepEqual(only(direct, 'do').map(({ id }) => id), [], 'a is not the newest take any more');
  pass(300); assert.deepEqual(only(direct, 'do').map(({ id }) => id), ['t2', 't3']);
  assert.deepEqual(only(relay, 'do').map(({ at }) => at), [1, 2, 3]);
});
test('when connections change, what still waits goes along, in order and only once', () => {
  const { relay, direct, taps } = tapping();
  void taps.act(cut('a')); void taps.act(cut('b')); void taps.act(hide); taps.moved(direct); taps.moved(direct); taps.moved(relay);
  assert.deepEqual(only(direct, 'do').map(({ id }) => id), ['t2', 't3']); assert.equal(relay.sent.length, 3);
});
test('after 5 seconds nobody knows, and the station says it later', async () => {
  const { relay, direct, state, taps, calls, done } = tapping();
  const waiting = taps.act(cut('a')); pass(5050); const outcome = await waiting;
  assert.ok(!outcome.ok && outcome.why === 'unknown'); state.line = null;
  pass(1000); state.line = direct; taps.back(); assert.equal(direct.sent.length, 0, 'not before the station would refuse to run it');
  taps.moved(direct); assert.equal(direct.sent.length, 0);
  pass(2000); assert.deepEqual(direct.sent, [{ t: 'do', id: 't1', at: 1, action: cut('a') }]); taps.back(); assert.equal(direct.sent.length, 1);
  taps.moved(relay); state.line = relay; taps.back(); assert.equal(relay.sent.length, 2, 'asked again where the station can be reached now');
  done('t1', { why: 'late' }); assert.deepEqual(await outcome.later, { ok: false, why: 'late', message: '' });
  assert.ok(!calls.includes('late'), 'it was asked this late on purpose');
});
test('a phone whose clock is put right in between still asks, and still tries again', async () => {
  const back = () => { const { now } = Date; Date.now = () => now() - 5000; }, { relay, taps, done } = tapping(), waiting = taps.act(cut('a')), { tries, said } = attempts({ local: true });
  tries.set({ engine: true, relay: true }); tries.answered(1); pass(4050); said(); tries.set({ relay: false }); pass(1000); back();
  const outcome = await waiting; pass(3000); assert.equal(relay.sent.length, 2); done('t1'); assert.ok(!outcome.ok && outcome.why === 'unknown'); assert.deepEqual(await outcome.later, { ok: true });
  pass(1500); tries.set({ relay: true }); assert.deepEqual(said(), ['start 2 any']);
});
test('a refusal keeps who has the area, and a late one starts the clock again', async () => {
  const { taps, calls, done } = tapping(), held = taps.act(cut('a')), late = taps.act(hide);
  done('t1', { why: 'held', message: 'Daniel has it.', by: 'Daniel', area: 'scenes' }); assert.deepEqual(calls, []); done('t2', { why: 'late' });
  assert.deepEqual(await held, { ok: false, why: 'held', message: 'Daniel has it.', by: 'Daniel', area: 'scenes' });
  assert.ok(!(await late).ok); assert.deepEqual(calls, ['late']);
});
test('a station that started again can’t say what became of older taps, so nobody claims to know', async () => {
  const { taps, relay, state } = tapping(), early = taps.act(cut('a')); pass(5050);
  const unknown = await early, fresh = taps.act(hide); taps.forget();
  const outcome = await fresh; assert.ok(!outcome.ok && outcome.why === 'unknown');
  let settled = false; if (!unknown.ok && unknown.why === 'unknown') void unknown.later.then(() => { settled = true; }); void outcome.later.then(() => { settled = true; });
  state.line = relay; const sent = relay.sent.length; pass(30_000); taps.back(); await soon(); assert.equal(settled, false); assert.equal(relay.sent.length, sent);
});

// ── Questions ───────────────────────────────────────────────────────────────
test('three questions at a time, asked again after a move, and only the newest search', async () => {
  const relay = fakeLine('internet'), direct = fakeLine('direct'); let line: FakeLine | null = relay;
  const questions = new Questions(() => line, TIMES.question), ids = (at: FakeLine) => only(at, 'ask').map(({ id }) => id);
  const versions = questions.ask({ ask: 'versions' }), first = questions.ask({ ask: 'search', channel: 'c', text: 'l' }), recent = questions.ask({ ask: 'recent', channel: 'c' }), pinned = questions.ask({ ask: 'pinned', channel: 'c' });
  assert.deepEqual(ids(relay), ['q1', 'q2', 'q3']);
  const second = questions.ask({ ask: 'search', channel: 'c', text: 'lo' }); await assert.rejects(first, /Search again/);
  questions.answer({ t: 'answer', id: 'q1', ok: true, value: [{ id: 'v', name: 'V' }] }); assert.deepEqual(await versions, [{ id: 'v', name: 'V' }]);
  assert.deepEqual(ids(relay), ['q1', 'q2', 'q3', 'q4', 'q5']);
  line = direct; questions.next(); assert.deepEqual(ids(direct), ['q3', 'q4', 'q5']);
  questions.answer({ t: 'answer', id: 'q3', ok: false, message: 'That channel is gone.' }); await assert.rejects(recent, /That channel is gone/);
  questions.answer({ t: 'answer', id: 'q2', ok: true, value: 'late' });
  const over = assert.rejects(pinned, /No answer came/), gone = assert.rejects(second, /isn’t connected/); pass(7000); questions.forget(); await gone;
  await assert.rejects(pinned, /isn’t connected/); await over.catch(() => {});
});
test('a question without an answer ends after 8 seconds, also one that never went out', async () => {
  const questions = new Questions(() => null, TIMES.question), asked = assert.rejects(questions.ask({ ask: 'versions' }), /No answer came/);
  pass(8000); await asked;
});

// ── Which connection carries what ───────────────────────────────────────────
/** The page's lines, and a station that answers when the test says so. */
function lanes() {
  const calls: string[] = [], answered = new Set<PhoneMessage>(); let wanted: Line | null = null, coming = false, trip = 0;
  const all = new Lanes({
    hello: (line, carry) => { calls.push(`hello ${line.path}${carry ? ' carry' : ''}`); }, use: line => { calls.push(`use ${line.path}`); wanted = line; }, moved: line => { calls.push(`moved ${line.path}`); },
    ping: (line, at) => { line.send({ t: 'ping', at }); }, another: () => { if (coming) return false; calls.push('another'); return coming = true; }, changed: () => {},
  }, TIMES);
  const open = (path: RemotePath) => { const line = fakeLine(path, ended => all.ended(ended)); if (path !== 'direct') coming = false; all.ready(line); return line; };
  const answer = (line: FakeLine) => { for (const ping of only(line, 'ping')) if (!line.closed && !answered.has(ping) && Date.now() - ping.at >= trip) { answered.add(ping); all.heard(line); all.pong(line, ping.at); } };
  /** Lets the time pass while the station hears these lines: it answers every ping, and sends its state where it is asked for. */
  const live = (ms: number, ...lines: FakeLine[]) => { for (let left = ms; left > 0; left -= 50) { mock.timers.tick(50); for (const line of lines) { answer(line); if (wanted === line) { wanted = null; all.state(line); } } } };
  const enter = (path: RemotePath) => { const line = open(path); all.welcome(line); answer(line); all.state(line); return line; };
  const said = () => calls.splice(0);
  /** An answer takes this long from now on. */
  const slowly = (ms: number) => { trip = ms; };
  return { all, open, answer, live, enter, said, slowly };
}
test('the first connection carries everything, a direct one takes over without a gap', () => {
  const { all, open, answer, said } = lanes();
  const relay = open('internet'); assert.deepEqual(said(), ['hello internet carry']); assert.equal(all.line, relay); assert.equal(all.open, null);
  all.welcome(relay); assert.equal(all.on, false, 'nothing is known yet'); all.state(relay); assert.equal(all.on, false, 'it hasn’t answered yet'); answer(relay); assert.equal(all.on, true); said();
  const direct = open('direct'); assert.deepEqual(said(), ['hello direct']); assert.equal(all.open, relay); all.welcome(direct); assert.deepEqual(said(), ['use direct']);
  answer(direct); assert.equal(all.open, relay, 'taps wait for the state to arrive there'); assert.equal(all.on, true);
  assert.equal(all.state(relay), false, 'state counts only from where it was asked for last'); assert.equal(all.state(direct), true);
  assert.equal(all.open, direct); assert.equal(all.on, true); assert.equal(all.socket, relay);
});
test('state that never comes on the better connection stays where it was', () => {
  const { all, enter, open, answer, said, live } = lanes(), relay = enter('internet'), direct = open('direct'); all.welcome(direct); answer(direct); said();
  live(1100, relay); assert.deepEqual(said(), ['use internet']); assert.equal(all.open, relay); assert.equal(all.on, true); assert.equal(all.state(relay), true);
});
test('when the direct connection dies, taps and state go to the relay at once', () => {
  const { all, enter, open, answer, said, live } = lanes(), relay = enter('internet'), direct = open('direct'); all.welcome(direct); answer(direct); all.state(direct); live(3000, relay, direct); said();
  direct.close(); assert.deepEqual(said(), ['use internet', 'moved internet', 'moved internet']); assert.equal(all.open, relay); assert.equal(all.on, false, 'until its state is there');
  all.state(relay); assert.equal(all.on, true);
});
test('a direct connection that falls silent is given up after 3 seconds, or after 1 when a tap waits', () => {
  for (const [tap, limit] of [[false, 5300], [true, 1300]] as const) {
    const { all, enter, open, answer, said, live } = lanes(), relay = enter('internet'), direct = open('direct'); all.welcome(direct); answer(direct); all.state(direct); live(2000, relay, direct); said();
    if (tap) all.slow();
    live(limit - 500, relay); assert.equal(all.open, direct); live(500, relay); assert.equal(all.open, relay); assert.ok(said().includes('use internet')); assert.equal(direct.closed, false, 'nothing can replace it once the internet is down');
    answer(direct); assert.equal(all.open, relay, 'an answer this late is no good one'); live(1900, relay, direct); assert.equal(all.open, relay, 'and one is not enough'); live(2200, relay, direct); assert.equal(all.open, direct, 'it is used again after two'); assert.equal(all.on, true);
    all.close();
  }
});
test('the relay going away changes nothing for a direct connection', () => {
  const { all, enter, open, answer, said, live } = lanes(), relay = enter('internet'), direct = open('direct'); all.welcome(direct); answer(direct); all.state(direct); said();
  relay.close(); assert.equal(all.on, true); assert.equal(all.open, direct); assert.equal(all.socket, null); live(10_000, direct); assert.equal(all.on, true);
  assert.ok(!said().some(call => call.startsWith('use') || call === 'another'));
  const again = open('internet'); assert.deepEqual(said(), ['hello internet'], 'a socket beside a working connection moves nothing'); all.welcome(again); answer(again); assert.equal(all.open, direct); assert.equal(all.socket, again);
});
test('on the relay only 15 seconds of silence make the page ask, and 3 without an answer bring a second socket', () => {
  const { all, enter, open, answer, said, live } = lanes(), relay = enter('internet'); said(); const before = only(relay, 'ping').length;
  live(14_500, relay); assert.equal(only(relay, 'ping').length, before); live(1000, relay); assert.equal(only(relay, 'ping').length, before + 1); assert.equal(all.on, true);
  live(15_300); assert.equal(only(relay, 'ping').length, before + 2); assert.equal(all.on, true); live(3200); assert.equal(all.on, false); assert.deepEqual(said(), ['another']); assert.equal(relay.closed, false);
  const second = open('internet'); assert.deepEqual(said(), ['hello internet carry']); all.welcome(second); assert.equal(relay.closed, true); answer(second); all.state(second); assert.equal(all.on, true); assert.equal(all.open, second);
});
test('a second socket that isn’t needed after all is closed, and everything stays', () => {
  const { all, enter, open, answer, said } = lanes(), relay = enter('internet'); said(); all.slow(); assert.deepEqual(said(), ['another']); answer(relay);
  const second = open('internet'); assert.equal(second.closed, true); assert.equal(relay.closed, false); assert.equal(all.on, true); assert.deepEqual(said(), []);
});
test('on a slow network not every tap opens a socket that nobody needs', () => {
  const { all, enter, open, answer, said, live } = lanes(), relay = enter('internet'); said(); all.slow(); assert.deepEqual(said(), ['another']); answer(relay); open('internet');
  live(28_000, relay); all.slow(); answer(relay); assert.deepEqual(said(), []); live(2100, relay); all.slow(); assert.deepEqual(said(), ['another']); answer(relay); open('internet');
  live(1000, relay); all.slow(); pass(1200); assert.deepEqual(said(), []); pass(2000); assert.deepEqual(said(), ['another'], 'three seconds without an answer are a reason');
});
test('on a slow network the connection that answers stays, though more questions are already on their way', () => {
  const { all, enter, open, said, live, slowly } = lanes(), relay = enter('internet'); said(); slowly(1500);
  for (let tap = 0; tap < 4; tap++) { live(900, relay); all.slow(); live(100, relay); }
  assert.deepEqual(said(), ['another'], 'one, however often someone taps'); const second = open('internet');
  assert.equal(second.closed, true, 'it would be just as slow'); assert.equal(relay.closed, false); assert.equal(all.on, true); assert.deepEqual(said(), []);
  slowly(2900); for (let tap = 0; tap < 20; tap++) { live(900, relay); all.slow(); live(100, relay); assert.equal(all.on, true); } assert.deepEqual(said(), []); assert.equal(all.open, relay);
});
test('a socket that died without a word is replaced as soon as the next one is there', () => {
  const { all, enter, open, said, live } = lanes(), relay = enter('internet'); live(5000, relay); said(); all.slow(); live(150); assert.equal(all.on, true, 'nobody knows yet');
  const second = open('internet'); assert.equal(second.closed, false, 'the first has said nothing since it was asked'); assert.deepEqual(said(), ['another', 'hello internet carry']); all.welcome(second); assert.equal(relay.closed, true); assert.equal(all.open, second);
});
test('a socket that died with taps on it is replaced, also when it had answered some of them', () => {
  const { all, enter, open, said, live, slowly } = lanes(), relay = enter('internet'); said(); slowly(1500);
  live(900, relay); all.slow(); live(1600, relay); live(900); all.slow(); assert.deepEqual(said(), ['another']); live(3100); assert.equal(all.on, false);
  const second = open('internet'); assert.equal(second.closed, false, 'the first said nothing for 3 seconds'); assert.deepEqual(said(), ['hello internet carry']); all.welcome(second); assert.equal(relay.closed, true); assert.equal(all.open, second);
});
test('a socket that just let the phone in has 3 seconds to answer, a direct connection 1', () => {
  const { all, open, said, live, slowly } = lanes(), relay = open('internet'); slowly(2000); all.welcome(relay); all.state(relay); said();
  assert.equal(all.holds, true); live(2100, relay); assert.equal(all.on, true); assert.deepEqual(said(), []);
  const direct = open('direct'); all.welcome(direct); live(1100); assert.equal(all.direct, 'silent'); assert.equal(all.open, relay);
  const other = lanes(), dead = other.open('internet'); other.all.welcome(dead); other.said(); other.live(2900); assert.deepEqual([other.all.holds, other.said()], [true, []]); other.live(200); assert.deepEqual([other.all.holds, other.said()], [false, ['another']]);
});
test('someone who comes back has to wait until a connection answers', () => {
  const { all, enter, said, live, answer } = lanes(), relay = enter('internet'); said();
  all.rest(); assert.equal(all.on, false); const quiet = only(relay, 'ping').length; live(120_000); assert.equal(only(relay, 'ping').length, quiet, 'a hidden page asks nothing');
  all.wake(); assert.equal(all.on, false); assert.equal(only(relay, 'ping').length, quiet + 1); live(1300); assert.deepEqual(said(), ['another'], 'nobody waits for a dead one');
  answer(relay); assert.equal(all.on, true, 'it was only slow');
});
test('someone who comes back learns within a second that the direct connection is dead', () => {
  const { all, enter, open, answer, said, live } = lanes(), relay = enter('internet'), direct = open('direct'); assert.equal(all.direct, null); all.welcome(direct); assert.equal(all.direct, 'asked'); answer(direct); all.state(direct); assert.equal(all.direct, 'fine');
  all.rest(); pass(60_000); all.wake(); assert.equal(all.direct, 'asked'); said(); const again = open('internet'); assert.deepEqual(said(), ['hello internet carry']); all.welcome(again); assert.equal(relay.closed, true); answer(again); all.state(again); assert.equal(all.on, true); assert.equal(all.answered, true);
  live(900, again); assert.equal(all.direct, 'asked'); live(200, again); assert.equal(all.direct, 'silent'); assert.equal(all.on, true); assert.equal(all.open, again);
});
test('a phone whose clock was put back still notices that nothing answers', () => {
  const { all, enter, open, answer, said, live } = lanes(), relay = enter('internet'), direct = open('direct'); all.welcome(direct); answer(direct); all.state(direct); live(3000, relay, direct); said();
  const { now } = Date; mock.method(Date, 'now', () => now.call(Date) - 600_000); live(300, relay, direct); assert.equal(all.on, true); live(5300); assert.equal(all.on, false);
  const other = lanes(); other.enter('internet'); other.live(3000); other.said(); mock.method(Date, 'now', () => now.call(Date) - 1_000_000 + 1); other.live(1300); assert.equal(other.all.on, false); assert.deepEqual(other.said(), ['another']);
});
test('at the computer’s own address the direct connection carries and its socket stands by', () => {
  const { all, enter, open, answer } = lanes(), local = enter('local'), direct = open('direct'); all.welcome(direct); answer(direct); all.state(direct);
  assert.equal(all.open, direct); assert.equal(all.socket, local); assert.equal(all.other(new Set([direct])), local); assert.deepEqual(all.all, [local, direct]); assert.equal(all.answered, true); pass(1); all.ask(); assert.equal(all.answered, false); answer(local); assert.equal(all.answered, true);
});

// ── A direct connection: when to try, and when to stop ──────────────────────
function attempts({ known = 'any', local = false, asked = 0 }: { known?: Via; local?: boolean; asked?: number } = {}) {
  const calls: string[] = [], kept = { asked, get via() { return known; }, set via(via) { calls.push(`worked ${via}`); } };
  const tries = new Attempts(() => kept, local, { start: (n, via) => { calls.push(`start ${n} ${via}`); }, restart: n => { calls.push(`restart ${n}`); }, drop: n => { calls.push(`drop ${n}`); }, changed: () => {} }, TIMES);
  return { tries, kept, said: () => calls.splice(0), connect() { tries.answered(tries.n); tries.connected(tries.n); } };
}
test('it starts once the phone is in, Studio’s engine runs, the relay is there and someone looks', () => {
  const { tries, said } = attempts(); tries.set({ engine: true }); assert.deepEqual(said(), []); tries.set({ relay: true, hidden: true }); assert.deepEqual(said(), []);
  tries.set({ hidden: false }); assert.deepEqual(said(), ['start 1 any']); tries.set({ engine: false }); assert.deepEqual(said(), ['drop 1']); assert.equal(tries.state, 'idle');
});
test('no connection 4 seconds after the answer: the other way, then a pause of 5, 15 and 60 seconds', () => {
  const { tries, said } = attempts(); tries.set({ engine: true, relay: true }); said();
  pass(1000); tries.answered(1); pass(3900); assert.deepEqual(said(), []); pass(150); assert.deepEqual(said(), ['drop 1', 'start 2 internet']); assert.equal(tries.failed, false);
  pass(2500); tries.answered(2); pass(4050); assert.deepEqual(said(), ['drop 2']); assert.equal(tries.failed, true);
  pass(4900); assert.deepEqual(said(), []); pass(150); assert.deepEqual(said(), ['start 3 any']);
  for (const [n, wait] of [[3, 15_000], [5, 60_000], [7, 60_000]]) {
    tries.answered(n); pass(4050); assert.deepEqual(said(), [`drop ${n}`, `start ${n + 1} internet`]); tries.answered(n + 1); pass(4050); assert.deepEqual(said(), [`drop ${n + 1}`]);
    pass(wait - 100); assert.deepEqual(said(), []); pass(150); assert.deepEqual(said(), [`start ${n + 2} any`]);
  }
});
test('a socket that was closed doesn’t have to be waited for, but the station does', () => {
  const { tries, said } = attempts(); tries.set({ engine: true, relay: true }); said(); tries.answered(1); pass(100); tries.broke(1);
  assert.deepEqual(said(), ['drop 1']); pass(2300); assert.deepEqual(said(), []); pass(150); assert.deepEqual(said(), ['start 2 internet'], 'the station ignores a second call within 2 seconds');
  tries.answered(2); tries.connected(2); assert.deepEqual(said(), ['worked internet']); assert.equal(tries.via, 'internet');
});
test('the way that worked today comes first, and at the computer’s own address there is only one', () => {
  const known = attempts({ known: 'internet' }); known.tries.set({ engine: true, relay: true }); assert.deepEqual(known.said(), ['start 1 internet']); known.tries.answered(1); pass(4050); assert.deepEqual(known.said(), ['drop 1', 'start 2 any']);
  const local = attempts({ local: true }); local.tries.set({ engine: true, relay: true }); local.said(); local.tries.answered(1); pass(4050); assert.deepEqual(local.said(), ['drop 1']); assert.equal(local.tries.failed, true);
});
test('a broken one is repaired while the station still has it, and else made again', () => {
  const { tries, said, connect } = attempts(); tries.set({ engine: true, relay: true }); connect(); pass(12_000); said();
  tries.broke(1); assert.equal(tries.state, 'broken'); pass(50); assert.deepEqual(said(), ['restart 1']); tries.offered(1); pass(2600); assert.deepEqual(said(), []); tries.connected(1); assert.equal(tries.state, 'on');
  pass(12_000); said(); tries.broke(1); pass(50); tries.offered(1); pass(8050); assert.deepEqual(said(), ['restart 1', 'drop 1', 'start 2 any'], 'a repair that leads nowhere');
  connect(); pass(12_000); said(); tries.broke(2); pass(50); pass(2550); assert.deepEqual(said(), ['restart 2', 'drop 2', 'start 3 any'], 'no offer: the station has it no more');
  connect(); pass(12_000); said(); tries.set({ relay: false }); tries.broke(3); pass(4000); assert.deepEqual(said(), []); tries.set({ relay: true }); assert.deepEqual(said(), ['restart 3']); tries.connected(3);
  pass(12_000); said(); tries.set({ relay: false }); tries.broke(3); pass(60_000); assert.deepEqual(said(), []); tries.set({ relay: true }); assert.deepEqual(said(), ['drop 3', 'start 4 any'], 'after so long nobody has it');
});
test('one that breaks right after it connected is no way, and one the station ends is made again at once if it held', () => {
  const { tries, said, connect } = attempts(); tries.set({ engine: true, relay: true }); connect(); pass(3000); said(); tries.broke(1); assert.deepEqual(said(), ['drop 1']); pass(50); assert.deepEqual(said(), ['start 2 internet']);
  connect(); pass(12_000); said(); tries.off(2); assert.deepEqual(said(), ['drop 2', 'start 3 internet']);
  for (const [n, wait] of [[3, 5000], [4, 15_000], [5, 60_000]]) { connect(); pass(3000); said(); tries.off(n); assert.deepEqual(said(), [`drop ${n}`]); pass(wait - 100); assert.deepEqual(said(), []); pass(150); assert.deepEqual(said(), [`start ${n + 1} internet`]); }
});
test('a station that has no connection to give, time after time, is no picture on its way', () => {
  const { tries, said, connect } = attempts(); tries.set({ engine: true, relay: true }); tries.off(1); assert.deepEqual(said(), ['start 1 any', 'drop 1']); assert.equal(tries.failed, false, 'Studio’s engine may only just have started'); pass(5050); assert.deepEqual(said(), ['start 2 any']);
  tries.off(2); assert.equal(tries.failed, true); pass(15_050); said(); connect(); assert.equal(tries.failed, false); pass(12_000); tries.off(3); assert.equal(tries.failed, false, 'one that held is made again');
});
test('repairs nobody asked for stay rare, and someone who comes back gets a new connection when the old one is dead', () => {
  const { tries, said, connect } = attempts({ known: 'internet' }); tries.set({ engine: true, relay: true }); connect(); pass(3000); said();
  tries.nudge(); assert.deepEqual(said(), ['restart 1']); pass(20_000); tries.nudge(); assert.deepEqual(said(), []); tries.moved(); assert.deepEqual(said(), ['restart 1'], 'another network is a reason'); pass(20_000); tries.nudge(); assert.deepEqual(said(), []); pass(10_050); tries.nudge(); assert.deepEqual(said(), ['restart 1']);
  pass(3000); tries.moved(true); assert.deepEqual(said(), ['drop 1', 'start 2 any'], 'it may be another network by now');
});
test('a page that was just loaded again waits until the station listens to this phone', () => {
  const soon = attempts({ asked: Date.now() - 600 }); soon.tries.set({ engine: true, relay: true }); pass(1850); assert.deepEqual(soon.said(), []); pass(100); assert.deepEqual(soon.said(), ['start 1 any']); assert.ok(Date.now() - soon.kept.asked < 100);
  const later = attempts({ asked: Date.now() + 60_000 }); later.tries.set({ engine: true, relay: true }); assert.deepEqual(later.said(), ['start 1 any'], 'someone put the clock back');
});
test('a question that went out on a dead connection is asked again', () => {
  const { tries, said } = attempts(); tries.set({ engine: true, relay: true }); said(); pass(1000); tries.elsewhere(); assert.deepEqual(said(), ['drop 1']); pass(1550); assert.deepEqual(said(), ['start 2 any']);
  tries.answered(2); tries.elsewhere(); assert.deepEqual(said(), [], 'the offer came, so it was heard');
});
test('one that works is never thrown away while nothing could replace it', () => {
  const { tries, said, connect } = attempts(); tries.set({ engine: true, relay: true }); connect(); said(); pass(5000); tries.set({ relay: false });
  tries.nudge(); tries.renew(); tries.moved(); assert.deepEqual(said(), []); tries.set({ relay: true }); tries.nudge(); assert.deepEqual(said(), ['restart 1']); tries.nudge(); assert.deepEqual(said(), [], 'not twice in a row');
  tries.offered(1); pass(3000); tries.renew(); assert.deepEqual(said(), ['drop 1', 'start 2 any'], 'the station answered a moment ago');
});
test('one whose pictures stand still goes only when the station answers, because taps may still work there', () => {
  const { tries, said, connect } = attempts(); tries.set({ engine: true, relay: true }); connect(); pass(12_000); said(); tries.nudge(); pass(3000); tries.renew(); assert.deepEqual(said(), ['restart 1', 'restart 1'], 'nobody noticed yet that the relay is gone');
  pass(20_000); assert.deepEqual(said(), []); assert.equal(tries.state, 'on'); tries.offered(1); assert.deepEqual(said(), [], 'by now it may have come back by itself');
  tries.renew(); assert.deepEqual(said(), ['drop 1', 'start 2 any']); connect(); pass(60_000); said(); tries.renew(); pass(150); tries.offered(2); assert.deepEqual(said(), ['restart 2', 'drop 2']); pass(2400); assert.deepEqual(said(), ['start 3 any']);
});
test('a pause is as long as it says, also when the relay comes and goes, but not on another network', () => {
  const { tries, said } = attempts({ local: true }); tries.set({ engine: true, relay: true }); tries.answered(1); pass(4050); said();
  pass(1000); tries.set({ relay: false }); tries.set({ relay: true }); assert.deepEqual(said(), []); tries.set({ relay: false }); pass(10_000); assert.deepEqual(said(), []); tries.set({ relay: true }); assert.deepEqual(said(), ['start 2 any']);
  tries.answered(2); pass(4050); said(); pass(1000); tries.moved(); assert.deepEqual(said(), ['start 3 any']); assert.equal(tries.failed, true, 'until one works');
  tries.off(3); assert.deepEqual(said(), ['drop 3']); tries.off(2); pass(5050); assert.deepEqual(said(), ['start 4 any']); tries.retry(); assert.equal(tries.failed, false); said(); tries.close(); pass(60_000); assert.deepEqual(said(), [], 'the page is gone');
});

class FakeConnection {
  static all: FakeConnection[] = []; closed = false; readonly offers: string[] = []; stats = new Map<string, object>();
  constructor() { FakeConnection.all.push(this); }
  async setRemoteDescription({ sdp }: { sdp: string }) { this.offers.push(sdp); } async createAnswer() { return { type: 'answer', sdp: 'answer' }; } async setLocalDescription() {} async addIceCandidate() {}
  getTransceivers() { return []; } async getStats() { return this.stats; } close() { this.closed = true; }
  connectionState = 'new'; onconnectionstatechange = () => {}; connects() { this.connectionState = 'connected'; this.onconnectionstatechange(); }
}
function directing() {
  FakeConnection.all = []; (globalThis as { RTCPeerConnection: unknown }).RTCPeerConnection = FakeConnection;
  const sent: PhoneMessage[] = [], kept = { via: 'any' as Via, asked: 0 }, state = { listening: true }, pictures = { drew: () => {}, show() {}, drawn: () => null, keep() {}, again() {}, clear() {}, blocked: false };
  const direct = new Direct({ pictures: pictures as unknown as Pictures, local: false, android: Promise.resolve(0) }, { send: message => { if (state.listening) sent.push(message); return state.listening; }, pipe: () => {}, kept: () => kept, changed: () => {} }, TIMES);
  const around: Around = { engine: { state: 'on', recording: false, streaming: false, rest: null }, relay: {}, seen: true, scenes: false, silent: false }; direct.set(around);
  const offer = async (n: number, sdp = `offer ${n}`) => { direct.hear({ t: 'rtc-offer', n, u: 1, sdp, ice: [], pictures: { program: true, scenes: false } }); await soon(); };
  return { direct, around, state, offer, said: (t: PhoneMessage['t']) => sent.filter(message => message.t === t) };
}
test('an offer that comes after both ways were given up is no connection, and not in the way of the next one', async () => {
  const { direct, offer, said } = directing(); pass(16_150); assert.deepEqual([said('rtc-start').length, said('rtc-end').length], [2, 2]); await offer(2); assert.equal(FakeConnection.all.length, 0);
  pass(5000); assert.equal(said('rtc-start').length, 3); await offer(3); assert.deepEqual(FakeConnection.all.map(({ offers }) => offers), [['offer 3']]); assert.equal(said('rtc-answer').length, 1); direct.close();
});
test('pictures that stand still cost nobody the connection their taps go over, unless there can be another', async () => {
  const { direct, offer, said } = directing(), looks = async (count: number) => { for (; count; count--) { pass(500); await soon(); } }; await offer(1); const [first] = FakeConnection.all; first.connects();
  await looks(24); assert.equal(first.closed, false, 'the station has said nothing since'); assert.equal(said('rtc-end').length, 0); const calls = said('rtc-restart').length; assert.ok(calls >= 2);
  while (said('rtc-restart').length === calls) await looks(1); await offer(1, 'again'); assert.equal(first.closed, true); assert.deepEqual([said('rtc-end').length, FakeConnection.all.length], [1, 1], 'what only showed that the station is there is no connection');
  pass(2550); assert.equal(said('rtc-start').length, 2); await offer(2); assert.deepEqual(FakeConnection.all[1].offers, ['offer 2']); direct.close();
});
test('the station hears that a connection stays inside the building, if not now, then as soon as it listens', async () => {
  const { direct, offer, said, state } = directing(), look = async () => { pass(500); await soon(); }; await offer(1); const [connection] = FakeConnection.all; state.listening = false;
  connection.stats = new Map<string, object>([['t', { type: 'transport', selectedCandidatePairId: 'p' }], ['p', { localCandidateId: 'l', remoteCandidateId: 'r' }], ['l', { candidateType: 'host' }], ['r', { candidateType: 'host', address: '192.168.1.20', port: 5 }]]);
  await look(); assert.deepEqual(said('rtc-path'), []); state.listening = true; for (let looks = 0; looks < 5; looks++) await look(); assert.deepEqual(said('rtc-path'), [{ t: 'rtc-path', n: 1, inside: true }]); direct.close();
});

// ── Pictures ────────────────────────────────────────────────────────────────
test('a picture moves while frames arrive and are shown, whatever the element says', () => {
  const watch = new PictureWatch(TIMES); let now = 0; const read = (decoded: number, drawn: number | null, expected = true) => { now += 500; watch.read(decoded, drawn, expected, now); return watch.moving; };
  assert.equal(read(0, 0), false); assert.equal(read(3, 3), true); assert.equal(read(3, 3), true); read(3, 3); assert.equal(read(3, 3), false, 'an old frame is not live'); assert.equal(watch.still(now), 1500);
  assert.equal(read(6, 3), false, 'frames that nobody sees'); assert.equal(read(9, null), true, 'an element that isn’t on the page can’t tell');
  for (let index = 0; index < 4; index++) read(12 + index, 3); assert.equal(watch.stuck(3, now), true); assert.equal(watch.stuck(3, now), false, 'once, then it gets a moment'); read(20, 3, false); assert.equal(watch.still(now), 0);
  read(21, 21); watch.rest(); assert.equal(watch.moving, false); now += 60_000; read(21, 21); assert.equal(watch.still(now), 0, 'nobody looked, so nothing was expected');
});
test('pictures that stand still: another way after 2 seconds, a new connection after 5, then less and less often', () => {
  const program = new PictureWatch(TIMES), tiles = new PictureWatch(TIMES), still = new Stillness(TIMES), said: [number, string][] = [];
  for (let now = 0; now <= 120_000; now += 500) { program.read(0, null, true, now); tiles.read(0, null, false, now); const what = still.check([program, tiles], now); if (what) said.push([now, what]); }
  assert.deepEqual(said.slice(0, 3), [[2000, 'restart'], [5000, 'renew'], [10_000, 'renew']]); assert.equal(said[3][0], 25_000); assert.equal(said[4][0], 85_000);
});
test('one picture that stands while the other moves is no emergency', () => {
  const program = new PictureWatch(TIMES), tiles = new PictureWatch(TIMES), still = new Stillness(TIMES), said: number[] = [];
  for (let now = 0; now <= 20_000; now += 500) { program.read(now, null, true, now); tiles.read(0, null, true, now); if (still.check([program, tiles], now)) said.push(now); }
  assert.equal(said[0], 10_000);
  const calm = new Stillness(TIMES); for (let now = 0; now <= 20_000; now += 500) { tiles.read(0, null, false, now); assert.equal(calm.check([tiles], now), null, 'nothing was expected'); }
});
test('inside the building means a private address there, or the phone’s own IPv6 network, and never a relay', () => {
  const host = (address: string) => ({ type: 'host', address }), here = 'prflx';
  for (const address of ['192.168.1.20', '10.0.0.4', '172.20.10.2', '169.254.3.3', 'fe80::1', 'fd12:3456::1']) assert.equal(staysInside(here, host(address), []), true, address);
  for (const address of ['172.32.0.1', '203.0.113.4', '2001:db8:1:2::5']) assert.equal(staysInside(here, host(address), ['2001:db8:1:3::9']), false, address);
  assert.equal(staysInside(here, host('2001:db8:1:2::5'), ['192.168.1.2', '2001:0db8:1:2:aaaa:bbbb:cccc:dddd']), true);
  assert.equal(staysInside('relay', host('192.168.1.20'), []), false); assert.equal(staysInside(here, { type: 'srflx', address: '192.168.1.20' }, []), false);
  assert.deepEqual(readCandidate('candidate:1 1 udp 2122260223 192.168.1.5 50000 typ host generation 0'), { type: 'host', address: '192.168.1.5', port: 50000, udp: true });
  assert.equal(readCandidate('candidate:1 1 TCP 1518280447 192.168.1.5 9 typ host tcptype active')!.udp, false); assert.equal(readCandidate(''), null);
});

// ── At the door ─────────────────────────────────────────────────────────────
function door() {
  const stages: RemoteStage[] = [], sent: Said[] = [], calls: string[] = [], state = { listening: true };
  const at = new Door({ show: stage => stages.push(stage), say: message => { if (state.listening) sent.push(message); return state.listening; }, connect: () => calls.push('connect'), stuck: () => calls.push('stuck') }, TIMES);
  const wait = (more: object) => at.hear({ t: 'wait', link: 'Team', station: 'Church', ...more } as Extract<StationMessage, { t: 'wait' }>);
  const refused = (reason: string, again: number | null) => at.hear({ t: 'refused', reason, again } as Extract<StationMessage, { t: 'refused' }>);
  at.connecting(); at.greeted();
  return { at, stages, sent, calls, state, wait, refused };
}
test('every answer at the door has its screen, and an answer keeps it busy', () => {
  const { at, wait, refused, sent } = door();
  wait({ for: 'name' }); assert.deepEqual(at.stage, { at: 'name', busy: false }); at.say({ t: 'name', name: 'Ruth' }); assert.deepEqual(at.stage, { at: 'name', busy: true }); assert.deepEqual(sent, [{ t: 'name', name: 'Ruth' }]);
  wait({ for: 'approval', number: 42 }); assert.deepEqual(at.stage, { at: 'approval', number: 42 });
  wait({ for: 'email' }); at.say({ t: 'email', name: 'Ruth', address: 'ruth' }); wait({ for: 'email', problem: 'email' }); assert.deepEqual(at.stage, { at: 'email', busy: false, problem: 'email' });
  wait({ for: 'code', address: 'r@x.org', resend: 60_000 }); assert.deepEqual(at.stage, { at: 'code', busy: false, problem: null, address: 'r@x.org', resendAt: Date.now() + 60_000 });
  at.say({ t: 'code', code: '123456' }); assert.equal('busy' in at.stage && at.stage.busy, true); wait({ for: 'code', address: 'r@x.org', resend: 5000, problem: 'code' }); assert.equal(at.stage.at === 'code' && at.stage.problem, 'code');
  refused('declined', 30_000); assert.deepEqual(at.stage, { at: 'refused', reason: 'declined', againAt: Date.now() + 30_000 }); assert.equal(at.wanted, false);
  at.welcomed(); assert.deepEqual(at.stage, { at: 'in' });
});
test('an answer that the station never heard is given again after the break', () => {
  const { at, wait, sent, state, calls } = door(); wait({ for: 'name' }); state.listening = false;
  at.say({ t: 'name', name: 'Ruth' }); assert.deepEqual([sent.length, calls.join()], [0, 'connect']); assert.deepEqual(at.stage, { at: 'name', busy: true });
  state.listening = true; at.greeted(); wait({ for: 'name' }); assert.deepEqual(sent, [{ t: 'name', name: 'Ruth' }]); assert.deepEqual(at.stage, { at: 'name', busy: true }, 'the form never came back empty');
  wait({ for: 'name' }); assert.deepEqual(at.stage, { at: 'name', busy: false }, 'this time it was heard');
  const code = { for: 'code', address: 'r@x.org', resend: 0 }; wait(code); state.listening = false; at.say({ t: 'code', code: '123456' }); state.listening = true; at.greeted(); wait(code); assert.deepEqual(sent.at(-1), { t: 'code', code: '123456' }); assert.equal(sent.length, 2);
  state.listening = false; at.say({ t: 'code', code: '654321' }); state.listening = true; at.greeted(); wait({ for: 'name' }); assert.equal(sent.length, 2, 'that is not what the station asks any more'); assert.deepEqual(at.stage, { at: 'name', busy: false });
});
test('nothing is said into a connection whose hello has no answer yet', () => {
  const { at, wait, sent } = door(); wait({ for: 'name' }); at.greeted(); at.say({ t: 'name', name: 'Ruth' }); assert.deepEqual(sent, []); wait({ for: 'name' }); assert.equal(sent.length, 1);
});
test('a break shows after 3 seconds who can’t be reached, and never takes a form away', () => {
  const { at, wait, state } = door(); at.lacks('station'); pass(2900); assert.equal(at.stage.at, 'connecting'); pass(150); assert.deepEqual(at.stage, { at: 'away', who: 'station', since: START });
  at.lacks('phone'); assert.equal(at.stage.at === 'away' && at.stage.who, 'phone'); at.lacks(null); assert.equal(at.stage.at, 'away', 'until the station says something'); wait({ for: 'approval', number: 12 });
  at.lacks('phone'); pass(1000); at.lacks(null); pass(5000); assert.equal(at.stage.at, 'approval', 'a short one shows nothing');
  wait({ for: 'name' }); at.lacks('phone'); pass(60_000); assert.equal(at.stage.at, 'name'); state.listening = false; at.say({ t: 'name', name: 'Ruth' }); pass(3100); assert.equal(at.stage.at, 'away', 'someone who waits for an answer has to know');
  at.welcomed(); at.lacks('phone'); pass(60_000); assert.equal(at.stage.at, 'in');
});
test('someone who comes back to a page that still can’t connect is told who is missing once more', () => {
  const { at } = door(); at.lacks('phone'); pass(3050); assert.equal(at.stage.at, 'away'); const { since } = at.stage as { since: number };
  at.connecting(); at.lacks('phone'); pass(2900); assert.equal(at.stage.at, 'connecting'); pass(150); assert.deepEqual(at.stage, { at: 'away', who: 'phone', since });
});
test('connecting is slow after 8 seconds, and a station that says nothing after hello is asked again', () => {
  const { at, calls } = door(); pass(7900); assert.deepEqual(at.stage, { at: 'connecting', slow: false }); pass(200); assert.deepEqual(at.stage, { at: 'connecting', slow: true }); assert.deepEqual(calls, ['stuck']);
  for (const answer of [(other: ReturnType<typeof door>) => other.wait({ for: 'name' }), (other: ReturnType<typeof door>) => other.at.welcomed(), (other: ReturnType<typeof door>) => other.at.over('ended')]) { const other = door(); answer(other); pass(60_000); assert.deepEqual(other.calls, [], 'it answered, so that connection is fine'); }
  const other = door(); other.wait({ for: 'name' }); other.at.say({ t: 'name', name: 'Ruth' }); pass(7900); assert.deepEqual(other.calls, []); pass(150); assert.deepEqual(other.calls, ['stuck'], 'and so is what someone answered there');
});
test('with slow-down and full the page asks again by itself, while someone looks', () => {
  for (const reason of ['slow-down', 'full']) {
    const { at, refused, sent, state, calls, wait } = door(); refused(reason, 20_000); pass(19_900); assert.deepEqual(sent, []); pass(150); assert.deepEqual(sent, [{ t: 'again' }]); assert.equal(at.stage.at, 'refused', 'the screen stays');
    refused(reason, 20_000); at.rest(true); pass(60_000); assert.equal(sent.length, 1, 'not while nobody looks'); state.listening = false; at.rest(false); pass(50); assert.deepEqual(calls, ['connect']); assert.equal(at.wanted, true, 'a new connection is needed to ask');
    state.listening = true; at.greeted(); wait({ for: 'approval', number: 20 }); assert.equal(at.stage.at, 'approval'); at.close();
  }
});
test('a link that ended is asked about again when someone comes back, one that threw the phone out is not', () => {
  const { at, calls, state, refused } = door(); at.over('ended'); assert.deepEqual(at.stage, { at: 'refused', reason: 'ended', againAt: null }); state.listening = false; at.rest(true); at.rest(false); assert.deepEqual(calls, ['connect']);
  state.listening = true; at.greeted(); refused('ended', null); assert.equal(at.wanted, false);
  at.over('removed'); at.rest(true); at.rest(false); assert.deepEqual(calls, ['connect']); state.listening = false; at.say({ t: 'again' }); assert.deepEqual(at.stage, { at: 'connecting', slow: false }); assert.deepEqual(calls, ['connect', 'connect']);
});

// ── Sockets ─────────────────────────────────────────────────────────────────
class FakeSocket {
  static readonly OPEN = 1; static all: FakeSocket[] = [];
  binaryType = ''; readyState = 0; sent: unknown[] = [];
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly url: string) { FakeSocket.all.push(this); }
  send(data: unknown) { this.sent.push(data); } close() { this.readyState = 3; }
  open(on: boolean | null = true) { this.readyState = 1; this.onopen!(); if (on !== null) this.says({ t: 'station', on }); }
  says(data: unknown) { this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) }); }
  /** The station's half of the handshake, and its first message. */
  talks() { for (let message = 0; message < 2; message++) this.onmessage?.({ data: new ArrayBuffer(8) }); }
  ends() { this.readyState = 3; this.onclose?.(); }
}
function sockets({ local = false } = {}) {
  FakeSocket.all = []; (globalThis as { WebSocket: unknown }).WebSocket = FakeSocket; mock.method(Math, 'random', () => .5);
  const state = { wanted: true, stuck: 0, pipes: 0 }, all = new Sockets('wss://relay/v1/phone/r', local, TIMES, { pipe: () => { state.pipes++; }, changed: () => {}, wanted: () => state.wanted && !all.count, stuck: () => { state.stuck++; }, opened: () => {} });
  all.start(); return { all, state, at: (index: number) => FakeSocket.all.at(index)!, get count() { return FakeSocket.all.length; } };
}
test('a socket that fails is tried again after 0.2, 1, 2, 4, 8 and then every 10 seconds', () => {
  const made = sockets();
  for (const wait of [200, 1000, 2000, 4000, 8000, 10_000, 10_000]) { const before = made.count; made.at(-1).ends(); assert.equal(made.all.failing, true); pass(wait - 50); assert.equal(made.count, before); pass(50); assert.equal(made.count, before + 1); }
  made.at(-1).open(); assert.equal(made.all.failing, false); assert.equal(made.all.station, true); const { count } = made; made.at(-1).ends(); pass(9900); assert.equal(made.count, count, 'the relay was there, and the station said nothing'); pass(150); assert.equal(made.count, count + 1);
  made.at(-1).open(); made.all.good(); made.at(-1).ends(); pass(200); assert.equal(made.at(-1).readyState, 0, 'quick again once the station had answered');
  pass(8000); assert.equal(made.at(-2).readyState, 3, 'one that never opens gets 8 seconds');
});
test('three breaks a minute cost nothing, and more of them grow the waits', () => {
  const made = sockets(), breaks = (seconds: number, wait: number) => {
    const socket = made.at(-1), { count } = made; socket.open(); made.all.good(); for (let second = 0; second < seconds; second++) { pass(1000); socket.says('pong'); }
    socket.ends(); pass(wait - 50); assert.equal(made.count, count, `not before ${wait} ms`); pass(50); assert.equal(made.count, count + 1, `after ${wait} ms`);
  };
  for (const wait of [200, 200, 200, 1000, 2000, 4000]) breaks(1, wait);
  breaks(60, 200);
});
test('the relay is asked every 5 seconds, every 20 while hidden, and given 5 to answer', () => {
  const made = sockets(), socket = made.at(0); socket.open(); pass(5000); assert.deepEqual(socket.sent, ['ping']); socket.says('pong'); pass(5000); assert.equal(socket.sent.length, 2); socket.says('pong');
  made.all.rest(true); pass(19_900); assert.equal(socket.sent.length, 2); pass(150); assert.equal(socket.sent.length, 3); pass(60_000); assert.equal(socket.readyState, 1, 'a hidden page hears nothing, that proves nothing');
  const before = socket.sent.length; made.all.rest(false); assert.equal(socket.sent.length, before + 1, 'asked at once'); pass(4900); assert.equal(socket.readyState, 1); pass(150); assert.equal(socket.readyState, 3); assert.equal(made.all.count, 0);
});
test('on a slow network a long message is an answer too, though the one that was asked for waits behind it', () => {
  const made = sockets(), socket = made.at(0); socket.open(); socket.talks(); pass(5000); assert.deepEqual(socket.sent, ['ping']);
  for (let part = 0; part < 3; part++) { pass(4000); socket.talks(); } assert.equal(socket.readyState, 1, 'closing it would only start the same again'); pass(10_050); assert.equal(socket.readyState, 3, 'nothing at all came for so long');
});
test('phones wait at the relay for the station, and every return is a new conversation', () => {
  const made = sockets(), socket = made.at(0); socket.open(false); assert.equal(made.all.station, false); assert.equal(made.state.pipes, 0); socket.says({ t: 'station', on: true }); assert.deepEqual([made.all.station, made.state.pipes], [true, 1]);
  socket.says({ t: 'station', on: false }); socket.says({ t: 'station', on: true }); assert.equal(made.state.pipes, 2); made.all.stop(); pass(60_000); assert.equal(made.count, 1);
});
test('a second socket stands beside the first, and no more than one is on its way', () => {
  const made = sockets(); assert.equal(made.all.another(), false); made.at(0).open(); assert.equal(made.all.another(), false, 'the station may answer there any moment'); made.at(0).talks(); assert.equal(made.all.another(), true); assert.equal(made.count, 2);
  made.at(1).open(); assert.equal(made.all.another(), false); assert.equal(made.count, 2, 'on a slow network the next one would never get further than this one');
  assert.equal(made.all.another(0), true, 'another network'); assert.equal(made.count, 3); assert.equal(made.at(1).readyState, 3); assert.equal(made.at(0).readyState, 1);
  made.at(2).open(); made.at(2).talks(); made.all.another(); assert.equal(made.at(0).readyState, 3, 'the oldest makes room'); assert.equal(made.all.count, 2);
  made.state.wanted = false; made.all.rest(true); made.at(2).ends(); made.at(3).ends(); pass(60_000); assert.equal(made.count, 4);
  made.state.wanted = true; pass(60_000); assert.equal(made.count, 4, 'nobody looks'); made.all.rest(false); assert.equal(made.count, 5, 'someone is back'); made.all.stop(); made.all.rest(true); made.all.rest(false); pass(60_000); assert.equal(made.count, 5, 'the page is leaving');
});
test('someone who presses again and again doesn’t throw away what is almost there', () => {
  const made = sockets(); for (let press = 0; press < 5; press++) { pass(500); assert.equal(made.all.another(TIMES.patient), false); }
  pass(500); assert.equal(made.all.another(TIMES.patient), true, 'after 3 seconds a new one may do better'); assert.equal(made.count, 2); assert.equal(made.at(0).readyState, 3); assert.equal(made.all.another(TIMES.patient), false);
});
test('at the computer’s own address every socket that hangs for 5 seconds is reported, but not while nobody looks', () => {
  const made = sockets({ local: true }); pass(5050); assert.equal(made.state.stuck, 1); made.at(-1).ends(); pass(1050); made.at(-1).open(); made.at(-1).ends(); assert.equal(made.state.stuck, 1, 'one that ends is no such thing');
  pass(2050); assert.equal(made.at(-1).readyState, 0); pass(5050); assert.equal(made.state.stuck, 2, 'iPhones do it to a page that was away, also when it had worked');
  pass(4050); assert.equal(made.at(-1).readyState, 0); made.all.rest(true); pass(5050); assert.deepEqual([made.at(-1).readyState, made.state.stuck], [3, 2]); const relay = sockets(); pass(7950); assert.equal(relay.at(0).readyState, 0); pass(100); assert.deepEqual([relay.at(0).readyState, relay.state.stuck], [3, 0]);
});

// ── The whole conversation ──────────────────────────────────────────────────
/** A page whose lines are played by the test. */
async function visiting({ local = false, station = new Uint8Array(32) } = {}) {
  FakeSocket.all = []; const stored = new Map<string, string>(), page = { loads: 0, answers: true, asked: [] as unknown[][] };
  const storage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } };
  for (const [name, value] of Object.entries({ WebSocket: FakeSocket, localStorage: storage, sessionStorage: storage, document: { cookie: '' }, navigator: { onLine: true }, location: { reload() { page.loads++; } }, fetch: async (...asked: unknown[]) => { if (asked[0] !== '/v1/ticket') page.asked.push(asked); if (!page.answers) throw new TypeError('no'); return new Response(); } })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  const link = { station, secret: new Uint8Array(16), route: 'route' }, stages: RemoteStage['at'][] = [];
  const visit = new Visit({ link, url: 'wss://relay', local, device: Promise.resolve('iPhone'), times: TIMES }, { show: stage => { stages.push(stage.at); }, changed: () => {}, direct: () => {} });
  while (!visit.kept) await soon(); visit.start();
  let count = 0;
  const hear = (line: FakeLine, message: object) => visit['heard'](line, message as StationMessage);
  const open = async (path: RemotePath) => { const line = fakeLine(path, ended => visit.lanes.ended(ended)); visit.lanes.ready(line); await soon(); return line; };
  const answer = (line: FakeLine) => { for (const { at } of only(line, 'ping').slice(-1)) hear(line, { t: 'pong', at, clock: Date.now() }); };
  const state = (line: FakeLine) => hear(line, { t: 'state', n: 1, set: { program: { v: `a.${++count}`, d: count } }, drop: [] });
  const enter = async (path: RemotePath) => { const line = await open(path); hear(line, { t: 'welcome', clock: Date.now(), phone: { id: 'p', name: 'Ruth' } }); answer(line); state(line); return line; };
  return { visit, page, stages, stored, hear, open, answer, state, enter };
}
test('a socket that nobody answers at the door is closed, and never the direct connection that works meanwhile', async () => {
  const { visit, open, enter, answer, state } = await visiting(), relay = await enter('internet'), direct = await enter('direct'); assert.equal(visit.lanes.open, direct); assert.equal(visit.health.connection, 'on');
  relay.close(); pass(5100); assert.notEqual(visit.health.connection, 'on', 'the direct one is silent for a moment'); const second = await open('internet'); assert.ok(only(second, 'hello')[0].have, 'so everything is asked for there');
  answer(direct); state(direct); assert.equal(visit.lanes.open, direct); assert.equal(visit.health.connection, 'on');
  for (let left = 0; left < 5; left++) { pass(1900); answer(direct); } assert.deepEqual([direct.closed, second.closed], [false, true]); assert.equal(visit.health.connection, 'on'); visit.close();
});
test('a late answer to an older greeting is no other station, so nobody is told that their link has ended', async () => {
  const mine = await openStationKey(await createStationKey()), other = await openStationKey(await createStationKey()), { visit, stages, enter } = await visiting({ station: mine.id });
  const greeting = async (socket: FakeSocket, count = 1) => { const sent = () => socket.sent.filter(data => data instanceof Uint8Array); while (sent().length < count) await soon(); return sent()[count - 1]; };
  const answered = async (socket: FakeSocket, key: StationKey, hello: Uint8Array) => { const pipe = new RemotePipe({ send: bytes => socket.onmessage?.({ data: bytes.slice().buffer }), close() {} }); pipe.received(hello); await acceptAsStation(pipe, { key }); };
  const closed = async (socket: FakeSocket) => { while (socket.readyState !== 3) await soon(); await soon(); }, next = () => { const { length } = FakeSocket.all; for (let left = 12_000; left && FakeSocket.all.length === length; left -= 50) pass(50); const socket = FakeSocket.all.at(-1)!; socket.open(); return socket; };
  (await enter('internet')).close(); assert.equal(visit.door.stage.at, 'in');
  // The computer's own connection broke and came back while the greeting was on its way: the relay gives it to the new conversation.
  const [first] = FakeSocket.all; first.open(); const late = await greeting(first); first.says({ t: 'station', on: false }); first.says({ t: 'station', on: true }); await greeting(first, 2);
  await answered(first, mine, late); await closed(first); assert.equal(visit.door.stage.at, 'in'); const second = next(); assert.notEqual(second, first, 'it is asked again');
  await answered(second, mine, await greeting(second)); while (!visit.lanes.line) await soon(); assert.ok(!stages.includes('refused')); visit.lanes.line.close();
  for (const stage of ['in', 'in', 'refused']) { const socket = next(); await answered(socket, other, await greeting(socket)); await closed(socket); assert.equal(visit.door.stage.at, stage, 'only who is a stranger every time is one'); }
  assert.deepEqual(visit.door.stage, { at: 'refused', reason: 'ended', againAt: null }); visit.close();
});
test('at the computer’s own address the page is loaded again when a socket hangs, but only if that can help', async () => {
  const { visit, page, enter } = await visiting({ local: true }), hang = async () => { pass(1300 + 5050); await soon(); await soon(); return page.loads; }, works = () => { pass(1300); FakeSocket.all.at(-1)!.open(); FakeSocket.all.at(-1)!.ends(); };
  assert.equal(await hang(), 1); assert.deepEqual(page.asked, [['/', { method: 'HEAD', cache: 'no-store' }]], 'the computer is there'); assert.equal(await hang(), 1, 'once was enough to see that it doesn’t help');
  works(); page.answers = false; assert.equal(await hang(), 1, 'with the computer gone there would be no page any more'); page.answers = true; assert.equal(await hang(), 2, 'one opened since, so it does help');
  works(); await enter('direct'); assert.equal(await hang(), 2, 'something else works'); visit.close();
});
