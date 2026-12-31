import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ariaKeys, detectKeyPlatform, keyName, keys } from '../../frontend/src/lib/platform-keys';
import { dockGroupVisible, dockItems, dockKeyNumber, nextDockChannel, typesWithOption, type DockKey } from '../../frontend/src/lib/dock-shortcuts';
import { EVERY_PAGE, matchesShortcut, shortcutSectionFor, shortcutSections } from '../../frontend/src/lib/keyboard-shortcuts';
import { hasKeyboardPopup, hasOpenMenu } from '../../frontend/src/lib/keyboard-scope';

const appleSymbols = /[⌘⌥⇧⌃⌫⌦↵⏎]/;

test('Mac, iPad and iPhone show Apple symbols; Windows and Linux show key names', () => {
  for (const platform of ['MacIntel', 'iPad', 'iPhone']) assert.equal(detectKeyPlatform({ platform }), 'apple', platform);
  for (const platform of ['Win32', 'Linux x86_64', '']) assert.equal(detectKeyPlatform({ platform }), 'pc', platform);
  assert.equal(detectKeyPlatform({ platform: 'Win32', userAgentData: { platform: 'macOS' } }), 'apple');
  assert.equal(detectKeyPlatform({ platform: 'MacIntel', userAgentData: { platform: 'Windows' } }), 'pc');
  assert.equal(detectKeyPlatform(undefined), 'pc');
});

test('key labels follow each system’s own menus', () => {
  const cases: [string, string, string][] = [
    ['mod+shift+enter', '⇧⌘↵', 'Ctrl+Shift+Enter'],
    ['mod+enter', '⌘↵', 'Ctrl+Enter'],
    ['mod+k', '⌘K', 'Ctrl+K'],
    ['mod+,', '⌘,', 'Ctrl+,'],
    ['shift+space', '⇧ Space', 'Shift+Space'],
    ['alt+up', '⌥↑', 'Alt+↑'],
    ['alt+3', '⌥3', 'Alt+3'],
    ['mod+shift+alt+l', '⌥⇧⌘L', 'Ctrl+Alt+Shift+L'],
    ['delete', '⌫', 'Delete'],
    ['enter', '↵', 'Enter'],
    ['esc', 'Esc', 'Esc'],
    ['f2', 'F2', 'F2'],
    ['?', '?', '?'],
    ['mod+shift', '⇧⌘', 'Ctrl+Shift'],
    ['alt', '⌥', 'Alt'],
  ];
  for (const [combo, apple, pc] of cases) {
    assert.equal(keys(combo, 'apple'), apple, `${combo} on a Mac`);
    assert.equal(keys(combo, 'pc'), pc, `${combo} on Windows`);
  }
  assert.equal(keyName('alt', 'apple'), 'Option');
  assert.equal(keyName('alt', 'pc'), 'Alt');
  assert.equal(ariaKeys('mod+shift+enter', 'apple'), 'Meta+Shift+Enter');
  assert.equal(ariaKeys('mod+shift+enter', 'pc'), 'Control+Shift+Enter');
  assert.equal(ariaKeys('alt+up', 'pc'), 'Alt+ArrowUp');
  assert.equal(ariaKeys('delete', 'apple'), 'Backspace');
  assert.equal(ariaKeys('alt+3', 'pc'), 'Alt+3');
});

