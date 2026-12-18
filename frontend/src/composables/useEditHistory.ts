import { ref, type Ref } from 'vue';
import { toast } from 'vue-sonner';
import type { ClipDraftInput, ClipTimeline } from '../../../shared/clips';
import { copyTimeline, MAX_TIMELINE_MS, timelineDuration } from '@/lib/clip-timeline';

interface Context {
  fields: ClipDraftInput;
  /** False while loading, read-only or blocked by an export. */
  editable: () => boolean;
  pause: () => void;
  /** An edit was recorded or undone: save it soon. */
  changed: () => void;
  /** Undo or redo replaced the project. */
  restored: () => void;
}

/** Undo and redo for the clip editor. A gesture (a drag) records as one step, measured from where it began. */
export function useEditHistory(context: Context) {
  const { fields } = context;
  const undoStack = ref<string[]>([]), redoStack = ref<string[]>([]);
  let gesture: string | null = null, baseline: ClipTimeline | undefined;

  const json = () => JSON.stringify(fields);
  function record(before: string) { if (before === json()) return; undoStack.value = [...undoStack.value.slice(-79), before]; redoStack.value = []; context.changed(); }
  function commit(action: () => void) {
    if (!context.editable()) return;
    context.pause(); const before = json(); action();
    if (timelineDuration(fields.timeline!) > MAX_TIMELINE_MS) { Object.assign(fields, JSON.parse(before)); toast.info('Keep the project within two hours. Trim the end before extending this cut.'); return; }
    record(before);
  }
  function beginGesture() { if (!context.editable()) return; context.pause(); gesture = json(); baseline = copyTimeline(fields.timeline!); }
  function endGesture() { if (gesture) record(gesture); gesture = null; baseline = undefined; }
  function restore(from: Ref<string[]>, to: Ref<string[]>) {
    if (!context.editable() || !from.value.length) return;
    context.pause(); to.value.push(json()); Object.assign(fields, JSON.parse(from.value.pop()!));
    context.restored(); context.changed();
  }
  function resetHistory() { undoStack.value = []; redoStack.value = []; gesture = null; baseline = undefined; }

  return {
    undoStack, redoStack, commit, beginGesture, endGesture, resetHistory,
    undo: () => restore(undoStack, redoStack), redo: () => restore(redoStack, undoStack),
    inGesture: () => gesture !== null,
    /** The timeline as the current gesture found it. */
    baseline: () => baseline,
  };
}
