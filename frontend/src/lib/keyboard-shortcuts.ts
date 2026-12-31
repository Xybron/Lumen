import { keyName, keyPlatform, keys, type KeyPlatform } from './platform-keys';

/** Every key Lumen answers to, by page. Keys are platform-neutral combinations
 * (see platform-keys.ts), so one list reads right on a Mac and on Windows.
 * Only list keys that work today; the dock and scene rows are added live. */
export type ShortcutSectionId = 'dock' | 'presentation' | 'worship' | 'notes' | 'timer' | 'studio' | 'workflows' | 'clips' | 'shorts' | 'library';
export interface ShortcutRow { label: string; keys: string[]; join?: 'or' | 'to' | '/'; detail?: string; /** Works once this station setting is on. */ setting?: 'arrowKeysLive' }
export interface ShortcutGroup { title: string; note?: string; rows: ShortcutRow[]; dock?: boolean; scenes?: boolean }
export interface ShortcutSection { id: ShortcutSectionId; label: string; groups: ShortcutGroup[] }

const row = (label: string, combos: string | string[], join?: ShortcutRow['join']): ShortcutRow =>
  ({ label, keys: Array.isArray(combos) ? combos : [combos], ...(join ? { join } : {}) });
const sendToProgram = row('Send to Program', 'mod+shift+enter');
const arrowsLive = (label: string): ShortcutRow => ({ ...row(label, ['up', 'down'], '/'), setting: 'arrowKeysLive' });

export const EVERY_PAGE: ShortcutRow[] = [
  row('Show keyboard shortcuts', '?'),
  row('Full screen on or off', 'f'),
  row('Leave full screen, or close a dialog', 'esc'),
  row('Open Settings', 'mod+,'),
];

