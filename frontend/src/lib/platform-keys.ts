/** Key labels follow the computer the operator is using, not the station.
 * Mac, iPad and iPhone keyboards print ⌘ ⌥ ⇧ symbols, so Lumen shows them in
 * Apple's menu order (⌃⌥⇧⌘). Windows and Linux keyboards print words, so
 * Lumen spells keys out the way their menus do: Ctrl+Shift+Enter.
 * Write a key combination once, as tokens joined by "+", for example
 * "mod+shift+enter", "alt+up", "shift+space" or "mod+k". "mod" is ⌘ on Apple
 * computers and Ctrl elsewhere; Lumen's handlers accept either key. */
export type KeyPlatform = 'apple' | 'pc';
type NavigatorLike = { platform?: string; userAgentData?: { platform?: string } };

export function detectKeyPlatform(nav?: NavigatorLike): KeyPlatform {
  const platform = nav?.userAgentData?.platform || nav?.platform || '';
  return /mac|iphone|ipad|ipod|ios/i.test(platform) ? 'apple' : 'pc';
}
export const keyPlatform: KeyPlatform = detectKeyPlatform(typeof navigator === 'undefined' ? undefined : navigator as NavigatorLike);
export const appleKeys = keyPlatform === 'apple';

const modifiers = ['ctrl', 'alt', 'shift', 'mod'] as const;
type Modifier = typeof modifiers[number];
const appleOrder: Modifier[] = ['ctrl', 'alt', 'shift', 'mod'];
const pcOrder: Modifier[] = ['mod', 'ctrl', 'alt', 'shift'];
const appleModifier: Record<Modifier, string> = { ctrl: '⌃', alt: '⌥', shift: '⇧', mod: '⌘' };
const pcModifier: Record<Modifier, string> = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', mod: 'Ctrl' };
const sharedKeys: Record<string, string> = { esc: 'Esc', space: 'Space', tab: 'Tab', up: '↑', down: '↓', left: '←', right: '→', home: 'Home', end: 'End' };
const appleKeyNames: Record<string, string> = { ...sharedKeys, enter: '↵', delete: '⌫', backspace: '⌫' };
const pcKeyNames: Record<string, string> = { ...sharedKeys, enter: 'Enter', delete: 'Delete', backspace: 'Backspace' };
const ariaKeyNames: Record<string, string> = { esc: 'Escape', space: 'Space', tab: 'Tab', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', home: 'Home', end: 'End', enter: 'Enter', backspace: 'Backspace' };

const isModifier = (part: string): part is Modifier => (modifiers as readonly string[]).includes(part);
/** "mod+shift" or a lone "alt" name modifiers only, as in "hold ⌥". */
function parse(combo: string) {
  const parts = combo.trim().toLowerCase().split('+').filter(Boolean);
  const key = parts.length && !isModifier(parts[parts.length - 1]) ? parts.pop()! : '';
  return { held: new Set(parts.filter(isModifier)), key };
}
function keyText(key: string, names: Record<string, string>) {
  return names[key] ?? (/^f\d{1,2}$/.test(key) ? key.toUpperCase() : key.length === 1 ? key.toUpperCase() : key);
}

/** The label people read: "⇧⌘↵" on a Mac, "Ctrl+Shift+Enter" on Windows. */
export function keys(combo: string, platform: KeyPlatform = keyPlatform): string {
  const { held, key } = parse(combo);
  if (platform === 'apple') {
    const prefix = appleOrder.filter(part => held.has(part)).map(part => appleModifier[part]).join('');
    const label = keyText(key, appleKeyNames);
    // A word after symbols reads better with a space: "⇧ Space", but "⇧⌘↵".
    return prefix && /^[A-Za-z]{2,}/.test(label) ? `${prefix} ${label}` : prefix + label;
  }
  const words = [...new Set(pcOrder.filter(part => held.has(part)).map(part => pcModifier[part]))];
  return (key ? [...words, keyText(key, pcKeyNames)] : words).join('+');
}

/** A modifier's name for sentences: "Option" on a Mac, "Alt" on Windows. */
export function keyName(modifier: Modifier, platform: KeyPlatform = keyPlatform): string {
  if (platform === 'apple') return { ctrl: 'Control', alt: 'Option', shift: 'Shift', mod: 'Command' }[modifier];
  return { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', mod: 'Ctrl' }[modifier];
}

/** The same combination for aria-keyshortcuts, in the keys this computer sends. */
export function ariaKeys(combo: string, platform: KeyPlatform = keyPlatform): string {
  const { held, key } = parse(combo);
  const names = { ctrl: 'Control', alt: 'Alt', shift: 'Shift', mod: platform === 'apple' ? 'Meta' : 'Control' };
  const parts = [...new Set((['mod', 'ctrl', 'alt', 'shift'] as Modifier[]).filter(part => held.has(part)).map(part => names[part]))];
  if (!key) return parts.join('+');
  const name = key === 'delete' ? (platform === 'apple' ? 'Backspace' : 'Delete') : ariaKeyNames[key] ?? key.toUpperCase();
  return [...parts, name].join('+');
}
