import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { effectScope, nextTick, shallowReactive } from '../../frontend/node_modules/vue/index.mjs';
import type { RemoteAction, RemoteCue, RemoteFailure, RemoteQuestion } from '../../shared/remote-control.js';
import type { RemoteClient, RemoteOutcome, RemoteStage } from '../../frontend/src/remote/types.js';
import { createAnswers, useAnswer } from '../../frontend/src/remote/state/answers.js';
import { betterBrowser } from '../../frontend/src/remote/state/browser.js';
import { cueOf, keyOf, MOST_VERSES, passage, shortTitle, slideCue, stretch, verseAfter, verseCue, within, type CueItem } from '../../frontend/src/remote/state/cues.js';
import { keep, SERVICE } from '../../frontend/src/remote/state/kept.js';
import { createLayers } from '../../frontend/src/remote/state/layers.js';
import { createLocks, REST_TAKE } from '../../frontend/src/remote/state/locks.js';
import { createNotices } from '../../frontend/src/remote/state/notices.js';
import { createPress, watchFingers, type Press } from '../../frontend/src/remote/state/press.js';
import { createStill } from '../../frontend/src/remote/state/still.js';
import { layoutFor } from '../../frontend/src/remote/state/viewport.js';
import { pageFor, refusal, settled, words } from '../../frontend/src/remote/words.js';

// The phone's words, and the small rules behind its buttons that need no browser.

