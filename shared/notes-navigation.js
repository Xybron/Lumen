/** A Notes workspace owns its root and generated slides, even in an older
 * playlist containing several Sundays. An orphan is an independent workspace. */
export function nextNotesSlideIndex(items, from, direction) {
  const current = items[from];
  if (!current || current.type !== 'notes') return null;
  const rootId = item => item.notesSourceId && items.some(root => root.id === item.notesSourceId && root.type === 'notes' && !root.notesSourceId) ? item.notesSourceId : item.id;
  const root = rootId(current);
  for (let index = from + direction; index >= 0 && index < items.length; index += direction) {
    const item = items[index];
    if (item.type === 'notes' && rootId(item) === root) return index;
  }
  return null;
}
