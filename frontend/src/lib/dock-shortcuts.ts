import { CHANNEL_GROUPS, type ChannelGroup } from './channel-groups';
import { appleKeys } from './platform-keys';

/** ⌥1–⌥9 and then ⌥0 (Alt on Windows) open the dock's items. The numbers follow what this
 * station's dock shows, left to right, so they always match the dock. */
export type DockItemId = ChannelGroup | 'studio' | 'multiview' | 'workflows' | 'recordings' | 'media';
/** `number`: the key, so the tenth item has 0. */
export interface DockItem { id: DockItemId; label: string; number: number }
export interface DockKey {
  code: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  getModifierState?: (key: string) => boolean;
}

/** Scripture and Notes always show for authors (clicking creates the channel);
 * Presentation, Lyrics and Timers show once a channel of that kind exists. */
export function dockGroupVisible(kind: ChannelGroup, viewableChannels: number, author: boolean): boolean {
  return viewableChannels > 0 || (author && (kind === 'scripture' || kind === 'notes'));
}

export function dockItems(viewable: Partial<Record<ChannelGroup, number>>, author: boolean): DockItem[] {
  const shown: Omit<DockItem, 'number'>[] = CHANNEL_GROUPS
    .filter(group => dockGroupVisible(group.kind, viewable[group.kind] ?? 0, author))
    .map(group => ({ id: group.kind, label: group.label }));
  shown.push({ id: 'studio', label: 'Studio' });
  if (author) shown.push({ id: 'multiview', label: 'Multiview' }, { id: 'workflows', label: 'Workflows' });
  shown.push({ id: 'recordings', label: 'Recordings & Clips' });
  if (author) shown.push({ id: 'media', label: 'Media' });
  return shown.slice(0, 10).map((item, index) => ({ ...item, number: (index + 1) % 10 }));
}

/** The dock number for ⌥0–⌥9, read from the physical number row: a Mac types
 * ¡ ™ £ with ⌥, and Windows uses Alt with the number pad for characters. */
export function dockKeyNumber(key: DockKey): number | null {
  if (!key.altKey || key.ctrlKey || key.metaKey || key.shiftKey || key.isComposing || key.getModifierState?.('AltGraph')) return null;
  const digit = /^Digit([0-9])$/.exec(key.code);
  return digit ? Number(digit[1]) : null;
}

/** Pressing a channel kind's number again moves on to its next channel. */
export function nextDockChannel(ids: string[], focusedId: string | null, lastId: string | null): string | null {
  if (!ids.length) return null;
  const focused = focusedId ? ids.indexOf(focusedId) : -1;
  if (focused >= 0) return ids.length > 1 ? ids[(focused + 1) % ids.length] : null;
  return lastId && ids.includes(lastId) ? lastId : ids[0];
}

const textField = 'textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"], input:not([type]), input[type="text"], input[type="email"], input[type="url"], input[type="tel"], input[type="password"]';
const searchField = 'input[type="search"], [role="combobox"], [role="searchbox"], input[aria-label^="search" i], input[aria-label^="find" i], input[aria-label^="filter" i]';
/** On a Mac, ⌥ with a number types ¡ ™ £ ¢ ∞ § ¶ • ª º, so the dock keys leave
 * text fields to typing; a search box has no use for those characters. Alt
 * with a number types nothing on Windows, so the keys work in any field. */
export function typesWithOption(target: EventTarget | null, apple = appleKeys): boolean {
  const element = target as Element | null;
  if (!apple || typeof element?.closest !== 'function') return false;
  const field = element.closest(textField);
  return !!field && !field.matches(searchField);
}