test('the shortcuts list never shows a Mac symbol on Windows, or a Windows name on a Mac', () => {
  for (const platform of ['apple', 'pc'] as const) {
    const sections = shortcutSections(platform);
    const combos = sections.flatMap(section => section.groups.flatMap(group => group.rows.flatMap(row => row.keys)));
    assert.ok(combos.length > 50, 'every page lists its keys');
    for (const combo of combos) {
      const label = keys(combo, platform);
      assert.ok(label, `${combo} has a label`);
      if (platform === 'pc') assert.doesNotMatch(label, appleSymbols, `${combo} on Windows`);
      else assert.doesNotMatch(label, /Ctrl|Alt|Shift|Enter/, `${combo} on a Mac`);
    }
    const notes = sections.flatMap(section => section.groups.map(group => group.note ?? '')).join(' ');
    assert.match(notes, platform === 'apple' ? /Hold Option/ : /Hold Alt/);
  }
  const studio = shortcutSections('pc').find(section => section.id === 'studio')!;
  const redo = studio.groups.flatMap(group => group.rows).find(row => row.label === 'Redo')!;
  assert.deepEqual(redo.keys.map(combo => keys(combo, 'pc')), ['Ctrl+Shift+Z', 'Ctrl+Y']);
  assert.deepEqual(EVERY_PAGE.map(row => keys(row.keys[0], 'pc')), ['?', 'F', 'Esc', 'Ctrl+,']);
});

test('the list opens on the page you are on and search finds keys on any page', () => {
  assert.equal(shortcutSectionFor('dashboard', 'presentation'), 'presentation');
  assert.equal(shortcutSectionFor('dashboard', 'announcement'), 'presentation');
  assert.equal(shortcutSectionFor('dashboard', 'scripture'), 'worship');
  assert.equal(shortcutSectionFor('dashboard', 'lyrics'), 'worship');
  assert.equal(shortcutSectionFor('dashboard', 'notes'), 'notes');
  assert.equal(shortcutSectionFor('dashboard', 'timer'), 'timer');
  assert.equal(shortcutSectionFor('workflows', 'timer'), 'workflows');
  assert.equal(shortcutSectionFor('dashboard', 'lyrics', true), 'studio', 'Multiview is open over the page');
  assert.equal(shortcutSectionFor('studio', null), 'studio');
  assert.equal(shortcutSectionFor('clip-editor', null), 'clips');
  assert.equal(shortcutSectionFor('short-editor', null), 'shorts');
  assert.equal(shortcutSectionFor('shorts-studio', null), 'library');
  assert.equal(shortcutSectionFor('recordings', null), 'library');
  assert.equal(shortcutSectionFor('settings', null), 'dock');
  const sections = shortcutSections('pc');
  const hits = (query: string) => sections.flatMap(section => section.groups.flatMap(group => group.rows).filter(row => matchesShortcut(query, section, row, 'pc')));
  assert.equal(hits('send to program').length, 4, 'Presentation, Lyrics & Scripture, Notes and Timer');
  assert.ok(hits('blank').some(row => row.keys.includes('b')));
  assert.ok(hits('ctrl+k').length >= 3, 'the key itself is searchable');
  assert.equal(hits('nothing like this').length, 0);
});

test('dock numbers follow the dock this station shows', () => {
  const ids = (viewable: Parameters<typeof dockItems>[0], author = true) => dockItems(viewable, author).map(item => `${item.number}:${item.id}`);
  assert.deepEqual(ids({ presentation: 2, scripture: 1, lyrics: 1, notes: 1, timer: 1 }),
    ['1:presentation', '2:scripture', '3:lyrics', '4:notes', '5:timer', '6:studio', '7:multiview', '8:workflows', '9:recordings', '0:media'], 'the tenth has 0');
  // No Presentation, Lyrics or Timer yet: Scripture becomes 1 and everything moves up.
  assert.deepEqual(ids({}), ['1:scripture', '2:notes', '3:studio', '4:multiview', '5:workflows', '6:recordings', '7:media']);
  assert.deepEqual(ids({ lyrics: 1 }), ['1:scripture', '2:lyrics', '3:notes', '4:studio', '5:multiview', '6:workflows', '7:recordings', '8:media']);
  // Without Studio access the dock has no Multiview, Workflows or Media, and Scripture and Notes appear once they exist.
  assert.deepEqual(ids({ presentation: 1, scripture: 1 }, false), ['1:presentation', '2:scripture', '3:studio', '4:recordings']);
  assert.equal(dockGroupVisible('scripture', 0, true), true);
  assert.equal(dockGroupVisible('lyrics', 0, true), false);
  assert.ok(dockItems({ presentation: 1, scripture: 1, lyrics: 1, notes: 1, timer: 1 }, true).length <= 10);
});

