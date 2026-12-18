import assert from 'node:assert/strict';
import test from 'node:test';
import { applySceneHistory, mergeSceneHistory, SceneHistory, sceneHistoryStep, type SceneHistoryStep } from '../../frontend/src/lib/studio/scene-history';
import { sceneHistoryShortcut, sceneHistorySurfaceBlocked, type SceneShortcutKey } from '../../frontend/src/lib/studio/scene-shortcuts';
import type { ProductionState, SceneLayer, StudioScene } from '../../shared/production';

const layer = (id: string, patch: Partial<SceneLayer> = {}): SceneLayer => ({ id, name: id, kind: 'shape', visible: true, locked: false,
  x: 10, y: 10, width: 20, height: 20, opacity: 1, fit: 'cover', text: '', color: '#ffffff', background: '#000000',
  fontSize: 48, fontWeight: 500, align: 'center', radius: 0, ...patch });
const scene = (id: string, layers: SceneLayer[] = [], patch: Partial<StudioScene> = {}): StudioScene => ({ id, name: id, background: '#111111', layers, ...patch });
const production = (patch: Partial<ProductionState> = {}): ProductionState => ({
  version: 1, revision: 1, updatedAt: '2026-12-18T00:00:00.000Z',
  scenes: [scene('a', [layer('title'), layer('logo'), layer('camera', { kind: 'source', sourceId: 'cam' })]), scene('b', [layer('lower')])],
  sources: [{ id: 'cam', name: 'Camera', kind: 'camera', loop: false, audio: { volume: 1, muted: false, mode: 'always', delayMs: 0 } }],
  previewSceneId: 'a', program: null, outputs: [], masterVolume: 1, masterMuted: false, ...patch,
});
const sceneOf = (doc: ProductionState, id: string) => doc.scenes.find(item => item.id === id)!;
const layerOf = (doc: ProductionState, sceneId: string, id: string) => sceneOf(doc, sceneId).layers.find(item => item.id === id)!;
const ids = (items: { id: string }[]) => items.map(item => item.id);
/** As the store does: each edit drafts a copy of the current document and records what it changed. */
function edit(doc: ProductionState, change: (draft: ProductionState) => void) {
  const next = structuredClone(doc); change(next);
  return { next, step: sceneHistoryStep(doc, next) };
}
function apply(doc: ProductionState, step: SceneHistoryStep | null) {
  assert.ok(step, 'expected a recorded step');
  const next = structuredClone(doc);
  return { next, result: applySceneHistory(next, step) };
}

test('a move is one step that undo reverts and redo replays exactly', () => {
  const start = production();
  const { next: moved, step } = edit(start, draft => Object.assign(layerOf(draft, 'a', 'title'), { x: 40, y: 55 }));
  assert.equal(step?.label, 'Move “title”');
  const undone = apply(moved, step);
  assert.deepEqual(undone.next, start);
  assert.deepEqual(undone.result.layerIds, ['title']);
  assert.deepEqual(undone.result.sceneIds, ['a']);
  const redone = apply(undone.next, undone.result.inverse);
  assert.deepEqual(redone.next, moved);
  assert.deepEqual(apply(redone.next, redone.result.inverse).next, start, 'undo again after redo');
});

test('undo re-applies against the current document and keeps newer changes by others', () => {
  const start = production();
  layerOf(start, 'a', 'title').scripture = { body: { color: '#aaaaaa' } };
  const { next: colored, step } = edit(start, draft => {
    layerOf(draft, 'a', 'title').color = '#ff0000';
    layerOf(draft, 'a', 'title').scripture!.body!.color = '#00ff00';
  });
  // Another operator changes other fields, layers and scenes before the undo.
  const { next: shared } = edit(colored, draft => {
    Object.assign(layerOf(draft, 'a', 'title'), { x: 70, scripture: { body: { color: '#00ff00' }, reference: { fontSize: 30 } } });
    layerOf(draft, 'a', 'logo').opacity = .5;
    sceneOf(draft, 'b').background = '#222222';
  });
  const { next } = apply(shared, step);
  const title = layerOf(next, 'a', 'title');
  assert.equal(title.color, '#ffffff');
  assert.deepEqual(title.scripture, { body: { color: '#aaaaaa' }, reference: { fontSize: 30 } }, 'only the element style this step changed returns');
  assert.equal(title.x, 70);
  assert.equal(layerOf(next, 'a', 'logo').opacity, .5);
  assert.equal(sceneOf(next, 'b').background, '#222222');
});