test('every sentence is written the way Lumen writes', () => {
  const every: string[] = [];
  const read = (value: unknown, at: string): void => {
    if (typeof value === 'string') every.push(value);
    else if (typeof value === 'function') read(at.endsWith('tile') ? value('Band', 7, { live: true, preview: true, taps: true }) : /areaName|tab$/.test(at) ? value('audio') : /turnedOff|deleted|canUse/.test(at) ? value(['scenes', 'lyrics', 'audio']) : /isOn|took/.test(at) ? value('Ruth', 'notes') : /seconds|fadeTo/.test(at) ? at.endsWith('To') ? value('Band', 500) : value(500) : value('Band', 3, 8), at);
    else for (const [key, one] of Object.entries(value as object)) read(one, `${at}.${key}`);
  };
  read(words, 'words');
  assert.ok(every.length > 130);
  for (const text of every) assert.ok(text && !/['"]|\.\.\.|undefined|null|NaN|\s{2}/.test(text), text);
  assert.equal(words.turnedOff(['lyrics']), 'Lyrics was turned off for you.');
  assert.equal(words.turnedOff(['scenes', 'lyrics', 'audio']), 'Scenes, Lyrics and Main audio were turned off for you.');
  assert.equal(words.deleted(['lyrics']), 'Lyrics was deleted on the computer.');
  assert.equal(words.scenes.tile('Band', 7, { live: true, preview: false, taps: true }), 'Band, scene 7, live');
  assert.equal(words.scenes.tile('Band', 7, { live: false, preview: false, taps: true }), 'Send live: Band, scene 7');
  // A name written from right to left must not turn the sentence around it.
  assert.equal(words.isLive('الكتاب'), '\u2068الكتاب\u2069 is live.');
});

test('every state before joining has its own words, and one button where it helps', () => {
  const at = 1_000_000, page = (stage: RemoteStage) => { const { title, text, more, button } = pageFor(stage, 'Sunday team', 'Ruth', at); return [title, text, ...(more ? [more] : []), ...(button ? [`[${button.label}${button.wait ? ' later' : ''}]`] : [])].join(' ' ); };
  assert.equal(page({ at: 'link', icon: false }), 'This link isn’t complete. Open the full link again, or scan the code on the computer.');
  assert.equal(page({ at: 'link', icon: true }), 'This icon lost its link. Open the link from your message.');
  assert.equal(page({ at: 'browser' }), 'This browser can’t open the remote. Open the link in Safari or Chrome. [Copy link]');
  assert.equal(page({ at: 'connecting', slow: false }).trim(), 'Connecting to Sunday team…');
  assert.equal(pageFor({ at: 'connecting', slow: false }, '', '', at).title, 'Connecting…');
  assert.equal(page({ at: 'connecting', slow: true }), 'Still connecting. Check that Lumen is open on the computer.');
  assert.equal(page({ at: 'away', who: 'phone', since: at }), 'This phone is offline. Turn on Wi-Fi or mobile data. This page connects on its own. [Try again]');
  assert.equal(page({ at: 'away', who: 'station', since: at - 19_999 }), 'Can’t reach Lumen. Open Lumen on the computer and check its internet. This page connects on its own.');
  assert.match(page({ at: 'away', who: 'station', since: at - 20_000 }), /If Lumen is open there, this link may have ended\. Ask for a new one\.$/);
  assert.equal(page({ at: 'approval', number: 42 }), 'Waiting to be let in. Ask the person at the computer to allow Ruth.');
  const refused = (reason: Extract<RemoteStage, { at: 'refused' }>['reason'], againAt: number | null = null) => page({ at: 'refused', reason, againAt });
  assert.equal(refused('ended'), 'This link has ended. Ask the person who sent it for a new one.'); assert.equal(refused('expired'), refused('ended'));
  assert.equal(refused('released'), 'This link no longer works. Ask for a new one.');
  assert.equal(refused('removed'), 'You were disconnected. The person at the computer removed this phone. [Ask to join]');
  assert.equal(refused('declined', at + 30_000), 'You weren’t let in. Talk to the person at the computer. [Ask again later]');
  assert.equal(refused('declined'), 'You weren’t let in. Talk to the person at the computer.');
  assert.equal(refused('unanswered', 0), 'No answer yet. Ask again when someone is at the computer. [Ask again]');
  assert.equal(refused('full'), 'Too many phones are connected. Ask someone to remove one in Lumen. [Try again]');
  assert.equal(refused('slow-down', at + 9000), 'Others are being let in. This page asks again by itself.');
  assert.equal(refused('version'), 'Update needed. Reload this page. If that doesn’t help, update Lumen on the computer. [Reload]');
});

test('every reason a tap can fail has its own words', () => {
  const take: RemoteAction = { do: 'take', scene: 'a', how: 'cut', saw: '' }, mute: RemoteAction = { do: 'audio', source: 'a', muted: true }, why = (reason: RemoteFailure | 'offline', more = {}) => refusal({ ok: false, why: reason, message: 'From the station.', ...more }, take, 'scenes', true);
  assert.equal(why('held', { by: 'Daniel', area: 'lyrics' }), 'Daniel is on Lyrics.');
  assert.equal(why('changed'), 'That changed just now. Tap again if you still want it.');
  assert.equal(why('late'), 'That took too long to arrive. Tap again if you still want it.');
  assert.equal(why('gone'), 'That isn’t there any more. Choose another.');
  assert.equal(why('area'), 'Scenes was turned off for you.');
  assert.equal(why('engine'), 'Live pictures are off. Choose Start engine on the computer.');
  assert.equal(why('busy'), 'Lumen is still working on the last taps. Try again in a moment.');
  assert.equal(why('paused'), 'The remote is paused. Open Lumen on the computer to continue.');
  assert.equal(why('offline'), 'Not sent. Try again when this phone is connected.');
  assert.equal(why('error'), 'From the station.');
  const unknown: RemoteOutcome & { ok: false } = { ok: false, why: 'unknown', message: '', later: new Promise(() => {}) };
  assert.equal(refusal(unknown, take, 'scenes', true), 'We don’t know if that went live. Check the picture.');
  assert.equal(refusal(unknown, take, 'scenes', false), 'We don’t know if that went live. Check the screen.');
  assert.equal(refusal(unknown, mute, 'audio', true), 'We don’t know if that worked. Check the picture.');
  const next: RemoteAction = { do: 'workflow', run: 'a', step: 1 };
  assert.equal(refusal({ ok: false, why: 'gone', message: '' }, next, 'scenes', true), 'That workflow has ended.'); assert.equal(settled(next, true), 'It went live.');
  assert.deepEqual([[], ['Welcome'], ['Welcome', 'Stage follows Program'], ['Welcome', 'Stage follows Program', 'Music fades out']].map(words.workflow.paused),
    ['Paused.', 'Paused. Next: Welcome', 'Paused. Next: Welcome and Stage follows Program', 'Paused. Next: Welcome and 2 more']);
  assert.deepEqual([settled(take, true), settled(take, false)], ['It went live.', 'That didn’t go live. Tap again if you still want it.']);
});

test('a live button takes no second press before the answer, nor right after it', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let now = 0, answer!: (ok: boolean) => void; const locks = createLocks(() => now), press = (button = 'cut', group = 'program') => locks.run(group, button, () => new Promise<boolean>(done => { answer = done; }), ok => ok ? REST_TAKE : 100);
    const first = press();
    assert.deepEqual(locks.waiting('program'), { button: 'cut', slow: false });
    assert.equal(await press('fade'), null, 'Fade waits for Cut as well');
    const other = press('send', 'channel:bible'); assert.ok(locks.waiting('channel:bible'), 'but nothing else does'); answer(true); await other;
    mock.timers.tick(399); assert.equal(locks.waiting('program')!.slow, false); mock.timers.tick(1); assert.equal(locks.waiting('program')!.slow, true);
    // The first promise's own resolver was replaced by the second press, so start again for the rest.
    locks.rest('program', 0); void first;
    const next = createLocks(() => now); const done = next.run('program', 'cut', async () => true, () => REST_TAKE); assert.equal(await done, true);
    assert.equal(next.waiting('program'), null); assert.equal(await next.run('program', 'cut', async () => true, () => 0), null);
    now = REST_TAKE - 1; assert.equal(next.open('program'), false); now++; assert.equal(next.open('program'), true);
    next.rest('*', 300); assert.equal(next.open('program'), false); assert.equal(next.open('audio:muted'), false); now += 300; assert.equal(next.open('program'), true);
    next.rest('program', 1000); next.rest('program', 10); now += 999; assert.equal(next.open('program'), false, 'a rest is never cut short');
    now++; await assert.rejects(next.run('program', 'cut', async () => { throw new Error('no'); }, () => 0)); assert.equal(next.waiting('program'), null); assert.equal(next.open('program'), true);
  } finally { mock.timers.reset(); }
});