test('⌥0–⌥9 read the number row; Shift, Ctrl, ⌘, AltGr and the number pad do not', () => {
  const key = (patch: Partial<DockKey> = {}): DockKey => ({ code: 'Digit3', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, ...patch });
  assert.equal(dockKeyNumber(key()), 3);
  assert.equal(dockKeyNumber(key({ code: 'Digit9' })), 9);
  assert.equal(dockKeyNumber(key({ code: 'Digit0' })), 0);
  for (const event of [key({ altKey: false }), key({ shiftKey: true }), key({ ctrlKey: true }), key({ metaKey: true }),
    key({ code: 'Numpad3' }), key({ code: 'Numpad0' }), key({ code: 'KeyA' }), key({ isComposing: true }), key({ getModifierState: name => name === 'AltGraph' })]) {
    assert.equal(dockKeyNumber(event), null);
  }
});

test('pressing a channel kind’s number again moves to its next channel', () => {
  assert.equal(nextDockChannel(['a', 'b', 'c'], null, 'b'), 'b', 'from another page, resume the last channel');
  assert.equal(nextDockChannel(['a', 'b', 'c'], null, 'gone'), 'a');
  assert.equal(nextDockChannel(['a', 'b', 'c'], 'b', 'b'), 'c', 'already there: the next one');
  assert.equal(nextDockChannel(['a', 'b', 'c'], 'c', 'c'), 'a', 'wraps around');
  assert.equal(nextDockChannel(['a'], 'a', 'a'), null, 'only one: stay');
  assert.equal(nextDockChannel([], null, null), null);
});

test('on a Mac the dock keys leave text boxes to typing, but not search boxes; Windows types nothing with Alt', () => {
  // A stand-in for a focused element: `closest` finds the field it sits in.
  const field = (kind: 'text' | 'search' | 'button') => ({
    closest: (selector: string) => (kind === 'button' ? null : selector.includes('textarea') ? { matches: (search: string) => kind === 'search' && search.includes('type="search"') } : null),
  }) as unknown as EventTarget;
  assert.equal(typesWithOption(field('text'), true), true, '⌥3 types £ in a Mac text box');
  assert.equal(typesWithOption(field('search'), true), false, 'search boxes still switch the dock');
  assert.equal(typesWithOption(field('button'), true), false);
  assert.equal(typesWithOption(field('text'), false), false, 'Alt+3 types nothing on Windows');
  assert.equal(typesWithOption(null, true), false);
});

test('a tooltip showing on hover or focus never pauses shortcuts; a menu or popover does', () => {
  // Stand-ins for Reka's popper wrappers: a tooltip's holds a role=tooltip element.
  const wrapper = (tooltip: boolean) => ({
    matches: (selector: string) => selector === '[data-reka-popper-content-wrapper]',
    querySelector: (selector: string) => (tooltip && selector.includes('role="tooltip"') ? {} : null),
    closest: () => null,
    getClientRects: () => [{}],
  });
  const page = (...elements: object[]) => ({ querySelectorAll: () => elements }) as unknown as Document;
  assert.equal(hasOpenMenu(page(wrapper(true))), false);
  assert.equal(hasKeyboardPopup(page(wrapper(true))), false);
  assert.equal(hasOpenMenu(page(wrapper(false))), true);
  assert.equal(hasKeyboardPopup(page(wrapper(true), wrapper(false))), true);
});

test('no screen hard-codes a Mac key symbol: labels come from platform-keys', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/src');
  const offenders: string[] = [];
  const walk = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(vue|ts|css|html)$/.test(entry.name) && !file.endsWith(path.join('lib', 'platform-keys.ts'))) {
        const code = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
        code.split('\n').forEach((line, index) => { if (appleSymbols.test(line)) offenders.push(`${path.relative(root, file)}:${index + 1}`); });
      }
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
});
