// Keyboard commands belonging to a page must yield to active overlays and to
// native/custom controls. Inline worship results are a workspace, not a popup.
export const editableKeyboardTarget = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="slider"], [role="spinbutton"]';
export const interactiveKeyboardTarget = `${editableKeyboardTarget}, button, a, summary, [role="button"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="menuitem"]`;
const keyboardPopup = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]:not([data-channel-search-results]), [data-reka-popper-content-wrapper], [data-studio-layer-menu], [data-animation-editor]';

const openMenu = '[role="menu"], [role="listbox"]:not([data-channel-search-results]), [data-reka-popper-content-wrapper], [data-studio-layer-menu]';
// A tooltip uses the same wrapper as a popover but takes no keys, so
// shortcuts keep working while one shows on hover or focus.
const isTooltip = (element: Element) => element.matches('[data-reka-popper-content-wrapper]') && !!element.querySelector(':scope > * > [role="tooltip"]');
const shown = (element: Element) => !isTooltip(element) && !element.closest('[hidden], [inert], [aria-hidden="true"], [data-state="closed"]') && element.getClientRects().length > 0;

export function hasKeyboardPopup(root: Pick<Document, 'querySelectorAll'> = document): boolean {
  return Array.from(root.querySelectorAll(keyboardPopup)).some(shown);
}
/** Menus, pickers and popovers, but not dialogs: the dock stays usable in a dialog that hosts it. */
export function hasOpenMenu(root: Pick<Document, 'querySelectorAll'> = document): boolean {
  return Array.from(root.querySelectorAll(openMenu)).some(shown);
}

export function isPrimaryKey(event: KeyboardEvent, key: string, allowShift = false): boolean {
  return !event.defaultPrevented && !event.isComposing && !event.getModifierState('AltGraph') &&
    (event.ctrlKey !== event.metaKey) && !event.altKey && (allowShift || !event.shiftKey) && event.key.toLowerCase() === key;
}

// Fields and controls that answer to Up and Down themselves.
const usesArrows = `${editableKeyboardTarget}, [role="tab"], [role="radio"], [role="menuitem"], [role="treeitem"], [aria-haspopup="menu"], audio, video`;

/** Up or Down as a command of the page: -1 or 1, and 0 when it belongs to a field, a menu, a dialog or another key combination.
 * A row or button keeps the focus after a click, so those don't stand in the way. */
export function arrowStep(event: KeyboardEvent, popupOpen: () => boolean = hasKeyboardPopup): 1 | -1 | 0 {
  const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
  if (!direction || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return 0;
  return (event.target as Element | null)?.closest?.(usesArrows) || popupOpen() ? 0 : direction;
}
