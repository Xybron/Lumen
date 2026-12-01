/** A narrow menu may overlap its parent. Moving into that submenu must not
 * reset focus to the parent and dismiss it, including after a touch opens a
 * submenu beneath a stationary mouse pointer on a hybrid device. */
export function preserveSubmenuPointerFocus(event: PointerEvent) {
  if (!(event.target instanceof Element) || !(event.relatedTarget instanceof Element)) return;
  const parent = event.target.closest('[role="menu"]');
  const submenu = event.relatedTarget.closest('[role="menu"]');
  if (!parent || !submenu || parent === submenu) return;
  const ownsSubmenu = submenu.getAttribute('aria-labelledby')?.split(/\s+/).some(id => {
    const trigger = document.getElementById(id);
    return trigger?.closest('[role="menu"]') === parent;
  });
  // pointerleave is not cancelable. Stop this specific crossing before the
  // menu item's leave handler moves focus; other leave events remain intact.
  if (ownsSubmenu) event.stopPropagation();
}
