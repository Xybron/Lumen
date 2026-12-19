import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ProTimeMeter, TICK_MS } from '../src/pro-time.js';
import { testTempDir } from '../../scripts/test-temp.mjs';
import type { ProTimeGrant } from '../../shared/distribution.js';

const grant = (usedSeconds: number, allowanceSeconds = 3600): ProTimeGrant =>
  ({ allowanceSeconds, usedSeconds, graceSeconds: 3 * 3600, graceUntil: null, aiQuickSeconds: 60, aiLongSeconds: 300, cloudPaused: false, resetsAt: 0 });

test('Pro time runs only while Listen or Remote Control works', async () => {
  const directory = await testTempDir('lumen-pro-time-'), file = path.join(directory, 'pro-time.json');
  let now = 1_000_000, listening = false, streams = 0;
  const meter = new ProTimeMeter(file, () => now);
  await meter.load('device-a');
  meter.setProbes({ listening: () => listening, cloudStreams: () => streams });
  now += TICK_MS; meter.tick(grant(0));
  assert.deepEqual(meter.usage(), { proSeconds: 0, cloudListenSeconds: 0 }, 'idle time is free');
  listening = true; streams = 2;
  now += TICK_MS; meter.tick(grant(0));
  assert.deepEqual(meter.usage(), { proSeconds: 15, cloudListenSeconds: 30 }, 'Pro time counts once; each Cloud stream counts for cost');
  meter.remoteUsed(); now += TICK_MS; meter.tick(grant(0));
  assert.equal(meter.usage().proSeconds, 30, 'Listen and Remote Control together still count once');
  now += 10 * 60_000; meter.tick(grant(0));
  assert.equal(meter.usage().proSeconds, 60, 'a stalled timer (sleep) counts at most two ticks');
  listening = false; streams = 0;
  now += TICK_MS; assert.equal(meter.tick(grant(0)), true, 'phone seen 11 minutes ago is idle: use stopped');
  assert.equal(meter.tick(grant(0)), false);
  assert.equal(meter.remainingSeconds(grant(0)), 3600 - 60, 'unreported use counts against the meter');
  await meter.reported(60);
  assert.equal(meter.remainingSeconds(grant(60)), 3600 - 60, 'reported use is not counted twice');
  const reopened = new ProTimeMeter(file, () => now); await reopened.load('device-a');
  assert.deepEqual(reopened.usage(), { proSeconds: 60, cloudListenSeconds: 120 }, 'counters survive a restart');
  const activated = new ProTimeMeter(file, () => now); await activated.load('device-b');
  assert.deepEqual(activated.usage(), { proSeconds: 0, cloudListenSeconds: 0 }, 'a new activation starts its own counters');
  assert.match(await fs.readFile(file, 'utf8'), /device-b/);
});

test('running out never cuts off a running service, and grace happens once', async () => {
  const directory = await testTempDir('lumen-pro-time-');
  let now = 5_000_000, listening = false;
  const meter = new ProTimeMeter(path.join(directory, 'pro-time.json'), () => now);
  await meter.load('device-a');
  meter.setProbes({ listening: () => listening, cloudStreams: () => 0 });
  assert.equal(meter.allows('ai-writing', grant(0)), true);
  assert.equal(meter.allows('listen', null), false, 'no Pro time in the license: locked');
  assert.equal(meter.allows('listen', grant(3600)), false, 'out of time with nothing running: locked');
  listening = true;
  assert.equal(meter.allows('listen', grant(3600)), true, 'a session running when time ran out continues');
  assert.equal(meter.allows('ai-writing', grant(3600)), false, 'new AI jobs stop at zero');
  assert.equal(meter.allows('remote', grant(3600)), false, 'a phone not in use is not part of the service');
  meter.remoteUsed();
  assert.equal(meter.allows('remote', grant(3600)), true, 'a phone in use keeps working during grace');
  now += 3 * 3600_000;
  assert.equal(meter.allows('listen', grant(3600)), false, 'grace ends after three hours');
  listening = false; now += TICK_MS; meter.tick(grant(3600)); listening = true;
  assert.equal(meter.allows('listen', grant(3600)), false, 'stopping and starting again does not restart grace');
  now += TICK_MS; meter.tick(grant(0, 7200));
  assert.equal(meter.allows('listen', grant(0, 7200)), true, 'more time (or an upgrade) unlocks again');
  assert.equal(meter.graceEndsAt(grant(0, 7200)), null, 'and clears the old grace');
});
