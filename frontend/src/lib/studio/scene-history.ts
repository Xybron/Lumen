import type { ProductionState, SceneLayer, StudioScene } from '../../../../shared/production';

// Undo history for Studio scene design, kept only by the tab that made the
// edits. A step is applied as a normal save against the current document, so
// it changes draft scenes alone: Program still waits for the next Take, and
// sources, audio, routing and Takes are never undone or replayed. Each step is
// recorded field by field, so undo leaves other operators' newer changes to
// other fields, layers and scenes in place.

export const SCENE_HISTORY_LIMIT = 100;
/** Saves from one control (a slider drag, a burst of nudges) this close together are one step. */
export const SCENE_HISTORY_MERGE_MS = 1000;
const MAX_SCENES = 60, MAX_LAYERS = 40;
// Tracking changes live through its own command and is never undone.
const IGNORED_LAYER_KEYS = new Set(['id', 'tracking']), IGNORED_SCENE_KEYS = new Set(['id', 'layers']);
// A locked layer keeps its content and geometry, as in the inspector.
const LOCKED_LAYER_KEYS = new Set(['name', 'visible', 'locked']);

type Values = Record<string, unknown>;
interface Place { index: number; afterId: string | null; beforeId: string | null }
type SetOp = { type: 'set'; sceneId: string; layerId?: string; path: string[]; value?: unknown };
export type SceneHistoryOp = SetOp
  | ({ type: 'insert-layer'; sceneId: string; layer: SceneLayer } & Place)
  | { type: 'remove-layer'; sceneId: string; layerId: string }
  | { type: 'order-layers'; sceneId: string; order: string[] }
  | ({ type: 'insert-scene'; scene: StudioScene } & Place)
  | { type: 'remove-scene'; sceneId: string }
  | { type: 'order-scenes'; order: string[] };
export interface SceneHistoryStep {
  label: string;
  ops: SceneHistoryOp[];
  /** Preview returns with a step that adds or deletes scenes, unless another scene was chosen since. */
  preview?: { value: string | null; expect: string | null };
}
export interface SceneHistoryResult {
  /** The step that reverses this one, read from the document it was applied to. */
  inverse: SceneHistoryStep;
  changed: boolean;
  /** Scenes whose settings or layers changed. */
  sceneIds: string[];
  /** Layers that changed, returned or were removed. */
  layerIds: string[];
  /** Scenes were added, deleted or reordered. */
  sceneList: boolean;
}
export type SceneHistoryDirection = 'undo' | 'redo';