test('a tap counts only for what was under the finger when it went down', () => {
  let order = 'a b c'; const press = createPress(() => order), up = { detail: 1 };
  press.down('b'); assert.equal(press.counts('b', up), true);
  press.down('b'); assert.equal(press.counts('c', up), false);
  press.down('b'); order = 'b a c'; assert.equal(press.counts('b', up), false);
  press.down('b'); press.cancel(); assert.equal(press.counts('c', { detail: 0 }), true, 'a screen reader has no finger');
});

test('two taps in one place are one tap when something else is there by the second', () => {
  const button = () => { const self = { closest: () => self }; return self as unknown as Element; }, one = button(), other = button(), heard: Record<string, (event: object) => void> = {};
  let now = 10_000, there = one; const clock = mock.method(performance, 'now', () => now); Object.assign(globalThis, { document: { elementFromPoint: () => there } });
  watchFingers({ addEventListener: (name: string, run: (event: object) => void) => { heard[name] = run; } } as unknown as Window);
  const down = (x = 100) => heard.pointerdown({ target: there, clientX: x, clientY: 100 }), lift = () => { now += 60; heard.pointerup({}); };
  /** A finger comes down on what is there, so long after the last one lifted. Does the tap count? */
  const tap = (press: Press, after: number, x?: number) => { now += after; down(x); press.down('it'); lift(); return press.counts('it', { detail: 1 }); };
  try {
    const press = createPress(() => '');
    assert.equal(tap(press, 5000), true); assert.equal(tap(press, 499), true, 'The same button is still there'); assert.equal(tap(press, 499), true);
    there = other; assert.equal(tap(press, 499), false, 'Something else is there now'); assert.equal(tap(press, 100), false, 'A third one is no other'); assert.equal(tap(press, 500), true, 'A moment later it is meant');
    there = one; assert.equal(tap(press, 100, 139), false); assert.equal(tap(press, 100, 141), true, 'Another place is another tap');
    now += 5000; down(); heard.pointercancel({}); there = other; assert.equal(tap(press, 100), true, 'A touch that became a scroll was no tap');
    const fresh = createPress(() => ''); assert.equal(tap(fresh, 100), false, 'It has come between the two taps'); assert.equal(tap(fresh, 500), true);
    now += 5000; down(); lift(); assert.equal(press.counts('it', { detail: 1 }), false, 'The finger went down on something else, and Android clicks what is there when it lifts');
    now += 501; assert.equal(press.counts('it', { detail: 1 }), true, 'A screen reader that clicks like a finger');
  } finally { clock.mock.restore(); Reflect.deleteProperty(globalThis, 'document'); }
});

