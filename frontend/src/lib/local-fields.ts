import type { Directive } from 'vue';

// Playback and background refreshes must not reset a field being typed in.
// The focused field keeps its text and caret until change or blur commits it.
const typed = new WeakMap<HTMLElement, { input: HTMLInputElement | HTMLTextAreaElement; value: string; start: number | null; end: number | null; identity: unknown }>();
export const vLocalFields: Directive<HTMLElement, unknown> = {
  beforeUpdate(element, binding) {
    const input = document.activeElement;
    if ((input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) && element.contains(input) && !['checkbox', 'radio'].includes(input.type)) typed.set(element, { input, value: input.value, start: input.selectionStart, end: input.selectionEnd, identity: binding.oldValue });
  },
  updated(element, binding) {
    const state = typed.get(element); typed.delete(element);
    if (!state || state.identity !== binding.value || document.activeElement !== state.input) return;
    state.input.value = state.value;
    if (state.start !== null) { try { state.input.setSelectionRange(state.start, state.end); } catch { /* Number inputs do not support a selection range. */ } }
  },
};

/** Commits the field being typed in inside `scope`, as if it lost focus. */
export function flushTypedField(scope: string) {
  const input = document.activeElement;
  if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement || input instanceof HTMLSelectElement) || !input.closest(scope)) return false;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  input.blur();
  return true;
}
