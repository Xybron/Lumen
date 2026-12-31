import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanRemoteName, describeRemoteAreas, REMOTE_AREA_NAMES, REMOTE_AREAS, remoteAreaOf, remoteAreasOf, remoteEndsAt, remoteTargetOf } from '../../shared/remote-control.js';

const at = (zone: string, run: () => void) => {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try { run(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
};
const local = (value: number | null) => { const date = new Date(value!); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`; };
const ends = (until: 'today' | 'week' | 'off', now: string) => local(remoteEndsAt(until, new Date(now).getTime()));

test('every channel kind belongs to one area, and an unknown kind to none', () => {
  assert.equal(remoteAreaOf('scripture'), 'scripture');
  for (const kind of ['presentation', 'prayer', 'announcement']) assert.equal(remoteAreaOf(kind), 'slides');
  for (const kind of ['timer', 'something-new', 'toString', '__proto__', '', undefined]) assert.equal(remoteAreaOf(kind), null);
  assert.deepEqual(Object.keys(REMOTE_AREA_NAMES), [...REMOTE_AREAS]);
});

test('areas keep their own order and never include anything unknown', () => {
  assert.deepEqual(remoteAreasOf('all'), [...REMOTE_AREAS]);
  assert.deepEqual(remoteAreasOf(['notes', 'scenes', 'root' as never]), ['scenes', 'notes']);
  assert.deepEqual(remoteAreasOf(undefined as never), []);
  assert.deepEqual(remoteAreasOf('scenes' as never), []);
  assert.equal(describeRemoteAreas('all'), 'Everything');
  assert.equal(describeRemoteAreas(['lyrics', 'scenes']), 'Scenes, Lyrics');
  assert.equal(describeRemoteAreas([]), 'Nothing');
});

test('today ends after the night, never in the middle of a late service', () => at('Africa/Accra', () => {
  assert.equal(ends('today', '2026-12-27T08:00'), '2026-12-28 04:00');
  assert.equal(ends('today', '2026-12-31T21:30'), '2027-01-01 04:00');
  assert.equal(ends('today', '2026-12-31T22:30'), '2027-01-02 04:00', 'at least six hours');
  assert.equal(ends('today', '2027-01-01T00:30'), '2027-01-02 04:00', 'made during a watch-night service');
  assert.equal(ends('today', '2026-12-28T04:00'), '2026-12-29 04:00');
  assert.equal(remoteEndsAt('off'), null);
}));

test('seven days still covers the same service a week later', () => at('Africa/Accra', () => {
  for (const made of ['2026-12-27T07:00', '2026-12-27T19:00', '2026-12-28T01:00']) {
    const end = remoteEndsAt('week', new Date(made).getTime())!;
    assert.ok(end >= new Date('2027-01-03T23:00').getTime(), made);
  }
  assert.equal(ends('week', '2026-12-27T07:00'), '2027-01-04 04:00');
}));

test('links end at 4:00 local time where clocks change', () => {
  at('Europe/London', () => { assert.equal(ends('today', '2027-03-27T20:00'), '2027-03-28 04:00'); assert.equal(ends('week', '2027-10-24T09:00'), '2027-11-01 04:00'); });
  at('America/New_York', () => assert.equal(ends('week', '2027-03-07T09:00'), '2027-03-15 04:00'));
});

test('a typed name is one short line of visible text', () => {
  assert.equal(cleanRemoteName('  Grace \n\t Mensah '), 'Grace Mensah');
  assert.equal(cleanRemoteName('Kofi‮ylno daer'), 'Kofi ylno daer', 'text direction can’t be turned around');
  assert.equal(cleanRemoteName('A​dmin﻿'), 'A dmin');
  assert.equal(cleanRemoteName('Akua Ɔpoku-Ɛdu'), 'Akua Ɔpoku-Ɛdu');
  assert.equal([...cleanRemoteName('😀'.repeat(60))].length, 40, 'never half a character');
  for (const nothing of ['', '  ', null, undefined, '​‮']) assert.equal(cleanRemoteName(nothing), '');
  assert.equal(cleanRemoteName(42), '42');
});

test('taps compete only with taps for the same thing', () => {
  const words = [{ do: 'show', channel: 'a', item: { kind: 'slide', id: 'one' } }, { do: 'step', channel: 'a', by: 1, from: '' }, { do: 'hide', channel: 'a', hidden: true }] as const;
  assert.deepEqual([...new Set(words.map(remoteTargetOf))], ['channel:a'], 'Hide, then Send live: the words show.');
  assert.notEqual(remoteTargetOf({ do: 'hide', channel: 'b', hidden: true }), 'channel:a');
  assert.equal(remoteTargetOf({ do: 'take', scene: 'x', how: 'cut', saw: '' }), remoteTargetOf({ do: 'program', channel: 'a', how: 'cut', saw: '' }));
  assert.notEqual(remoteTargetOf({ do: 'audio', source: 'mic', muted: true }), remoteTargetOf({ do: 'audio', source: 'mic', volume: 1 }), 'A late Mute still counts after a newer volume.');
  assert.equal(remoteTargetOf({ do: 'hold', area: 'lyrics', take: true }), 'hold:lyrics');
  assert.equal(remoteTargetOf({ do: 'workflow', run: 'a', step: 1 }), 'workflow', 'Next in a workflow never waits for a Cut, nor the other way round.');
});