test('Program, screens, sources, audio and choosing Preview are never recorded or replayed', () => {
  const program = scene('a', [layer('title')]);
  const start = production({ program, outputs: [{ id: 'side', name: 'Side', mode: 'scene', scene: program, blanked: false, audioEnabled: true }] });
  for (const change of [
    (draft: ProductionState) => { draft.program = scene('b'); },
    (draft: ProductionState) => { draft.outputs[0].blanked = true; },
    (draft: ProductionState) => { draft.sources[0].audio.muted = true; },
    (draft: ProductionState) => { draft.masterVolume = .4; draft.masterMuted = true; },
    (draft: ProductionState) => { draft.previewSceneId = 'b'; },
    (draft: ProductionState) => { layerOf(draft, 'a', 'camera').tracking = { enabled: true }; },
  ]) assert.equal(edit(start, change).step, null);
  const { next: edited, step } = edit(start, draft => {
    layerOf(draft, 'a', 'title').fontSize = 90;
    draft.sources[0].name = 'Renamed camera';
    draft.masterVolume = .2;
  });
  // Program has moved on since (a Take, routing) by the time the operator presses undo.
  const { next: live } = edit(edited, draft => { draft.program = { ...structuredClone(sceneOf(draft, 'a')), name: 'Taken' }; draft.outputs[0].blanked = true; draft.previewSceneId = 'b'; });
  const { next } = apply(live, step);
  assert.equal(layerOf(next, 'a', 'title').fontSize, 48);
  assert.deepEqual(next.program, live.program, 'Program waits for the next Take');
  assert.deepEqual(next.outputs, live.outputs);
  assert.deepEqual(next.sources, live.sources);
  assert.equal(next.masterVolume, .2);
  assert.equal(next.previewSceneId, 'b');
});

test('a deleted layer returns to its place and an added layer undoes away', () => {
  const start = production();
  const { next: removed, step } = edit(start, draft => { sceneOf(draft, 'a').layers.splice(1, 1); });
  assert.equal(step?.label, 'Delete layer “logo”');
  // A layer added at the top in the meantime keeps its place too.
  const { next: grown } = edit(removed, draft => { sceneOf(draft, 'a').layers.push(layer('later')); });
  const undone = apply(grown, step);
  assert.deepEqual(ids(sceneOf(undone.next, 'a').layers), ['title', 'logo', 'camera', 'later']);
  assert.deepEqual(undone.result.layerIds, ['logo']);
  assert.deepEqual(ids(sceneOf(apply(undone.next, undone.result.inverse).next, 'a').layers), ['title', 'camera', 'later']);

  const { next: added, step: addStep } = edit(start, draft => { sceneOf(draft, 'a').layers.splice(1, 0, layer('text', { kind: 'text', text: 'Hello' })); });
  assert.equal(addStep?.label, 'Add layer “text”');
  const withoutText = apply(added, addStep);
  assert.deepEqual(withoutText.next, start);
  assert.deepEqual(apply(withoutText.next, withoutText.result.inverse).next, added);
});

test('reordering layers or scenes undoes without moving anything added since', () => {
  const start = production();
  const { next: arranged, step } = edit(start, draft => { sceneOf(draft, 'a').layers.reverse(); });
  assert.equal(step?.label, 'Reorder layers');
  const { next: grown } = edit(arranged, draft => { sceneOf(draft, 'a').layers.splice(1, 0, layer('later')); });
  assert.deepEqual(ids(sceneOf(apply(grown, step).next, 'a').layers), ['title', 'later', 'logo', 'camera']);

  const { next: sorted, step: sceneStep } = edit(start, draft => { draft.scenes.reverse(); });
  assert.equal(sceneStep?.label, 'Reorder scenes');
  const undone = apply(sorted, sceneStep);
  assert.deepEqual(ids(undone.next.scenes), ['a', 'b']);
  assert.equal(undone.result.sceneList, true);
});