test('nothing moves under a finger, nor for a second after it', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let now = 0; const done: string[] = [], still = createStill(1000, () => now), pass = (ms: number) => { now += ms; mock.timers.tick(ms); };
    still.later(() => done.push('a')); assert.deepEqual(done, ['a'], 'at once when nobody touches the list');
    still.down(); still.later(() => done.push('b')); pass(5000); assert.deepEqual(done, ['a']);
    still.up(); still.later(() => done.push('c')); pass(999); assert.deepEqual(done, ['a']); pass(2000); assert.deepEqual(done, ['a', 'c'], 'only the newest change');
    still.down(); still.up(); still.later(() => done.push('d')); still.now(() => done.push('own tap')); pass(3000); assert.deepEqual(done, ['a', 'c', 'own tap']);
  } finally { mock.timers.reset(); }
});

test('Back closes one thing after the other, and then asks', () => {
  const entries: unknown[] = [null], listeners = new Set<() => void>(); let at = 0, asked = 0; const closed: string[] = [];
  const move = (by: number) => { at = Math.max(0, at + by); for (const listener of [...listeners]) listener(); };
  const page = { location: { href: 'https://remote.test/#x' }, history: { get state() { return entries[at]; }, pushState(state: unknown, _: string, url: string) { assert.equal(url, 'https://remote.test/#x'); entries.splice(++at); entries[at] = state; }, go: move },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener), removeEventListener: (_: string, listener: () => void) => listeners.delete(listener) } as unknown as Window;
  const layers = createLayers(page, () => { asked++; });
  layers.settle(); assert.equal(at, 1); move(-1); assert.equal(asked, 1); layers.settle(); assert.equal(at, 1, 'the next tap puts the question back');
  const song = layers.push(() => closed.push('song')); layers.push(() => closed.push('sheet')); assert.equal(at, 3);
  move(-1); assert.deepEqual(closed, ['sheet']); move(-1); assert.deepEqual(closed, ['sheet', 'song']); assert.equal(asked, 1);
  song(); assert.equal(at, 1, 'closed by Back already');
  const again = layers.push(() => closed.push('no')); again(); assert.equal(at, 1, 'its own close button takes the entry away'); assert.ok(!closed.includes('no'));
  layers.dispose(); assert.equal(listeners.size, 0);
});

test('a reload comes back to the same place, but not a week later', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1e12 });
  const stored = new Map<string, string>(), store = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } };
  Object.assign(globalThis, { sessionStorage: store }); Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true, writable: true });
  try {
    const open = (where: 'session' | 'local') => keep(where, where, { tab: 'scenes', tiles: 'large' });
    for (const where of ['session', 'local'] as const) { open(where).tab = 'lyrics'; await nextTick(); assert.deepEqual({ ...open(where) }, { tab: 'lyrics', tiles: 'large' }); }
    mock.timers.setTime(1e12 + SERVICE); assert.equal(open('session').tab, 'scenes', 'What was ready last week is not ready now'); assert.equal(open('local').tab, 'lyrics', 'the tab and sizes are');
    stored.set('session', '{broken'); assert.equal(open('session').tab, 'scenes'); stored.set('session', 'null'); assert.equal(open('session').tab, 'scenes');
  } finally { mock.timers.reset(); }
});