export function shortcutSections(platform: KeyPlatform = keyPlatform): ShortcutSection[] {
  // Studio undo also takes Ctrl+Y outside the Mac, like other Windows apps.
  const redo = platform === 'apple' ? row('Redo', 'mod+shift+z') : row('Redo', ['mod+shift+z', 'mod+y'], 'or');
  return [
    { id: 'dock', label: 'Dock & every page', groups: [
      { title: 'Dock', note: `Numbers follow your dock from left to right. Press a number again for the next channel of that kind. Hold ${keyName('alt', platform)} to see them.`, rows: [], dock: true },
      { title: 'Every page', rows: EVERY_PAGE },
    ] },
    { id: 'presentation', label: 'Presentation', groups: [
      { title: 'Slides', rows: [row('Next slide', ['right', 'enter'], 'or'), row('Previous slide', 'left'), arrowsLive('Previous or next slide'), row('Go to slide 1 to 9', ['1', '9'], 'to'),
        row('Start or pause the slide timer', 'space'), row('Switch between Auto and Manual', 'm')] },
      { title: 'Screen', rows: [row('Blank or show the screen', 'b'), sendToProgram] },
    ] },
    { id: 'worship', label: 'Lyrics & Scripture', groups: [
      { title: 'Find', rows: [row('Search songs or passages', 'mod+k'), row('Move through the results', ['up', 'down'], '/'), row('Prepare the chosen result', 'enter')] },
      { title: 'Live', rows: [row('Send the prepared verse or section live', 'mod+enter'), row('Next verse or section, while live', 'right'),
        row('Previous verse or section, while live', 'left'), arrowsLive('Previous or next verse or section, live at once'), sendToProgram] },
    ] },
    { id: 'notes', label: 'Notes', groups: [
      { title: 'Notes page', rows: [sendToProgram] },
      { title: 'In an open note', rows: [row('Update slides', 'mod+enter'), row('Present now', 'mod+shift+enter')] },
    ] },
    { id: 'timer', label: 'Timer', groups: [{ title: 'Timer page', rows: [sendToProgram] }] },
    { id: 'studio', label: 'Studio & Multiview', groups: [
      { title: 'Program', rows: [row('Cut: swap Preview and Program', 'space'), row('Fade: swap Preview and Program', 'shift+space'),
        row('Put scene 1 to 9 in Preview, in Multiview', ['1', '9'], 'to'), row('Close Multiview', 'esc')] },
      { title: 'Your scene shortcuts', note: 'They work in Studio, Multiview and on channel pages.', rows: [], scenes: true },
      { title: 'Scenes and layers', rows: [row('Undo a scene edit', 'mod+z'), redo,
        row('Copy layer', 'mod+c'), row('Paste layer', 'mod+v'), row('Duplicate layer', 'mod+d'), row('Rename layer', 'f2'), row('Delete layer', 'delete'),
        row('Nudge a layer, or 10 pixels with Shift', ['up', 'down', 'left', 'right']),
        row('Move a scene or layer up or down', ['alt+up', 'alt+down'], '/'), row('Deselect the layer, or finish cropping', 'esc')] },
      { title: 'While rehearsing an animation', rows: [row('Pause or play', 'space'), row('Stop rehearsing', 'esc')] },
    ] },
    { id: 'workflows', label: 'Workflows', groups: [
      { title: 'The chosen card', rows: [row('Choose another picture, or what starts it', 'enter'), row('Nudge it, or 50 pixels with Shift', ['up', 'down', 'left', 'right']), row('Remove it', 'delete'), row('Let go of it', 'esc')] },
      { title: 'Canvas', rows: [row('Undo', 'mod+z'), redo] },
    ] },
    { id: 'clips', label: 'Clip editor', groups: [
      { title: 'Playback', rows: [row('Play or pause', 'space'), row('Pause', 'k'), row('Back or forward 1 second', ['j', 'l'], '/'),
        row('Step one frame', ['left', 'right'], '/'), row('Jump 1 second', ['shift+left', 'shift+right'], '/'), row('Go to the start or end', ['home', 'end'], '/')] },
      { title: 'Editing', rows: [row('Split at the playhead', 's'), row('Trim the start or end to the playhead', ['i', 'o'], '/'), row('Transition at the nearest join', 't'),
        row('Duplicate clip', 'mod+d'), row('Delete clip', 'delete'), row('Undo', 'mod+z'), row('Redo', 'mod+shift+z'), row('Save now', 'mod+s'),
        row('Deselect, then close the panel', 'esc')] },
    ] },
    { id: 'shorts', label: 'Short editor', groups: [
      { title: 'Playback', rows: [row('Play or pause', 'space'), row('Back or forward 1 second, on the timeline', ['left', 'right'], '/'), row('Jump 5 seconds, on the timeline', ['shift+left', 'shift+right'], '/')] },
      { title: 'Editing', rows: [row('Undo', 'mod+z'), row('Redo', 'mod+shift+z'), row('Nudge the captions or hook, or 5% with Shift', ['up', 'down', 'left', 'right']), row('Deselect', 'esc')] },
    ] },
    { id: 'library', label: 'Media & Recordings', groups: [
      { title: 'Media', rows: [row('Search media', 'mod+k')] },
      { title: 'Recordings & Clips', rows: [row('Search recordings and projects', 'mod+k')] },
    ] },
  ];
}

/** The list opens on the page you are on. */
export function shortcutSectionFor(route: string, channelKind: string | null | undefined, multiviewOpen = false): ShortcutSectionId {
  if (route === 'studio' || route === 'studio-multiview' || multiviewOpen) return 'studio';
  if (route === 'workflows') return 'workflows';
  if (route === 'clip-editor') return 'clips';
  if (route === 'short-editor') return 'shorts';
  if (route === 'media' || route === 'recordings' || route === 'shorts-studio') return 'library';
  if (route !== 'dashboard') return 'dock';
  if (channelKind === 'scripture' || channelKind === 'lyrics') return 'worship';
  if (channelKind === 'notes' || channelKind === 'timer') return channelKind;
  return 'presentation';
}

/** Search finds a key on any page, by what it does, its page or the key itself. */
export function matchesShortcut(query: string, section: Pick<ShortcutSection, 'label'>, item: ShortcutRow, platform?: KeyPlatform): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = [item.label, section.label, ...item.keys.map(combo => keys(combo, platform))].join(' ').toLowerCase();
  return words.every(word => haystack.includes(word));
}
