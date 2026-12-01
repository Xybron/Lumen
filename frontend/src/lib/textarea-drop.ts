export type TextareaDropTarget = { index: number; left: number; top: number; height: number };

/** Measure a drop caret without changing the actual textarea's value, selection
 * or focus. Coordinates are CSS pixels relative to its border box. */
export function textareaDropTarget(textarea: HTMLTextAreaElement, clientX: number, clientY: number): TextareaDropTarget | null {
  const document = textarea.ownerDocument, view = document.defaultView;
  if (!view || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  const bounds = textarea.getBoundingClientRect();
  if (!bounds.width || !bounds.height || !textarea.offsetWidth || !textarea.offsetHeight) return null;

  const mirror = document.createElement('div');
  mirror.setAttribute('aria-hidden', 'true');
  const computed = view.getComputedStyle(textarea);
  for (const property of Array.from(computed)) mirror.style.setProperty(property, computed.getPropertyValue(property));
  Object.assign(mirror.style, {
    position: 'fixed', display: 'block', left: `${bounds.left}px`, top: `${bounds.top}px`,
    width: `${textarea.offsetWidth}px`, height: `${textarea.offsetHeight}px`, boxSizing: 'border-box',
    minWidth: '0', minHeight: '0', maxWidth: 'none', maxHeight: 'none', margin: '0',
    opacity: '0', visibility: 'visible', pointerEvents: 'auto', zIndex: '2147483647',
    transform: 'none', transformOrigin: 'top left', translate: 'none', rotate: 'none', scale: 'none',
    transition: 'none', animation: 'none', resize: 'none', contain: 'none',
    whiteSpace: textarea.wrap === 'off' ? 'pre' : 'pre-wrap',
  });
  const text = document.createTextNode(textarea.value);
  mirror.append(text);
  // Keep the final empty line measurable, including a completely empty draft.
  const end = document.createElement('span'); end.textContent = '\u200b'; mirror.append(end);

  // A modal dialog makes body siblings inert; keep the mirror inside that same
  // top-layer surface. Account for the dialog's transformed containing block.
  const host = textarea.closest('dialog, [role="dialog"]') ?? document.body;
  host.append(mirror);
  try {
    const initial = mirror.getBoundingClientRect();
    const hostScaleX = initial.width / textarea.offsetWidth || 1;
    const hostScaleY = initial.height / textarea.offsetHeight || 1;
    const scaleX = bounds.width / textarea.offsetWidth, scaleY = bounds.height / textarea.offsetHeight;
    mirror.style.transform = `scale(${scaleX / hostScaleX}, ${scaleY / hostScaleY})`;
    mirror.style.left = `${bounds.left + (bounds.left - initial.left) / hostScaleX}px`;
    mirror.style.top = `${bounds.top + (bounds.top - initial.top) / hostScaleY}px`;
    mirror.scrollTop = textarea.scrollTop;
    mirror.scrollLeft = textarea.scrollLeft;
    const x = Math.min(bounds.right - 1, Math.max(bounds.left + 1, clientX));
    const y = Math.min(bounds.bottom - 1, Math.max(bounds.top + 1, clientY));
    const caret = document.caretRangeFromPoint?.(x, y);
    if (!caret || !mirror.contains(caret.startContainer)) return null;
    const prefix = document.createRange();
    prefix.selectNodeContents(mirror);
    prefix.setEnd(caret.startContainer, caret.startOffset);
    const index = Math.min(textarea.value.length, prefix.toString().length);

    // A soft-wrap boundary has two visual caret positions at the same index.
    // Choose the line under the pointer; a collapsed Range alone can choose
    // the opposite affinity and put a marker at the end of the previous line.
    const candidates: { left: number; top: number; height: number }[] = [];
    const add = (rect: DOMRect, left = rect.left) => {
      if (rect.height > 0) candidates.push({ left, top: rect.top, height: rect.height });
    };
    for (const rect of Array.from(caret.getClientRects())) add(rect);
    const character = document.createRange();
    if (index < text.length) {
      character.setStart(text, index); character.setEnd(text, index + 1);
      const rect = character.getClientRects()[0];
      if (rect) add(rect, rect.left);
    } else {
      add(end.getBoundingClientRect());
    }
    if (index > 0 && textarea.value[index - 1] !== '\n') {
      character.setStart(text, index - 1); character.setEnd(text, index);
      const rects = character.getClientRects(), rect = rects[rects.length - 1];
      if (rect) add(rect, rect.right);
    }
    const distance = (candidate: typeof candidates[number]) => {
      const vertical = Math.max(candidate.top - y, y - candidate.top - candidate.height, 0);
      return vertical * 1000 + Math.abs(candidate.left - x);
    };
    candidates.sort((a, b) => distance(a) - distance(b));
    const target = candidates[0];
    if (!target) return null;
    const left = (target.left - bounds.left) / scaleX;
    const top = (target.top - bounds.top) / scaleY, height = target.height / scaleY;
    const innerLeft = textarea.clientLeft, innerTop = textarea.clientTop;
    const innerRight = innerLeft + textarea.clientWidth, innerBottom = innerTop + textarea.clientHeight;
    if (left < innerLeft || left > innerRight || top >= innerBottom || top + height <= innerTop) return null;
    const visibleTop = Math.max(innerTop, top);
    return { index, left, top: visibleTop, height: Math.min(innerBottom, top + height) - visibleTop };
  } catch {
    return null;
  } finally {
    mirror.remove();
  }
}

/** Keep non-visual callers' existing fallback when there is no visible target. */
export function textareaDropPosition(textarea: HTMLTextAreaElement, clientX: number, clientY: number): number {
  return textareaDropTarget(textarea, clientX, clientY)?.index
    ?? Math.max(0, Math.min(textarea.value.length, textarea.selectionEnd ?? textarea.value.length));
}
