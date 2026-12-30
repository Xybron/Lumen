import assert from 'node:assert/strict';
import test from 'node:test';
import { arrowStep } from '../../frontend/src/lib/keyboard-scope';
import { shortcutSections } from '../../frontend/src/lib/keyboard-shortcuts';
import { downSendsPrepared } from '../../frontend/src/lib/worship/live-step';
import { ContentSchema } from '../src/schema.js';
import type { WorshipWorkspace } from '../../shared/worship';

/** A stand-in for the element with the focus: `is` lists what it, or something around it, matches. */
const press = (key: string, is: string[] = [], keys: Partial<KeyboardEvent> = {}) => ({
  key, defaultPrevented: false, isComposing: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...keys,
  target: { closest: (selector: string) => selector.split(', ').some(part => is.includes(part)) ? {} : null },
}) as unknown as KeyboardEvent;
const noPopup = () => false;

test('Up and Down are a page command from a row, a button or the page itself', () => {
  for (const focus of [[], ['button'], ['[role="option"]', 'button'], ['a'], ['[role="button"]']]) {
    assert.equal(arrowStep(press('ArrowDown', focus), noPopup), 1);
    assert.equal(arrowStep(press('ArrowUp', focus), noPopup), -1);
  }
  for (const key of ['ArrowLeft', 'ArrowRight', 'Enter', ' ', 'j', 'PageDown']) assert.equal(arrowStep(press(key), noPopup), 0, key);
});

test('Up and Down are never a page command while someone types, in a menu or dialog, or with other keys', () => {
  for (const field of ['input', 'textarea', 'select', '[contenteditable]:not([contenteditable="false"])', '[role="textbox"]', '[role="combobox"]', '[role="slider"]', '[role="spinbutton"]', '[role="tab"]', '[role="radio"]', '[role="menuitem"]', '[aria-haspopup="menu"]', 'video'])
    assert.equal(arrowStep(press('ArrowDown', [field]), noPopup), 0, field);
  assert.equal(arrowStep(press('ArrowDown'), () => true), 0, 'with a popup open');
  for (const other of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'isComposing', 'defaultPrevented']) assert.equal(arrowStep(press('ArrowDown', [], { [other]: true }), noPopup), 0, other);
});

test('Down sends what is Prepared only when nothing is on screen', () => {
  const cue = (verse: number, takenAt: string) => ({ selection: { kind: 'scripture' as const, versionId: 'KJV', book: 43, chapter: 3, verse }, title: '', text: '', reference: '', attribution: '', takenAt });
  const state = (live: WorshipWorkspace['live'], blanked = false) => ({ live, blanked });
  const earlier = cue(16, '2026-01-01T10:00:00.000Z'), live = cue(17, '2026-01-01T10:01:00.000Z'), later = cue(20, '2026-01-01T10:02:00.000Z');
  assert.equal(downSendsPrepared(state(null), earlier), true, 'nothing was live yet');
  assert.equal(downSendsPrepared(state(null), null), false); assert.equal(downSendsPrepared(undefined, earlier), false);
  assert.equal(downSendsPrepared(state(live), later), false, 'the reading goes on while something else waits in Prepared');
  assert.equal(downSendsPrepared(state(live, true), later), true, 'cleared, then prepared');
  assert.equal(downSendsPrepared(state(live, true), earlier), false, 'cleared during a reading: Prepared is still where it began');
  assert.equal(downSendsPrepared(state(live, true), { ...live, takenAt: later.takenAt }), false, 'the same verse again');
});

test('the shortcuts list says which keys wait for the setting, and stations start without it', () => {
  const rows = shortcutSections('pc').flatMap(section => section.groups.flatMap(group => group.rows.filter(row => row.setting).map(row => [section.id, row.setting, ...row.keys])));
  assert.deepEqual(rows, [['presentation', 'arrowKeysLive', 'up', 'down'], ['worship', 'arrowKeysLive', 'up', 'down']]);
  const blank = { version: 2, updatedAt: '2026-01-01T00:00:00.000Z', music: {} };
  assert.equal('arrowKeysLive' in ContentSchema.parse({ ...blank, settings: {} }).settings, false);
  assert.equal(ContentSchema.parse({ ...blank, settings: { arrowKeysLive: true } }).settings.arrowKeysLive, true);
});