test('sizes choose the layout', () => {
  const sizes = { phone: [[375, 629], [390, 664], [393, 659], [360, 640], [411, 834], [375, 548], [360, 512]], small: [[320, 454], [277, 492], [240, 427], [195, 332], [180, 320]], side: [[750, 340], [640, 320], [863, 360], [568, 250]], tablet: [[820, 1180], [768, 1024], [600, 960]], wide: [[1180, 820], [1024, 768]] };
  for (const [layout, all] of Object.entries(sizes)) for (const [width, height] of all) assert.equal(layoutFor(width, height), layout, `${width}x${height}`);
  assert.equal(layoutFor(390, 664, 32), 'small', 'Letters twice as large need twice the page');
});

const verse = (at: number, endVerse?: number, versionId = 'KJV'): RemoteCue => ({ title: `1 Samuel 3:${at}${endVerse ? `–${endVerse}` : ''}`, text: `Verse ${at}`, selection: { kind: 'scripture', versionId, book: 9, chapter: 3, verse: at, ...(endVerse && { endVerse }) } });
test('verses are added one by one, up to what the station takes', () => {
  const chapter = Array.from({ length: 21 }, (_, at) => verse(at + 1)), start = verseCue(chapter[4]);
  assert.deepEqual([start.name, start.title, shortTitle('John 3:16'), shortTitle('الكتاب 3:16')], ['1\u00a0Sam\u00a03:5', '1\u00a0Samuel 3:5', 'John\u00a03:16', 'الكتاب\u00a03:16']);
  let now = start; for (let count = 2; count <= MOST_VERSES; count++) now = stretch(chapter, now.item, 1)!;
  assert.equal(now.name, '1\u00a0Sam\u00a03:5–16'); assert.equal(stretch(chapter, now.item, 1), null, 'twelve at most'); assert.equal(stretch(chapter, start.item, -1), null);
  const two = stretch(chapter, start.item, 1)!; assert.equal(two.text, '5 Verse 5\n\n6 Verse 6'); assert.equal(stretch(chapter, two.item, -1)!.key, start.key);
  assert.equal(stretch(chapter, chapter[20].selection, 1), null, 'nothing after the last one'); assert.equal(verseAfter(chapter, now.item)?.title, '1 Samuel 3:17'); assert.equal(verseAfter(chapter, chapter[20].selection), null);
  // Some translations put two verses into one.
  const joined = [verse(1), verse(2, 3), verse(4)]; assert.equal(stretch(joined, joined[0].selection, 1)!.text, '1 Verse 1\n\n2–3 Verse 2'); assert.equal(passage([joined[1]]).key, keyOf(joined[1].selection));
  const live = verse(5, 7).selection as CueItem; assert.ok(within(verse(6).selection, live)); assert.ok(!within(verse(6, 8).selection, live)); assert.ok(!within(verse(6, undefined, 'TWI').selection, live));
});

test('a slide with its note’s title goes by its own words', () => {
  const slide = (title: string, text: string) => ({ id: 'a', title, text }), names = (shared: boolean, title: string, text: string) => { const { name, text: rest } = slideCue(slide(title, text), shared); return [name, rest]; };
  assert.deepEqual(names(true, 'Walking by faith', '\nKeep your eyes ahead\nNot at the ground.'), ['Keep your eyes ahead', 'Not at the ground.']); assert.deepEqual(names(false, 'Welcome', 'We begin at ten.'), ['Welcome', 'We begin at ten.']);
  assert.deepEqual(names(true, 'Walking by faith', ''), ['Walking by faith', ''], 'a picture has no words'); assert.deepEqual(names(false, '', 'We begin at ten.'), ['We begin at ten.', '']); assert.deepEqual(names(false, '', ''), ['a', '']);
  const live = (of: number, title: string) => cueOf({ key: 'a', title, reference: '', text: 'Keep your eyes ahead', slide: 'a', place: { group: 'faith', title: 'Walking by faith', at: 1, of } })!.name;
  assert.deepEqual([live(5, 'Walking by faith'), live(1, 'Walking by faith'), live(5, 'Three questions')], ['Keep your eyes ahead', 'Walking by faith', 'Three questions']);
});