test('adding or deleting the scene in Preview takes Preview along only while nobody chose another', () => {
  const start = production();
  const { next: added, step } = edit(start, draft => { draft.scenes.push(scene('new')); draft.previewSceneId = 'new'; });
  assert.equal(step?.label, 'Add scene “new”');
  const undone = apply(added, step);
  assert.deepEqual(undone.next, start);
  const redone = apply(undone.next, undone.result.inverse);
  assert.deepEqual(redone.next, added);
  const { next: elsewhere } = edit(added, draft => { draft.previewSceneId = 'b'; });
  assert.equal(apply(elsewhere, step).next.previewSceneId, 'b', 'another chosen scene stays in Preview');

  const { next: deleted, step: deleteStep } = edit(start, draft => { draft.scenes.shift(); draft.previewSceneId = 'b'; });
  assert.equal(deleteStep?.label, 'Delete scene “a”');
  const restored = apply(deleted, deleteStep);
  assert.deepEqual(restored.next, start);
  assert.deepEqual(apply(restored.next, restored.result.inverse).next, deleted);
});

test('undo skips what was removed, locked or orphaned since, and keeps the rest', () => {
  const start = production();
  const { next: moved, step: move } = edit(start, draft => { layerOf(draft, 'a', 'logo').x = 50; });
  const { next: gone } = edit(moved, draft => { sceneOf(draft, 'a').layers = sceneOf(draft, 'a').layers.filter(item => item.id !== 'logo'); });
  assert.equal(apply(gone, move).result.changed, false);

  const { next: recolored, step: color } = edit(start, draft => { Object.assign(layerOf(draft, 'a', 'logo'), { color: '#123456', name: 'Brand' }); });
  const { next: locked } = edit(recolored, draft => { layerOf(draft, 'a', 'logo').locked = true; });
  const lockedUndo = apply(locked, color);
  assert.equal(layerOf(lockedUndo.next, 'a', 'logo').color, '#123456', 'a locked layer keeps its content');
  assert.equal(layerOf(lockedUndo.next, 'a', 'logo').name, 'logo', 'its name may still change');
  const { next: lockedLayer, step: removeLocked } = edit(start, draft => { sceneOf(draft, 'a').layers.push(layer('extra')); });
  const { next: thenLocked } = edit(lockedLayer, draft => { layerOf(draft, 'a', 'extra').locked = true; });
  assert.equal(apply(thenLocked, removeLocked).result.changed, false, 'undo never deletes a locked layer');

  // Removing a source removes its layers everywhere; undo must not bring them back.
  const { next: withoutCamera, step: deleteCamera } = edit(start, draft => { sceneOf(draft, 'a').layers.pop(); });
  const { next: sourceRemoved } = edit(withoutCamera, draft => { draft.sources = []; });
  assert.equal(apply(sourceRemoved, deleteCamera).result.changed, false);
  const { next: noScene, step: deleteScene } = edit(start, draft => { draft.scenes.shift(); });
  const { next: noSource } = edit(noScene, draft => { draft.sources = []; });
  assert.deepEqual(ids(sceneOf(apply(noSource, deleteScene).next, 'a').layers), ['title', 'logo']);
  const { next: retargeted, step: retarget } = edit(start, draft => { draft.sources.push({ ...draft.sources[0], id: 'cam2' }); layerOf(draft, 'a', 'camera').sourceId = 'cam2'; });
  const { next: originalGone } = edit(retargeted, draft => { draft.sources = draft.sources.filter(source => source.id !== 'cam'); });
  assert.equal(apply(originalGone, retarget).result.changed, false);
});

test('a burst from one control is one step; pauses, other controls and plain edits are separate', () => {
  const history = new SceneHistory(100, 1000);
  let doc = production();
  const start = doc;
  const nudge = (dx: number, dy: number, at: number) => {
    const { next, step } = edit(doc, draft => { const title = layerOf(draft, 'a', 'title'); title.x += dx; title.y += dy; });
    doc = next; history.record(step!, 'nudge:a:title', at);
  };
  nudge(1, 0, 0); nudge(1, 0, 300); nudge(0, 1, 1200);
  assert.equal(history.size('undo'), 1);
  const merged = apply(doc, history.peek('undo'));
  assert.deepEqual(merged.next, start, 'one undo returns the whole burst');
  nudge(1, 0, 2300);
  assert.equal(history.size('undo'), 2, 'a pause starts a new step');
  const color = edit(doc, draft => { layerOf(draft, 'a', 'title').color = '#ff0000'; });
  doc = color.next; history.record(color.step!, 'layer:a:title:color', 2400);
  nudge(1, 0, 2500);
  assert.equal(history.size('undo'), 4, 'another control ends the burst');
  const drag = edit(doc, draft => { layerOf(draft, 'a', 'title').x = 5; });
  history.record(drag.step!, undefined, 2600);
  history.record(edit(drag.next, draft => { layerOf(draft, 'a', 'title').x = 6; }).step!, undefined, 2700);
  assert.equal(history.size('undo'), 6, 'separate drags stay separate');
});

