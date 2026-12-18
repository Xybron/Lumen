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
