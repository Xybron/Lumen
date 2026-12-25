import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { EventEmitter, once } from 'node:events';
import type { NetworkInterfaceInfo } from 'node:os';
import { testTempDir } from '../../scripts/test-temp.mjs';

process.env.LUMEN_DATA_DIR = await testTempDir('lumen-remote-reach-');
const { createRemoteReach, REACH_TIMES } = await import('../src/remote/reach.js');

// Nothing in here may send to a real network: macOS would ask whoever sits at this computer.
const times: typeof REACH_TIMES = { answer: 200, again: 25, tries: 4 };
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
async function until(check: () => unknown, what = 'it', ms = 3000) {
  for (const end = performance.now() + ms; !check();) { if (performance.now() > end) assert.fail(`Waited too long for ${what}.`); await pause(3); }
}
const at = (address: string, netmask = '255.255.255.0'): NetworkInterfaceInfo[] => [{ address, netmask, family: 'IPv4', mac: '', internal: false, cidr: null }];
const failure = (code: string) => Object.assign(new Error(code), { code });

/** The system’s answer to each datagram: true lets it go. Or a socket that fails in some other way. */
type Answer = true | string | 'never' | 'connect' | 'throws' | 'send throws' | 'emits';
function station(t: TestContext, networks: NodeJS.Dict<NetworkInterfaceInfo[]> | (() => never), answer: (address: string) => Answer, platform: NodeJS.Platform = 'darwin') {
  const tries: string[] = [], open = new Set<EventEmitter>(); let most = 0;
  const socket = () => {
    const probe = new EventEmitter() as EventEmitter & Record<'connect' | 'send' | 'close', (...values: never[]) => void>; let how: Answer = true, connected = false, sent = 0;
    if (answer('') === 'throws') throw failure('EMFILE');
    open.add(probe); most = Math.max(most, open.size);
    probe.connect = (port: number, address: string) => {
      assert.equal(port, 9); tries.push(address); how = answer(address);
      if (how === 'connect') process.nextTick(() => probe.emit('error', failure('ENETUNREACH')));
      else if (how !== 'never') process.nextTick(() => { connected = true; probe.emit('connect'); });
    };
    probe.send = (message: Uint8Array, done: (error: Error | null) => void) => {
      assert.ok(connected && message.length === 0 && ++sent === 1, 'One empty datagram for each socket.');
      if (how === 'send throws') throw failure('ERR_SOCKET_DGRAM_NOT_RUNNING');
      if (how === 'emits') process.nextTick(() => probe.emit('error', failure('ECONNREFUSED')));
      else process.nextTick(done, how === true ? null : failure(how));
    };
    probe.close = () => { assert.ok(open.delete(probe), 'Closed once.'); };
    return probe as unknown as dgram.Socket;
  };
  const warnings = t.mock.method(console, 'warn', () => {}).mock, errors = t.mock.method(console, 'error', () => {}).mock;
  const reach = createRemoteReach({ platform, networks: typeof networks === 'function' ? networks : () => networks, socket, times });
  return { reach, tries, open, warnings, errors, most: () => most };
}

test('only macOS is asked, and only when there is a network', async t => {
  for (const platform of ['win32', 'linux'] as const) {
    const { reach, tries } = station(t, { eth0: at('192.168.1.4') }, () => 'EHOSTUNREACH', platform);
    await reach.check(); assert.deepEqual([platform, reach.issue, tries], [platform, null, []]);
  }
  for (const networks of [{}, { lo0: [{ ...at('127.0.0.1', '255.0.0.0')[0], internal: true }] }, { utun4: at('10.8.0.2') }, { en0: at('203.0.113.7') }, { en0: at('192.168.1.5', '255.255.255.252') }]) {
    const { reach, tries } = station(t, networks, () => 'EHOSTUNREACH');
    await reach.check(); assert.deepEqual([reach.issue, tries], [null, []], JSON.stringify(networks));
  }
});