test('redo lasts until a new edit, and a step leaves its stack only after its save', () => {
  const history = new SceneHistory(3);
  const steps = ['one', 'two', 'three', 'four'].map(label => ({ label, ops: [{ type: 'set' as const, sceneId: 'a', path: ['name'], value: label }] }));
  for (const step of steps) history.record(step);
  assert.equal(history.size('undo'), 3, 'the oldest step goes past the limit');
  const top = history.peek('undo')!;
  assert.equal(top.label, 'four');
  assert.equal(history.peek('undo'), top, 'a failed save leaves the step to try again');
  const inverse = { label: 'four', ops: [{ type: 'set' as const, sceneId: 'a', path: ['name'], value: 'after' }] };
  history.settle('undo', top, inverse);
  assert.equal(history.peek('redo'), inverse);
  assert.equal(history.peek('undo')?.label, 'three');
  history.settle('redo', inverse, steps[3]);
  assert.equal(history.peek('undo'), steps[3]);
  history.settle('undo', steps[3], inverse);
  history.record(steps[0]);
  assert.equal(history.size('redo'), 0, 'a new edit ends redo');
  history.settle('undo', steps[0], null);
  assert.equal(history.size('redo'), 0, 'nothing left to change leaves nothing to redo');
  history.clear();
  assert.equal(history.peek('undo'), null);
});

test('merging keeps each field’s oldest value and never merges structure', () => {
  const set = (path: string[], value: unknown) => ({ type: 'set' as const, sceneId: 'a', layerId: 'title', path, value });
  const merged = mergeSceneHistory({ label: 'Edit', ops: [set(['scripture', 'body', 'color'], '#fff'), set(['x'], 10)] },
    { label: 'Edit', ops: [set(['x'], 11), set(['scripture'], { body: { color: '#f00' } }), set(['scripture', 'body', 'fontSize'], 40)] });
  assert.deepEqual(merged?.ops, [set(['scripture'], { body: { color: '#f00' } }), set(['scripture', 'body', 'fontSize'], 40), set(['scripture', 'body', 'color'], '#fff'), set(['x'], 10)]);
  assert.equal(mergeSceneHistory({ label: 'Add', ops: [{ type: 'remove-layer', sceneId: 'a', layerId: 'x' }] }, { label: 'Edit', ops: [set(['x'], 1)] }), null);
});

test('labels name the action and its layer or scene', () => {
  const start = production();
  const label = (change: (draft: ProductionState) => void) => edit(start, change).step?.label;
  assert.equal(label(draft => { Object.assign(layerOf(draft, 'a', 'title'), { width: 40, x: 5 }); }), 'Resize “title”');
  assert.equal(label(draft => { layerOf(draft, 'a', 'title').name = 'Heading'; }), 'Rename layer “Heading”');
  assert.equal(label(draft => { layerOf(draft, 'a', 'title').visible = false; }), 'Hide “title”');
  assert.equal(label(draft => { layerOf(draft, 'a', 'title').locked = true; }), 'Lock “title”');
  assert.equal(label(draft => { layerOf(draft, 'a', 'title').fontSize = 60; }), 'Edit “title”');
  assert.equal(label(draft => { sceneOf(draft, 'b').name = 'Welcome'; }), 'Rename scene “Welcome”');
  assert.equal(label(draft => { sceneOf(draft, 'b').background = '#000000'; }), 'Edit scene “b”');
});

const key = (patch: Partial<SceneShortcutKey & { key: string }> = {}) =>
  ({ key: 'z', code: 'KeyZ', ctrlKey: false, metaKey: true, shiftKey: false, altKey: false, ...patch });
