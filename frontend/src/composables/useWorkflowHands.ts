import { ref } from 'vue';
import { useEventListener } from '@vueuse/core';
import { cardOf } from '../../../shared/workflows.js';
import { clamp, curve, exitOf, heightOf, snap, ZOOM, type Point, type View } from '@/lib/workflow-geometry';
import { editableKeyboardTarget, hasKeyboardPopup, isPrimaryKey } from '@/lib/keyboard-scope';
import { appleKeys } from '@/lib/platform-keys';
import type { WorkflowActions } from './useWorkflowActions';
import type { WorkflowPage } from './useWorkflowPage';

/** What one hand is doing on the canvas, from where it began. */
type Hand = { kind: 'pan'; from: Point; at: View; line?: string; on?: true } | { kind: 'card'; from: Point; id: string; at: Point; key: string; on?: true }
  | { kind: 'wire'; from: Point; id: string; on?: true } | { kind: 'pinch'; far: number; at: View; mid: Point };
/** This far a finger may slip and still mean a tap. */
const SLIP = 4, TWICE_MS = 380;
/** These answer to a click themselves. */
const BUTTONS = '.workflow-screen, .workflow-when, .workflow-first';

/** Moving, joining and zooming with a mouse, a trackpad, fingers or the keyboard. */
export function useWorkflowHands(page: WorkflowPage, actions: WorkflowActions) {
  const { view, flow, draft, locked, picked, chosen, pick, ask, editor } = page, { stage } = view;
  /** The card that moves, the one a new line would go to, the way of that line, and the line under the pointer. */
  const dragged = ref(''), target = ref(''), wire = ref(''), over = ref(''), grip = ref<'' | 'pan' | 'wire'>('');
  const down = new Map<number, Point>();
  let hand: Hand | null = null, moves = 0, tapped = { id: '', at: 0 };

  const here = (event: { clientX: number; clientY: number }): Point => { const box = stage.value!.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; };
  const near = <T extends string>(event: Event, selector: string, name: T) => (event.target as Element).closest<HTMLElement>(selector)?.dataset[name];
  const cardAt = (event: PointerEvent) => document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.workflow-card')?.dataset.card ?? '';
  function rest() { hand = null; dragged.value = target.value = wire.value = grip.value = ''; }

  useEventListener(stage, 'pointerdown', event => {
    if (event.button === 2 || event.button === 0 && event.ctrlKey) return;
    const from = here(event); down.set(event.pointerId, from); over.value = '';
    // Two fingers zoom wherever they land, on a label as well. One finger on a label is a tap on it.
    if (down.size === 2) {
      rest(); const [a, b] = [...down.values()] as [Point, Point];
      hand = { kind: 'pinch', far: Math.hypot(a.x - b.x, a.y - b.y) || 1, at: view.view.value, mid: view.inside({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) };
      return;
    }
    if (down.size > 2 || (event.target as Element).closest(BUTTONS)) return;
    stage.value!.setPointerCapture(event.pointerId);
    const id = near(event, '.workflow-card', 'card'), card = id && !locked.value && event.button !== 1 ? draft.value?.cards.find(card => card.id === id) : undefined;
    hand = !card ? { kind: 'pan', from, at: view.view.value, line: id ? undefined : near(event, '.workflow-line-hit', 'line') }
      : (event.target as Element).closest('.workflow-out') ? { kind: 'wire', from, id: card.id } : { kind: 'card', from, id: card.id, at: { x: card.x, y: card.y }, key: `move ${++moves}` };
  });
  useEventListener(stage, 'pointermove', event => {
    if (!down.has(event.pointerId)) { over.value = event.pointerType === 'mouse' && !locked.value ? near(event, '.workflow-line-hit', 'line') ?? '' : ''; return; }
    const at = here(event); down.set(event.pointerId, at);
    if (!hand) return;
    if (hand.kind === 'pinch') {
      const [a, b] = [...down.values()];
      if (!a || !b) return;
      const z = clamp(ZOOM.least, hand.at.z * Math.hypot(a.x - b.x, a.y - b.y) / hand.far, ZOOM.most);
      view.moved.value = true; view.go({ z, x: (a.x + b.x) / 2 - hand.mid.x * z, y: (a.y + b.y) / 2 - hand.mid.y * z });
      return;
    }
    const dx = at.x - hand.from.x, dy = at.y - hand.from.y, { z } = view.view.value;
    if (!hand.on && Math.hypot(dx, dy) < SLIP) return;
    hand.on = true;
    if (hand.kind === 'pan') { grip.value = 'pan'; view.move(hand.at.x + dx, hand.at.y + dy); }
    else if (locked.value) rest();
    else if (hand.kind === 'card') {
      dragged.value = hand.id; view.moved.value = true;
      actions.moveCard(hand.id, { x: snap(hand.at.x + dx / z), y: snap(hand.at.y + dy / z) }, hand.key, Infinity);
    } else {
      const from = cardOf(draft.value!, hand.id), s = from && exitOf(from), t = view.inside(at), to = cardAt(event);
      if (!s) { rest(); return; }
      grip.value = 'wire'; wire.value = curve(s, t, Math.max(40, Math.abs(t.x - s.x) / 2));
      target.value = to !== hand.id && draft.value!.cards.some(card => card.id === to && card.kind !== 'start') ? to : '';
    }
  });
  function release(event: PointerEvent) {
    if (!down.delete(event.pointerId) || !hand) return;
    if (hand.kind === 'pinch') { if (!down.size) hand = null; return; }
    const was = hand, end = here(event); rest();
    if (event.type === 'pointercancel') return;
    if (was.kind === 'pan') { if (!was.on && !locked.value) { if (was.line) askWhen(was.line); else pick(''); } return; }
    const card = draft.value?.cards.find(card => card.id === was.id);
    if (!card || locked.value) return;
    if (was.kind === 'wire') {
      if (!was.on) { actions.addNext(card); return; }
      const to = cardAt(event), { x, y } = view.inside(end);
      if (!to) actions.addNext(card, { x: snap(x, 10), y: snap(y - heightOf({ kind: 'show' }) / 2, 10) }); else if (to !== was.id) actions.connect(was.id, to);
    } else if (!was.on) {
      const twice = tapped.id === card.id && event.timeStamp - tapped.at < TWICE_MS;
      tapped = twice ? { id: '', at: 0 } : { id: card.id, at: event.timeStamp };
      pick(card.id); cardElement(card.id)?.focus({ preventScroll: true });
      if (twice) open(card.id);
    }
  }
  useEventListener(stage, ['pointerup', 'pointercancel'], release);
  // A finger that began on a label, or that leaves the page, is lifted as well.
  useEventListener(window, ['pointerup', 'pointercancel'], event => { down.delete((event as PointerEvent).pointerId); });
  useEventListener(stage, 'pointerleave', () => { over.value = ''; });
  useEventListener(stage, 'wheel', event => {
    event.preventDefault();
    const by = event.deltaMode === 1 ? 16 : 1;
    if (event.ctrlKey || event.metaKey) { view.zoom(Math.exp(-clamp(-28, event.deltaY * by, 28) * .011), here(event)); return; }
    const { x, y } = view.view.value, sideways = event.shiftKey && !event.deltaX;
    view.move(x - (sideways ? event.deltaY : event.deltaX) * by, y - (sideways ? 0 : event.deltaY) * by);
  }, { passive: false });

  const cardElement = (id: string) => stage.value?.querySelector<HTMLElement>(`.workflow-card[data-card="${id}"]`);
  function askWhen(line: string) { const label = stage.value?.querySelector<HTMLElement>(`.workflow-when[data-when="${line}"]`); if (label) ask('when', line, label); }
  /** What a double click on a card or Enter does: another picture, or another start. */
  function open(id: string) {
    const card = draft.value?.cards.find(card => card.id === id), element = cardElement(id);
    if (card?.kind === 'show') actions.change(card); else if (card?.kind === 'start' && element) ask('starter', id, element);
  }

  useEventListener(window, 'keydown', event => {
    const on = event.target as Element | null;
    if (event.defaultPrevented || event.isComposing || !on?.closest || hasKeyboardPopup() || !flow.value) return;
    if (event.key === 'Escape') { if (hand) rest(); else if (picked.value) pick(''); else return; event.preventDefault(); return; }
    if (on.closest(editableKeyboardTarget) || on !== document.body && !on.closest('.workflow-page')) return;
    if (isPrimaryKey(event, 'z', true) || !appleKeys && isPrimaryKey(event, 'y')) {
      event.preventDefault();
      if (locked.value) return;
      if (event.shiftKey || event.key.toLowerCase() === 'y') editor.redo(); else editor.undo();
      return;
    }
    if (locked.value || event.metaKey || event.ctrlKey || event.altKey || on.closest('.workflow-rail')) return;
    const card = chosen.value, step = event.shiftKey ? 50 : 10, way = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[event.key];
    if (event.key === 'Enter' && on.matches('.workflow-card')) { const id = (on as HTMLElement).dataset.card!; pick(id); open(id); }
    else if ((event.key === 'Delete' || event.key === 'Backspace') && card) actions.remove(card.id);
    else if (way && card) actions.moveCard(card.id, { x: card.x + way[0], y: card.y + way[1] }, `nudge ${card.id}`);
    else return;
    event.preventDefault();
  });
  return { dragged, target, wire, over, grip };
}
export type WorkflowHands = ReturnType<typeof useWorkflowHands>;
