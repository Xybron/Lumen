import assert from 'node:assert/strict';
import test from 'node:test';
import { stationClock } from '../src/remote/clock.js';
import { guard } from '../src/remote/guard.js';

test('an error in what a phone set off ends that one thing and nothing else', async t => {
  const errors: unknown[] = [], consoleError = console.error; console.error = (...values) => { errors.push(values); }; t.after(() => { console.error = consoleError; });
  const ended: string[] = [], heard: number[] = [];
  guard('a frame', (value: number) => { heard.push(value); })(7); assert.deepEqual(heard, [7]);
  guard('a frame', () => { throw new Error('a bug'); }, () => ended.push('now'))();
  guard('a frame', async () => { await null; throw new Error('a late bug'); }, () => ended.push('later'))();
  assert.deepEqual(ended, ['now']); await new Promise(resolve => setTimeout(resolve, 5)); assert.deepEqual(ended, ['now', 'later']);
  guard('a frame', () => { throw new Error('a bug'); }, () => { throw new Error('another while ending'); })();
  assert.equal(errors.length, 4);
});

test('the clock for taps doesn’t follow the computer’s time', async t => {
  const dateNow = Date.now; t.after(() => { Date.now = dateNow; });
  const before = stationClock(); Date.now = () => dateNow() - 600_000; await new Promise(resolve => setTimeout(resolve, 20));
  const passed = stationClock() - before; assert.ok(passed >= 15 && passed < 5000, `${passed} ms`); assert.ok(Number.isSafeInteger(before));
});