test('⌘Z and Ctrl+Z undo; adding Shift, or Ctrl+Y on Windows, redoes', () => {
  assert.equal(sceneHistoryShortcut(key(), true), 'undo');
  assert.equal(sceneHistoryShortcut(key({ key: 'Z', shiftKey: true }), true), 'redo');
  assert.equal(sceneHistoryShortcut(key({ metaKey: false, ctrlKey: true }), false), 'undo');
  assert.equal(sceneHistoryShortcut(key({ metaKey: false, ctrlKey: true, key: 'Z', shiftKey: true }), false), 'redo');
  assert.equal(sceneHistoryShortcut(key({ metaKey: false, ctrlKey: true, key: 'y', code: 'KeyY' }), false), 'redo');
  assert.equal(sceneHistoryShortcut(key({ metaKey: false, ctrlKey: true, key: 'y', code: 'KeyY' }), true), null, 'Ctrl+Y is not redo on a Mac');
  assert.equal(sceneHistoryShortcut(key({ key: 'y', code: 'KeyY' }), true), null, '⌘Y stays the browser’s');
  assert.equal(sceneHistoryShortcut(key({ key: 'я' }), false), 'undo', 'a non-Latin layout uses the Z key');
  assert.equal(sceneHistoryShortcut(key({ key: ';', code: 'KeyZ' }), true), null, 'Dvorak’s ; key is not Z');
  for (const other of [key({ metaKey: false }), key({ ctrlKey: true }), key({ altKey: true }), key({ isComposing: true }),
    key({ getModifierState: name => name === 'AltGraph' }), key({ key: 'x', code: 'KeyX' })]) assert.equal(sceneHistoryShortcut(other, true), null);
});

type Root = Pick<Document, 'querySelector' | 'querySelectorAll'>;
/** A stand-in element that matches selectors by tag, input type, role and contenteditable,
 * then asks its parent. `popover` marks Reka's positioned popover content. */
function element(kind: { tag?: string; type?: string; role?: string; editable?: boolean; popover?: boolean }, parent?: Element): Element {
  const self = {
    type: kind.type,
    closest: (selector: string): unknown => selector.split(',').map(part => part.trim()).some(part => part === kind.tag ||
      (kind.editable && part.startsWith('[contenteditable]')) || (!!kind.role && part.startsWith(`[role="${kind.role}"]`))) ? self : parent?.closest(selector) ?? null,
    matches: (selector: string) => !!kind.popover && selector.includes('[data-reka-popper-content-wrapper]'),
  };
  return self as unknown as Element;
}
const openSurfaces = (...open: Element[]) => ({ querySelector: () => open[0] ?? null, querySelectorAll: () => open }) as unknown as Root;
const none = openSurfaces();
test('text fields keep their own undo; controls and popovers undo the scene; modals and menus block it', () => {
  for (const field of [element({ tag: 'input', type: 'text' }), element({ tag: 'input', type: 'number' }), element({ tag: 'input', type: 'search' }),
    element({ tag: 'textarea' }), element({ editable: true }), element({ role: 'textbox' }), element({ role: 'menuitem' })]) {
    assert.equal(sceneHistorySurfaceBlocked(field, none, false), true);
  }
  for (const control of [null, element({ tag: 'input', type: 'range' }), element({ tag: 'input', type: 'color' }), element({ tag: 'input', type: 'checkbox' }),
    element({ tag: 'select' }), element({ tag: 'button' }), element({ role: 'slider' })]) {
    assert.equal(sceneHistorySurfaceBlocked(control, none, false), false);
  }
  const dialog = element({ role: 'dialog' }), menu = element({ role: 'menu' }), popover = element({ role: 'dialog', popover: true });
  assert.equal(sceneHistorySurfaceBlocked(element({ tag: 'button' }), openSurfaces(dialog), false), true, 'an open modal dialog blocks undo');
  assert.equal(sceneHistorySurfaceBlocked(element({ tag: 'button' }, dialog), openSurfaces(dialog), false), true);
  assert.equal(sceneHistorySurfaceBlocked(dialog, none, false), true);
  assert.equal(sceneHistorySurfaceBlocked(element({ tag: 'button' }), openSurfaces(menu), false), true, 'an open menu blocks undo');
  // A colour or fill popover edits the scene live, so ⌘Z right after a colour change undoes it.
  assert.equal(sceneHistorySurfaceBlocked(element({ role: 'slider' }, popover), openSurfaces(popover), false), false);
  assert.equal(sceneHistorySurfaceBlocked(element({ tag: 'button' }), openSurfaces(popover), false), false);
  assert.equal(sceneHistorySurfaceBlocked(element({ tag: 'input', type: 'text' }, popover), openSurfaces(popover), false), true, 'its hex field keeps text undo');
  assert.equal(sceneHistorySurfaceBlocked(element({ tag: 'button' }, popover), openSurfaces(popover, dialog), false), true, 'a popover over a modal yields to the modal');
  assert.equal(sceneHistorySurfaceBlocked(null, none, true), true, 'an animation rehearsal blocks undo');
});