test('it sends to someone on the same network, never to this computer or where routers are', async t => {
  const own = ['192.168.1.4', '192.168.1.9', '10.20.30.40', '172.16.0.10', '172.16.0.11', '172.16.0.12'];
  const { reach, tries, open } = station(t, { en0: at(own[0]), en1: at(own[1]), en2: at(own[2], '255.0.0.0'), en3: at(own[3], '255.255.255.248'), en4: at(own[4], '255.255.255.248'), en5: at(own[5], '255.255.255.248'), bridge100: at('192.168.2.1'), utun0: at('10.99.0.1') }, () => true);
  assert.deepEqual([reach.issue, tries], [null, []], 'Nothing happens before someone asks.');
  for (let i = 0; i < 60; i++) await reach.check();
  assert.deepEqual([tries.length, open.size], [60 * 7, 0]); assert.ok(new Set(tries).size > 100);
  for (const address of tries) {
    const [a, b, c, d] = address.split('.').map(Number);
    assert.ok(!own.includes(address) && [a, b, c, d].every(part => part >= 0 && part <= 255), address);
    if (a === 192) assert.ok(b === 168 && (c === 1 || c === 2) && d >= 2 && d <= 253, address);
    // A network of six: two addresses may be a router’s, three are this computer’s.
    else if (a === 172) assert.equal(address, '172.16.0.13');
    else assert.equal(a, 10);
  }
  assert.equal(reach.issue, null);
});

test('EHOSTUNREACH on every network is macOS saying no, and nothing else is', async t => {
  const one = { en0: at('192.168.1.4') }, two = { ...one, bridge100: at('192.168.2.1') };
  const blocked = station(t, two, () => 'EHOSTUNREACH'); await blocked.reach.check();
  assert.deepEqual([blocked.reach.issue, blocked.tries.length, blocked.warnings.callCount()], ['mac-permission', 2, 1]);
  const half = station(t, two, address => address.startsWith('192.168.2.') || 'EHOSTUNREACH'); await half.reach.check(); assert.equal(half.reach.issue, null);
  for (const answer of ['EHOSTDOWN', 'ENETUNREACH', 'ENETDOWN', 'ECONNREFUSED', 'EPERM', 'ENOBUFS', 'connect', 'throws', 'send throws', 'emits', 'never'] as Answer[]) {
    const { reach, open } = station(t, one, () => answer), began = performance.now();
    await reach.check(); assert.deepEqual([answer, reach.issue, open.size], [answer, null, 0]); assert.ok(performance.now() - began < 1000, String(answer));
  }
  const { reach } = station(t, () => { throw failure('EIO'); }, () => true); await reach.check(); assert.equal(reach.issue, null);
});

test('it notices by itself when someone allows it, and then leaves the network alone', async t => {
  let answer: Answer = 'EHOSTUNREACH'; const { reach, tries, open, warnings, most } = station(t, { en0: at('10.0.0.5', '255.0.0.0') }, () => answer);
  await Promise.all([reach.check(), reach.check(), reach.check()]);
  assert.deepEqual([reach.issue, tries.length, most()], ['mac-permission', 1, 1], 'One question for everyone who asks at the same time.');
  await until(() => tries.length === 3, 'two more tries'); answer = true;
  await until(() => reach.issue === null, 'the change'); const { length } = tries; assert.ok(new Set(tries).size === length, 'Always a new address.');
  await pause(5 * times.again); assert.deepEqual([tries.length, open.size, warnings.callCount()], [length, 0, 1]);
  // Taken away again: nobody looks for that until someone asks.
  answer = 'EHOSTUNREACH'; await pause(3 * times.again); assert.equal(reach.issue, null);
  await reach.check(); assert.equal(reach.issue, 'mac-permission');
  await until(() => tries.length === length + 1 + times.tries, 'the last try'); await pause(4 * times.again);
  assert.deepEqual([tries.length, reach.issue], [length + 1 + times.tries, 'mac-permission'], 'It doesn’t go on for ever.');
  answer = true; await reach.check(); assert.equal(reach.issue, null);
});

test('with real sockets: a connection, one empty datagram, and nothing left open', async t => {
  const phone = dgram.createSocket('udp4'), heard: number[] = []; phone.on('error', () => {}); phone.on('message', message => heard.push(message.length));
  phone.bind(0, '127.0.0.1'); await once(phone, 'listening'); t.after(() => phone.close());
  const sockets: dgram.Socket[] = [], asked: unknown[] = [];
  const reach = createRemoteReach({ platform: 'darwin', networks: () => ({ en0: at('192.168.1.4') }), times, socket: () => {
    // Only the address is another one: this computer’s own never raises the question.
    const real = dgram.createSocket('udp4'), connect = real.connect.bind(real); sockets.push(real);
    return Object.assign(real, { connect: (...to: unknown[]) => { asked.push(to); connect(phone.address().port, '127.0.0.1'); } });
  } });
  await reach.check(); await until(() => heard.length, 'the datagram'); await pause(30);
  assert.deepEqual([reach.issue, heard, asked.length], [null, [0], 1]);
  assert.throws(() => sockets[0].address(), 'It is closed.');
});