function isValues(value: unknown): value is Values {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** JSON equality, where a missing key equals an undefined one. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, index) => sameValue(item, b[index]));
  if (!isValues(a) || !isValues(b)) return false;
  for (const key in a) if (!sameValue(a[key], b[key])) return false;
  for (const key in b) if (!(key in a) && b[key] !== undefined) return false;
  return true;
}
function copy<T>(value: T): T { return value === undefined ? value : structuredClone(value); }
function place(items: readonly { id: string }[], index: number): Place {
  return { index, afterId: items[index - 1]?.id ?? null, beforeId: items[index + 1]?.id ?? null };
}
/** Back beside the neighbour it had, even when other items moved since. */
function insertionIndex(items: readonly { id: string }[], at: Place): number {
  if (at.afterId === null) return 0;
  const after = items.findIndex(item => item.id === at.afterId);
  if (after >= 0) return after + 1;
  const before = at.beforeId === null ? -1 : items.findIndex(item => item.id === at.beforeId);
  return before >= 0 ? before : Math.min(at.index, items.length);
}
function orderChanged(before: readonly { id: string }[], after: readonly { id: string }[]): boolean {
  const kept = new Set(after.map(item => item.id));
  const from = before.filter(item => kept.has(item.id));
  const present = new Set(from.map(item => item.id));
  const to = after.filter(item => present.has(item.id));
  return from.some((item, index) => item.id !== to[index].id);
}
/** Orders the listed items; anything added since keeps its slot. */
function reorder<T extends { id: string }>(items: T[], order: readonly string[]): T[] {
  const rank = new Map(order.map((id, index) => [id, index]));
  const ranked = items.filter(item => rank.has(item.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  let next = 0;
  return items.map(item => rank.has(item.id) ? ranked[next++] : item);
}
function diffValues(before: Values, after: Values, path: string[], ignored: ReadonlySet<string>, emit: (path: string[], value: unknown) => void) {
  const visit = (key: string) => {
    if (!path.length && ignored.has(key)) return;
    const was = before[key], now = after[key];
    if (sameValue(was, now)) return;
    if (isValues(was) && isValues(now)) diffValues(was, now, [...path, key], ignored, emit);
    else emit([...path, key], copy(was));
  };
  for (const key in before) visit(key);
  for (const key in after) if (!(key in before)) visit(key);
}
function diffScene(before: StudioScene, after: StudioScene, ops: SceneHistoryOp[]) {
  const sceneId = before.id;
  diffValues(before as unknown as Values, after as unknown as Values, [], IGNORED_SCENE_KEYS, (path, value) => ops.push({ type: 'set', sceneId, path, value }));
  const beforeIds = new Set(before.layers.map(layer => layer.id)), afterLayers = new Map(after.layers.map(layer => [layer.id, layer]));
  for (const layer of after.layers) if (!beforeIds.has(layer.id)) ops.push({ type: 'remove-layer', sceneId, layerId: layer.id });
  before.layers.forEach((layer, index) => {
    if (!afterLayers.has(layer.id)) ops.push({ type: 'insert-layer', sceneId, layer: copy(layer), ...place(before.layers, index) });
  });
  if (orderChanged(before.layers, after.layers)) ops.push({ type: 'order-layers', sceneId, order: before.layers.map(layer => layer.id) });
  for (const layer of before.layers) {
    const next = afterLayers.get(layer.id);
    if (next) diffValues(layer as unknown as Values, next as unknown as Values, [], IGNORED_LAYER_KEYS,
      (path, value) => ops.push({ type: 'set', sceneId, layerId: layer.id, path, value }));
  }
}

function quoted(name: string | undefined) {
  const trimmed = name?.trim() ?? '';
  return trimmed ? ` “${trimmed.length > 40 ? `${trimmed.slice(0, 39)}…` : trimmed}”` : '';
}
function describe(ops: SceneHistoryOp[], before: ProductionState, after: ProductionState): string {
  const scene = (id: string) => after.scenes.find(item => item.id === id) ?? before.scenes.find(item => item.id === id);
  const layer = (sceneId: string, id: string) => after.scenes.find(item => item.id === sceneId)?.layers.find(item => item.id === id)
    ?? before.scenes.find(item => item.id === sceneId)?.layers.find(item => item.id === id);
  const count = (type: SceneHistoryOp['type']) => ops.filter(op => op.type === type).length;
  const first = <T extends SceneHistoryOp['type']>(type: T) => ops.find(op => op.type === type) as Extract<SceneHistoryOp, { type: T }>;
  if (count('remove-scene')) return count('remove-scene') > 1 ? `Add ${count('remove-scene')} scenes` : `Add scene${quoted(scene(first('remove-scene').sceneId)?.name)}`;
  if (count('insert-scene')) return count('insert-scene') > 1 ? `Delete ${count('insert-scene')} scenes` : `Delete scene${quoted(first('insert-scene').scene.name)}`;
  if (count('order-scenes')) return 'Reorder scenes';
  if (count('remove-layer')) {
    const added = first('remove-layer');
    return count('remove-layer') > 1 ? `Add ${count('remove-layer')} layers` : `Add layer${quoted(layer(added.sceneId, added.layerId)?.name)}`;
  }
  if (count('insert-layer')) return count('insert-layer') > 1 ? `Delete ${count('insert-layer')} layers` : `Delete layer${quoted(first('insert-layer').layer.name)}`;
  if (count('order-layers')) return 'Reorder layers';
  const sets = ops as SetOp[], target = sets[0];
  if (sets.some(op => op.sceneId !== target.sceneId)) return 'Edit scenes';
  if (sets.some(op => op.layerId !== target.layerId)) return `Edit scene${quoted(scene(target.sceneId)?.name)}`;
  const keys = new Set(sets.map(op => op.path[0]));
  const only = (...allowed: string[]) => [...keys].every(key => allowed.includes(key));
  if (!target.layerId) return only('name') ? `Rename scene${quoted(scene(target.sceneId)?.name)}` : `Edit scene${quoted(scene(target.sceneId)?.name)}`;
  const current = layer(target.sceneId, target.layerId), name = quoted(current?.name);
  if (only('x', 'y')) return `Move${name}`;
  if (only('x', 'y', 'width', 'height')) return `Resize${name}`;
  if (only('name')) return `Rename layer${name}`;
  if (only('visible')) return `${current?.visible ? 'Show' : 'Hide'}${name}`;
  if (only('locked')) return `${current?.locked ? 'Lock' : 'Unlock'}${name}`;
  return `Edit${name}`;
}

/** The step that undoes an edit, or null when the edit changed no scene design. */
export function sceneHistoryStep(before: ProductionState, after: ProductionState): SceneHistoryStep | null {
  const ops: SceneHistoryOp[] = [];
  const beforeIds = new Set(before.scenes.map(scene => scene.id)), afterScenes = new Map(after.scenes.map(scene => [scene.id, scene]));
  for (const scene of after.scenes) if (!beforeIds.has(scene.id)) ops.push({ type: 'remove-scene', sceneId: scene.id });
  before.scenes.forEach((scene, index) => {
    if (!afterScenes.has(scene.id)) ops.push({ type: 'insert-scene', scene: copy(scene), ...place(before.scenes, index) });
  });
  if (orderChanged(before.scenes, after.scenes)) ops.push({ type: 'order-scenes', order: before.scenes.map(scene => scene.id) });
  for (const scene of before.scenes) {
    const next = afterScenes.get(scene.id);
    if (next) diffScene(scene, next, ops);
  }
  if (!ops.length) return null;
  const step: SceneHistoryStep = { label: describe(ops, before, after), ops };
  // Choosing Preview alone is not a design edit, but a step that adds or
  // deletes the scene in Preview takes Preview with it.
  if (ops.some(op => op.type === 'insert-scene' || op.type === 'remove-scene') && before.previewSceneId !== after.previewSceneId) {
    step.preview = { value: before.previewSceneId, expect: after.previewSceneId };
  }
  return step;
}

function applyOp(draft: ProductionState, op: SceneHistoryOp): SceneHistoryOp | null {
  const sources = () => new Set(draft.sources.map(source => source.id));
  if (op.type === 'insert-scene') {
    if (draft.scenes.length >= MAX_SCENES || draft.scenes.some(scene => scene.id === op.scene.id)) return null;
    const scene = copy(op.scene), available = sources();
    // Removing a source removes its layers everywhere; a returning scene must not bring them back.
    scene.layers = scene.layers.filter(layer => layer.kind !== 'source' || !layer.sourceId || available.has(layer.sourceId));
    draft.scenes.splice(insertionIndex(draft.scenes, op), 0, scene);
    return { type: 'remove-scene', sceneId: scene.id };
  }
  if (op.type === 'remove-scene') {
    const index = draft.scenes.findIndex(scene => scene.id === op.sceneId);
    if (index < 0) return null;
    const at = place(draft.scenes, index);
    const [scene] = draft.scenes.splice(index, 1);
    return { type: 'insert-scene', scene, ...at };
  }
  if (op.type === 'order-scenes') {
    const next = reorder(draft.scenes, op.order);
    if (next.every((scene, index) => scene === draft.scenes[index])) return null;
    const order = draft.scenes.map(scene => scene.id);
    draft.scenes = next;
    return { type: 'order-scenes', order };
  }
  const scene = draft.scenes.find(item => item.id === op.sceneId);
  if (!scene) return null;
  if (op.type === 'insert-layer') {
    const sourceId = op.layer.kind === 'source' ? op.layer.sourceId : undefined;
    if (scene.layers.length >= MAX_LAYERS || scene.layers.some(layer => layer.id === op.layer.id) || (sourceId && !sources().has(sourceId))) return null;
    scene.layers.splice(insertionIndex(scene.layers, op), 0, copy(op.layer));
    return { type: 'remove-layer', sceneId: scene.id, layerId: op.layer.id };
  }
  if (op.type === 'remove-layer') {
    const index = scene.layers.findIndex(layer => layer.id === op.layerId);
    if (index < 0 || scene.layers[index].locked) return null;
    const at = place(scene.layers, index);
    const [layer] = scene.layers.splice(index, 1);
    return { type: 'insert-layer', sceneId: scene.id, layer, ...at };
  }
  if (op.type === 'order-layers') {
    const next = reorder(scene.layers, op.order);
    if (next.every((layer, index) => layer === scene.layers[index])) return null;
    const order = scene.layers.map(layer => layer.id);
    scene.layers = next;
    return { type: 'order-layers', sceneId: scene.id, order };
  }
  const [root] = op.path;
  let target = scene as unknown as Values;
  if (op.layerId) {
    const layer = scene.layers.find(item => item.id === op.layerId);
    if (!layer || IGNORED_LAYER_KEYS.has(root) || (layer.locked && !LOCKED_LAYER_KEYS.has(root))) return null;
    if (root === 'sourceId' && op.path.length === 1 && typeof op.value === 'string' && !sources().has(op.value)) return null;
    target = layer as unknown as Values;
  } else if (IGNORED_SCENE_KEYS.has(root)) return null;
  for (const key of op.path.slice(0, -1)) {
    const child = target[key];
    if (!isValues(child)) return null;
    target = child;
  }
  const key = op.path[op.path.length - 1], current = target[key];
  if (sameValue(current, op.value)) return null;
  if (op.value === undefined) delete target[key];
  else target[key] = copy(op.value);
  return { ...op, value: current };
}

/** Applies a step to a draft of the current document and reads back its reverse. */
export function applySceneHistory(draft: ProductionState, step: SceneHistoryStep): SceneHistoryResult {
  const inverse: SceneHistoryOp[] = [], sceneIds = new Set<string>(), layerIds = new Set<string>();
  const preview = draft.previewSceneId;
  let sceneList = false;
  for (const op of step.ops) {
    const reverse = applyOp(draft, op);
    if (!reverse) continue;
    inverse.unshift(reverse);
    if (op.type === 'insert-scene' || op.type === 'remove-scene' || op.type === 'order-scenes') { sceneList = true; continue; }
    sceneIds.add(op.sceneId);
    if (op.type === 'set' && op.layerId) layerIds.add(op.layerId);
    else if (op.type === 'insert-layer') layerIds.add(op.layer.id);
    else if (op.type === 'remove-layer') layerIds.add(op.layerId);
  }
  const target = step.preview;
  if (target && draft.previewSceneId === target.expect && (target.value === null || draft.scenes.some(scene => scene.id === target.value))) {
    draft.previewSceneId = target.value;
  }
  if (draft.previewSceneId !== null && !draft.scenes.some(scene => scene.id === draft.previewSceneId)) draft.previewSceneId = draft.scenes[0]?.id ?? null;
  const reverse: SceneHistoryStep = { label: step.label, ops: inverse };
  if (draft.previewSceneId !== preview) reverse.preview = { value: preview, expect: draft.previewSceneId };
  return { inverse: reverse, changed: inverse.length > 0, sceneIds: [...sceneIds], layerIds: [...layerIds], sceneList };
}

/** Folds a newer step from the same control into the older one, so one undo reverts both. */
export function mergeSceneHistory(older: SceneHistoryStep, newer: SceneHistoryStep): SceneHistoryStep | null {
  if (older.preview || newer.preview || ![...older.ops, ...newer.ops].every(op => op.type === 'set')) return null;
  const kept = older.ops as SetOp[];
  // The older step runs last, so a field it restores needs no earlier write.
  const covered = (op: SetOp) => kept.some(earlier => earlier.sceneId === op.sceneId && earlier.layerId === op.layerId &&
    earlier.path.length <= op.path.length && earlier.path.every((key, index) => key === op.path[index]));
  return { label: older.label, ops: [...(newer.ops as SetOp[]).filter(op => !covered(op)), ...kept] };
}

/** Undo and redo stacks for one tab. A step leaves its stack only after its save succeeds. */
export class SceneHistory {
  private undoSteps: SceneHistoryStep[] = [];
  private redoSteps: SceneHistoryStep[] = [];
  private open: { step: SceneHistoryStep; key: string; at: number } | null = null;
  constructor(private readonly limit = SCENE_HISTORY_LIMIT, private readonly mergeMs = SCENE_HISTORY_MERGE_MS) {}
  size(direction: SceneHistoryDirection) { return (direction === 'undo' ? this.undoSteps : this.redoSteps).length; }
  /** Records a saved edit and ends redo. Saves from one control (the same key, each within mergeMs of the last) stay one step. */
  record(step: SceneHistoryStep, key?: string, at = Date.now()) {
    this.redoSteps = [];
    const open = this.open, top = this.undoSteps[this.undoSteps.length - 1];
    if (key && open?.key === key && top === open.step && at - open.at <= this.mergeMs) {
      const merged = mergeSceneHistory(open.step, step);
      if (merged) { this.undoSteps[this.undoSteps.length - 1] = merged; this.open = { step: merged, key, at }; return; }
    }
    this.undoSteps.push(step);
    if (this.undoSteps.length > this.limit) this.undoSteps.splice(0, this.undoSteps.length - this.limit);
    this.open = key ? { step, key, at } : null;
  }
  /** The step undo or redo would apply next. */
  peek(direction: SceneHistoryDirection): SceneHistoryStep | null {
    const steps = direction === 'undo' ? this.undoSteps : this.redoSteps;
    return steps[steps.length - 1] ?? null;
  }
  /** Retires a step once it was saved, or once nothing in it could still change. Its reverse becomes the opposite step. */
  settle(direction: SceneHistoryDirection, step: SceneHistoryStep, inverse: SceneHistoryStep | null) {
    const from = direction === 'undo' ? this.undoSteps : this.redoSteps, to = direction === 'undo' ? this.redoSteps : this.undoSteps;
    const index = from.lastIndexOf(step);
    if (index >= 0) from.splice(index, 1);
    if (inverse?.ops.length) {
      to.push(inverse);
      if (to.length > this.limit) to.splice(0, to.length - this.limit);
    }
    this.open = null;
  }
  clear() { this.undoSteps = []; this.redoSteps = []; this.open = null; }
}