test('browsers inside other apps are told apart', () => {
  assert.equal(betterBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 350.0'), 'Safari');
  assert.equal(betterBrowser('Mozilla/5.0 (Linux; Android 15; wv) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/490.0]'), 'Chrome');
  assert.equal(betterBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'), null);
});

test('a notice replaces the one it is about, and leaves by itself', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const said: string[] = [], { add, shown, has } = createNotices(text => said.push(text));
    add({ key: 'a', text: 'One.', ms: 1000 }); add({ key: 'b', text: 'Two.' }); mock.timers.tick(900); add({ key: 'a', text: 'Three.', ms: 1000 }); mock.timers.tick(900);
    assert.deepEqual(shown.map(({ text }) => text), ['Two.', 'Three.']); mock.timers.tick(100); assert.equal(has('a'), false); assert.deepEqual(said, ['One.', 'Two.', 'Three.']);
  } finally { mock.timers.reset(); }
});

test('one question at a time, and only the newest answer counts', async () => {
  const asked: { text: string; settle: (value?: unknown) => void; fail: (error: Error) => void }[] = [], now = shallowReactive({ text: 'j', list: '1' }), scope = effectScope();
  const client = shallowReactive({ connection: 'on', ask: (question: Extract<RemoteQuestion, { ask: 'search' }>) => new Promise((settle, fail) => { asked.push({ text: question.text, settle, fail }); }) }) as unknown as RemoteClient & { connection: string };
  const answers = createAnswers(client), found = scope.run(() => useAnswer<'search'>(client, answers, () => now.text ? { ask: 'search', channel: 'bible', text: now.text } : null, () => now.list))!, settle = async () => { for (let at = 0; at < 6; at++) await nextTick(); };
  now.text = 'jo'; await settle(); now.text = 'john'; await settle(); assert.deepEqual(asked.map(({ text }) => text), ['j']);
  asked[0].settle('old'); await settle(); assert.equal(found.value.value, null); assert.deepEqual(asked.map(({ text }) => text), ['j', 'john']);
  asked[1].settle('new'); await settle(); assert.equal(found.value.value, 'new'); assert.equal(found.busy.value, false); assert.equal(found.fresh.value, true);
  now.text = 'x'; await settle(); assert.equal(found.fresh.value, false); asked[2].fail(new Error('Not now.')); await settle(); assert.deepEqual([found.problem.value, found.value.value], ['Not now.', null], 'old verses don’t stand below new words');
  client.connection = 'lost'; await settle(); client.connection = 'on'; await settle(); assert.equal(asked.length, 4, 'asked again once connected'); asked[3].settle('there'); await settle(); assert.deepEqual([found.value.value, found.problem.value], ['there', '']);
  now.text = 'john'; await settle(); assert.equal(asked.length, 4, 'known already'); assert.equal(found.value.value, 'new');
  now.list = '2'; await settle(); assert.deepEqual([found.value.value, found.fresh.value, asked.length], ['new', true, 5], 'a list that someone edits stays until the new one is there'); asked[4].fail(new Error('Not now.')); await settle(); assert.equal(found.value.value, 'new', 'also when that doesn’t work');
  now.list = '3'; await settle(); asked[5].settle('newer'); await settle(); assert.equal(found.value.value, 'newer'); now.text = ''; await settle(); assert.equal(found.value.value, null); scope.stop();
});
