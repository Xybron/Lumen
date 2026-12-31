// The phone's screens with a station that isn't there (frontend/src/remote/dev), in Chrome and Safari's engine. Every
// state is measured at every size people hold, and real taps try what goes live, Back, the keyboard and everything
// that changes while someone looks at it.
//   node backend/test/remote-phone-screens-browser.mjs [chrome|safari] [390x664] [Lyrics]
//   LUMEN_SCREENSHOT_DIR=<folder>   keeps a picture of every state
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright-core';
import vue from '../../frontend/node_modules/@vitejs/plugin-vue/dist/index.mjs';
import { build } from '../../frontend/node_modules/vite/dist/node/index.js';
import { headersFor } from '../../remote-relay/scripts/build.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';

const only = process.argv.slice(2), shots = process.env.LUMEN_SCREENSHOT_DIR ?? '', temp = await testTempDir('lumen-phone-screens-'), site = path.join(temp, 'page');
const chrome = process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', safari = process.env.LUMEN_WEBKIT_PATH ?? path.join(os.homedir(), 'Library/Caches/ms-playwright/webkit-2336/pw_run.sh');
const wait = ms => new Promise(done => setTimeout(done, ms)), started = performance.now(), failed = [], errors = [];
async function until(what, ready, ms = 6000) { for (const end = Date.now() + ms; ;) { if (await ready()) return; if (Date.now() > end) throw new Error(`Still waiting for ${what}`); await wait(20); } }

/** The last number is what a phone keeps free below. 240 × 427 is 360 × 640 enlarged to 150 %. */
const SIZES = ['375x629', '390x664', '393x659', '360x640', '240x427', '750x340', '640x320', '411x834x24', '820x1180', '1180x820'];
/** A case of the dev page, then the names of what is pressed there. `Find a song=light` types, `Scenes?` may be missing, and a number waits. */
const STATES = {
  link: ['link'], icon: ['icon'], browser: ['browser'], connecting: ['slow', 450], offline: ['offline'], away: ['gone'], name: ['name'], email: ['email', 'Your name=Ruth', 'Email=ruth', 'Send code'], code: ['code-wrong'], 'code-long': ['code-old'], 'code-address': ['code', 'Use another address'],
  approval: ['approval'], ended: ['ended'], removed: ['removed'], declined: ['declined'], unanswered: ['unanswered'], full: ['full'], wait: ['wait'], version: ['version'], nothing: ['nothing'], paused: ['paused'], asleep: ['asleep'],
  'scenes-first': ['every', 'Scenes?'], scenes: ['every', 'Scenes?', 'Scripture, scene 3'], 'scenes-one': ['one'], 'scenes-two': ['two', 'Scenes?', 'Wide camera'], 'scenes-none': ['none', 'Scenes?'], 'scenes-sixty': ['sixty', 'Scenes?', 'Menu', 'Small', 'Close', 'Baptism pool'],
  'scenes-taps-live': ['every', 'Scenes?', 'Scripture, scene 3', 'Menu', 'Tap to go live'], 'scenes-held': ['held', 'Scenes?', 'Scripture, scene 3'], 'scenes-reconnecting': ['reconnecting', 'Scenes?', 'Scripture, scene 3'], 'scenes-lost': ['lost', 'Scenes?'], 'scenes-outage': ['outage', 'Scenes?'],
  'scenes-engine-off': ['engine-off', 'Scenes?'], 'scenes-no-pictures': ['no-pictures', 'Scenes?', 'Scripture, scene 3'], 'scenes-coming': ['coming', 'Scenes?', 'Scripture, scene 3'], 'scenes-rest': ['rest', 'Scenes?'], 'scenes-blocked': ['blocked', 'Scenes?'], 'scenes-nearby': ['nearby', 'Scenes?'],
  'scenes-no-logo': ['no-logo', 'Scenes?'], 'scenes-workflow': ['workflow', 'Scenes?', 'Scripture, scene 3'], 'scenes-workflow-next': ['workflow-next', 'Scenes?'], 'scenes-workflow-paused': ['workflow-paused', 'Scenes?'], 'scenes-workflow-done': ['workflow-done', 'Scenes?', 'Scripture, scene 3'], menu: ['every', 'Scenes?', 'Menu'], leave: ['every', 'Menu', 'Leave this remote'],
  scripture: ['every', 'Scripture'], 'scripture-passage': ['every', 'Scripture', 'One more verse', 'One more verse'], 'scripture-search': ['every', 'Scripture', 'Reference or words=john 3:16-18', 'John 3:16–18'], 'scripture-books': ['every', 'Scripture', 'Reference or words=sam'], 'scripture-none': ['every', 'Scripture', 'Reference or words=zzz'],
  'scripture-recent': ['every', 'Scripture', 'Recent'], 'scripture-translations': ['every', 'Scripture', 'Translation'], 'scripture-arabic': ['every', 'Scripture', 'Translation', 'ARA'], 'scripture-long': ['every', 'Scripture', 'Translation', 'LONG'], 'scripture-hidden': ['hidden', 'Scripture'], 'scripture-held': ['held', 'Scripture'],
  'scripture-picture': ['every', 'Scripture', 'Enlarge the picture?'], 'scripture-no-pictures': ['no-pictures', 'Scripture'], 'scripture-two': ['two-channels', 'Scripture', 'Channel: Scripture'], 'scripture-taps-live': ['every', 'Scripture', 'Menu', 'Tap to go live · Scripture?', 'Tap to go live?'],
  lyrics: ['every', 'Lyrics'], 'lyrics-song': ['every', 'Lyrics', 'Every Morning New'], 'lyrics-long': ['every', 'Lyrics', 'Find a song=never meant', 'A Song with a Title'], 'lyrics-arabic': ['every', 'Lyrics', 'نرنم'], 'lyrics-empty': ['empty', 'Lyrics'],
  notes: ['every', 'Notes'], 'notes-choose': ['every', 'Notes', 'Walking by faith'], 'notes-search': ['every', 'Notes', 'Find a slide', 'Find a slide=the'], 'notes-speech': ['speech', 'Notes'], 'notes-empty': ['empty', 'Notes'], slides: ['every', 'Slides', 'Before the service', 'News'], audio: ['every', 'Audio'], 'audio-muted': ['muted', 'Audio'], 'audio-none': ['silent', 'Audio'],
};
/** In the page, before its own scripts. */
const HELP = () => {
  const words = element => (element.getAttribute('aria-label') ?? (element.labels?.[0] ?? element).textContent).replaceAll('\u00a0', ' ').trim();
  addEventListener('securitypolicyviolation', event => { console.error(`The page's policy refused ${event.violatedDirective}`); });
  window.frames2 = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  // Long enough for an answer and what is drawn from it.
  const answered = async () => { for (let at = 0; at < 4; at++) await new Promise(done => setTimeout(done)); };
  window.go = async ([name, ...steps]) => {
    window.fake.delay = 0; await window.show(name); await answered();
    for (const step of steps) {
      if (typeof step === 'number') { await new Promise(done => setTimeout(done, step)); continue; }
      const [aim, text] = step.replace(/\?$/, '').split('='), all = [...document.querySelectorAll('.remote button, .remote input')].filter(element => !element.closest('[inert]')), found = all.find(element => words(element) === aim) ?? all.find(element => words(element).startsWith(aim));
      if (!found) { if (step.endsWith('?')) continue; throw new Error(`Nothing is called ${aim}. There is: ${all.map(words).join(' | ')}`); }
      if (text === undefined) found.click(); else { found.value = text; found.dispatchEvent(new Event('input', { bubbles: true })); await new Promise(done => setTimeout(done, 230)); }
      await answered();
    }
    await window.frames2();
  };
  /** The list has stopped gliding to its place. */
  window.settled = async () => { const list = document.querySelector('.list-scroll'); for (let top = NaN, calm = 0; calm < 4;) { await new Promise(done => setTimeout(done, 80)); calm = top === list.scrollTop ? calm + 1 : 0; top = list.scrollTop; } };
  /** The station answers when the test says so. */
  window.keep = () => { window.fake.kept = new Promise(done => { window.answer = done; }); };
  window.places = () => [...document.querySelectorAll('.desk button, .desk .picture')].filter(element => !element.closest('.over-list')).map(element => { const { x, y, width, height } = element.getBoundingClientRect(); return [x, y, width, height].map(Math.round).join(' '); });
  /** Between a finger that lifts and the next one. On a busy computer that can take too long to be a double tap. */
  let lifted = 0; addEventListener('pointerup', () => { lifted = performance.now(); }, true); addEventListener('pointerdown', () => { window.gap = performance.now() - lifted; }, true);
  /** Presses `first`, and `second` as soon as `then` is true. A computer with a lot to do can't come between them here. */
  window.twice = async (first, then, second) => { first.click(); do await window.frames2(); while (!then()); second.click(); await window.frames2(); };
  /** Presses again and again. How long after the first answer did a second tap go out? */
  window.rested = async (selector, delay = 60) => {
    const acts = () => window.fake.calls.filter(({ what }) => what === 'act'), from = acts().length, end = performance.now() + 6000; window.fake.delay = delay;
    while (acts().length < from + 2 && performance.now() < end) { document.querySelector(selector).click(); await new Promise(done => setTimeout(done, 5)); }
    const [first, second] = acts().slice(from); return second ? second.at - first.at - delay : Infinity;
  };
};
async function open(browser, size, name = 'every', options = {}) {
  const [width, height, inset] = size.split('x').map(Number), context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: browser.browserType() === chromium, deviceScaleFactor: shots ? 2 : 1, ...options }), page = await context.newPage();
  page.setDefaultTimeout(6000); page.setDefaultNavigationTimeout(30_000); page.on('pageerror', error => errors.push(error.stack)); page.on('console', message => { if (['error', 'warning'].includes(message.type())) errors.push(message.text()); });
  await page.addInitScript(HELP); await page.goto(`${base}/?case=${name}`);
  if (inset) await page.evaluate(inset => document.documentElement.style.setProperty('--in-b', `${inset}px`), inset);
  return page;
}
/** Where a finger would go, after scrolling to it like a person. */
const spot = (page, target) => (typeof target === 'string' ? page.locator(target).first() : target).evaluate(element => {
  element.scrollIntoView({ block: 'nearest' }); const box = element.getBoundingClientRect(), [x, y] = [box.x + box.width / 2, box.y + box.height / 2], hit = document.elementFromPoint(x, y);
  if (!element.contains(hit)) throw new Error(`${element.outerHTML.slice(0, 120)} lies below ${hit?.outerHTML.slice(0, 120)}`);
  return [x, y];
});
/** It asks nobody whether the button is ready. */
const tap = async (page, target) => page.touchscreen.tap(...await spot(page, target));
/** Two taps in the same place, as fast as a nervous thumb: what the first one closes or changes, the second one finds. */
const double = async (page, target) => { const at = Array.isArray(target) ? target : await spot(page, target); await page.touchscreen.tap(...at); await wait(120); await page.touchscreen.tap(...at); await wait(80); return page.evaluate(() => window.gap); };
const middle = async (page, target) => { const { x, y, width, height } = await target.boundingBox(); return [x + width / 2, y + height / 2]; };
const button = (page, name) => page.getByRole('button', { name, exact: true }), fake = (page, run, value) => page.evaluate(run, value);
const sent = page => page.evaluate(() => window.fake.acts()), text = async (page, selector) => (await page.locator(selector).first().innerText()).replaceAll('\u00a0', ' '), notice = (page, words) => page.locator('.notice', { hasText: words }).waitFor();
const buses = page => page.evaluate(() => ['preview', 'program'].map(bus => document.querySelector(`.bus.${bus} .bus-name span`).textContent).join(' > '));

async function layout(browser, engine, size) {
  const page = await open(browser, size, 'every', { reducedMotion: 'reduce' }), [width, height] = size.split('x').map(Number), found = [];
  for (const [name, steps] of Object.entries(STATES)) {
    for (const line of await page.evaluate(async steps => { await window.go(steps); return window.trouble(); }, steps)) found.push(`${name}: ${line}`);
    if (!shots) continue;
    // A picture as a person sees it: the tiles have theirs, and no ring, because fingers don't make one.
    await page.evaluate(async () => { const { activeElement: at } = document; if (at.matches('button')) at.blur(); await new Promise(done => setTimeout(done, 350)); });
    await page.screenshot({ path: path.join(shots, `${engine}-${size}-${name}.png`) });
  }
  assert.deepEqual(found, [], `${engine} at ${size}`);
  const seen = await page.evaluate(async () => {
    await window.go(['every', 'Scenes?', 'Scripture, scene 3']);
    const list = document.querySelector('.scenes .list-scroll').getBoundingClientRect(), rows = new Set([...document.querySelectorAll('.tile')].map(tile => tile.getBoundingClientRect()).filter(box => box.top >= list.top && box.bottom <= list.bottom).map(box => box.top));
    const free = [...document.querySelectorAll('.scenes .live-btn')].every(button => { const box = button.getBoundingClientRect(); return [[4, 24], [box.width - 4, 24], [box.width / 2, box.height - 2], [box.width / 2, 2]].every(([x, y]) => button.contains(document.elementFromPoint(box.left + x, box.top + y))); });
    const before = window.places(), moved = [], { fake } = window;
    for (const [what, run] of Object.entries({ held: () => fake.hold('scenes', 'Daniel'), outage: () => { fake.client.internet = false; }, reconnecting: () => { fake.client.connection = 'reconnecting'; }, lost: () => { fake.client.connection = 'lost'; }, back: () => { fake.client.connection = 'on'; fake.client.internet = true; fake.pictures({ nearby: true }); } })) {
      run(); await window.frames2(); const at = window.places().findIndex((place, index) => place !== before[index]); if (at >= 0) moved.push(`${what} moves ${before[at]} to ${window.places()[at]}`);
    }
    return { rows: rows.size, free, moved };
  });
  assert.ok(seen.rows >= (width < 300 ? 1 : 2), `${size} shows ${seen.rows} whole rows of scenes`); assert.ok(seen.free, 'Something lies over Cut or Fade'); assert.deepEqual(seen.moved, []);
  if (height > width) assert.ok(await page.evaluate(() => { const [cut, fade] = [...document.querySelectorAll('.scenes .live-btn')].map(element => element.getBoundingClientRect()); return cut.height >= 48 && fade.height >= 48 && cut.right < fade.left; }));
  await page.context().close();
}

const CHECKS = {
  async 'Cut and Fade: Preview moves only once it is live, and no second press counts'(browser) {
    const page = await open(browser, '390x664'), cut = '.scenes .live-btn', fade = '.scenes .live-btn.main';
    await tap(page, cut); assert.deepEqual(await sent(page), [], 'Nothing is ready yet');
    await tap(page, page.locator('.tile', { hasText: 'Scripture' })); await until('Preview', async () => await buses(page) === 'Scripture > Preacher'); assert.deepEqual(await sent(page), [], 'A scene in Preview goes nowhere');
    await fake(page, () => window.keep());
    await tap(page, cut); await tap(page, cut); await tap(page, fade); assert.equal(await buses(page), 'Scripture > Preacher');
    await page.locator('.scenes .live-btn.slow[aria-busy=true]', { hasText: 'Cut' }).waitFor(); assert.equal(await page.locator('.slow').count(), 1, 'Only the pressed button waits');
    await fake(page, () => window.answer()); await until('Program', async () => await buses(page) === 'Preacher > Scripture'); assert.deepEqual(await sent(page), [{ do: 'take', scene: 'scripture', how: 'cut', saw: 'run 0' }]);
    assert.equal(await text(page, '[role=status]'), 'Scripture is live.');
    await wait(550); await fake(page, () => { window.fake.outcomes.push({ ok: false, why: 'changed', message: '' }); });
    await page.locator(fade).evaluate(button => window.twice(button, () => document.querySelector('.notice'), button)); assert.equal((await sent(page)).length, 2, 'The second half of a double tap finds the buttons resting');
    await notice(page, 'That changed just now. Tap again if you still want it.'); assert.equal(await buses(page), 'Preacher > Scripture', 'Refused: Preview stays'); await wait(550);
    await fake(page, () => { let settle; window.fake.outcomes.push({ ok: false, why: 'unknown', message: '', later: new Promise(done => { settle = done; }) }); window.settle = settle; });
    await tap(page, fade); await notice(page, 'We don’t know if that went live. Check the picture.'); assert.equal(await buses(page), 'Preacher > Scripture');
    await fake(page, () => { window.fake.station.program('preacher'); window.settle({ ok: true }); }); await notice(page, 'It went live.'); assert.equal(await buses(page), 'Scripture > Preacher');
    assert.deepEqual((await sent(page)).slice(1), Array(2).fill({ do: 'take', scene: 'preacher', how: 'fade', ms: 500, saw: 'run 1' }));
    // What each kind of press rests for, at the least: the label under the finger has just changed.
    for (const [state, selector, rest] of [[STATES.scenes, cut, 500], [['every', 'Scenes', 'Menu', '1 s', 'Close', 'Band, scene 7'], fade, 1000], [STATES['scenes-taps-live'], '.tile', 500], [STATES.scripture, '.live-btn.main', 350], [STATES['scripture-taps-live'], '.cue:not(.live) .cue-main', 350], [STATES.audio, '.card-btn', 350]]) {
      const ms = await page.evaluate(async ([state, selector]) => { await window.go(state); return window.rested(selector); }, [state, selector]);
      assert.ok(ms > rest - 5 && ms < rest + 1200, `${state.join(' > ')} rests ${Math.round(ms)} ms`);
    }
  },
  async 'The workflow that runs: Next goes on once, and nothing else on the page moves for it'(browser) {
    for (const size of ['390x664', '750x340', '1180x820']) {
      const page = await open(browser, size), next = '.flow .live-btn', places = () => page.evaluate(() => [...document.querySelectorAll('.tile, .actions .live-btn')].map(element => { const { x, y, width, height } = element.getBoundingClientRect(); return [x, y, width, height].map(Math.round).join(); }));
      await fake(page, () => window.go(['every', 'Scenes?', 'Scripture, scene 3'])); const before = await places();
      await fake(page, () => window.fake.put('workflow', { run: 'run-1', step: 2, name: 'Sunday opening', state: 'running', now: 'Church video', next: ['Welcome'], at: Date.now() + 144_000 }));
      await page.locator('.flow').waitFor(); assert.deepEqual(await places(), before, size); assert.match(await text(page, '.flow'), /^2:2[34]\s+Church video\s+Next: Welcome\s+Next$/);
      await until('the count', async () => /^2:22/.test(await text(page, '.flow')));
      await fake(page, () => window.keep()); await tap(page, next); await tap(page, next); await fake(page, () => window.answer());
      await until('Program', async () => (await buses(page)).endsWith('> Welcome')); assert.deepEqual(await sent(page), [{ do: 'workflow', run: 'run-1', step: 2 }]); assert.equal(await text(page, '[role=status]'), 'Welcome is live.');
      assert.equal(await page.locator(next).count(), 0, 'Nothing comes after it'); assert.match(await text(page, '.flow'), /Welcome\s+The workflow is done\./);
      await fake(page, () => window.fake.put('workflow', undefined)); await page.locator('.flow').waitFor({ state: 'detached' }); assert.deepEqual(await places(), before);
      await fake(page, () => { window.fake.put('workflow', { run: 'run-2', step: 1, name: 'Sunday opening', state: 'running', now: 'Church video', next: ['Welcome'], at: null }); window.fake.hold('scenes', 'Daniel'); });
      await until('the hold', () => page.locator(`${next}[aria-disabled=true]`).count()); await tap(page, next); assert.equal((await sent(page)).length, 1, 'Someone else has Scenes');
      await page.context().close();
    }
  },
  async 'A press counts only for what was under the finger when it came down'(browser) {
    const page = await open(browser, '390x664'), at = async selector => { const box = await page.locator(selector).first().boundingBox(); await page.mouse.move(box.x + 20, box.y + 20); await page.mouse.down(); };
    await page.evaluate(() => window.go(['every', 'Scenes', 'Scripture, scene 3']));
    // The fourth of seven is still the fourth, and yet everything around it moved.
    await at('.tiles li:nth-child(4) .tile'); await fake(page, () => window.fake.put('scenes', window.fake.client.sections.scenes.toReversed())); await page.mouse.up(); await wait(60);
    assert.equal(await buses(page), 'Scripture > Preacher', 'The list changed under the finger');
    await at('.scenes .live-btn'); await fake(page, () => window.fake.station.program('band')); await page.mouse.up(); await wait(60); assert.deepEqual(await sent(page), [], 'Someone else changed Program');
    await page.evaluate(() => window.go(['every', 'Scenes', 'Menu', 'Tap to go live'])); await at('.tiles li:nth-child(4) .tile'); await fake(page, () => window.fake.station.program('band')); await page.mouse.up(); await wait(60); assert.deepEqual(await sent(page), [], 'also while taps go live');
    await page.evaluate(() => window.go(['every', 'Scripture'])); const box = page.locator('.list-scroll'), top = () => box.evaluate(list => list.scrollTop), before = await top();
    await box.evaluate(list => list.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))); await fake(page, () => window.fake.station.show('bible', { kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse: 30 }));
    await wait(400); assert.equal(await top(), before, 'The list stays while a finger is on it'); assert.match(await text(page, '.card-words'), /John 3:30/, 'What is live is shown at once');
    const moved = await box.evaluate(async list => { const at = list.scrollTop, from = performance.now(); list.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); while (performance.now() < from + 900 && list.scrollTop === at) await window.frames2(); return performance.now() - from; }); assert.ok(moved >= 900, `and for a second after it, not ${Math.round(moved)} ms`);
    await until('the list to follow', async () => await page.evaluate(() => { const row = document.querySelector('.list-scroll [data-live]').getBoundingClientRect(), list = document.querySelector('.list-scroll').getBoundingClientRect(); return row.top >= list.top && row.bottom <= list.bottom; }));
  },
  async 'Tap to go live: one tap, one scene, and it ends by itself'(browser) {
    const page = await open(browser, '390x664'), bar = page.locator('.taps-live'), on = (area = 'Scenes') => page.evaluate(area => window.go(['every', area, 'Menu', 'Tap to go live']), area);
    await on(); await fake(page, () => window.keep()); await tap(page, page.locator('.tile', { hasText: 'Lyrics' })); await tap(page, page.locator('.tile', { hasText: 'Wide camera' }));
    await fake(page, () => window.answer()); await until('Program', async () => await buses(page) === 'Preacher > Lyrics'); assert.deepEqual(await sent(page), [{ do: 'take', scene: 'lyrics', how: 'fade', ms: 500, saw: 'run 0' }]);
    await tap(page, button(page, 'Cut')); await wait(550); await tap(page, page.locator('.tile', { hasText: 'Wide camera' })); await until('the second one', async () => (await sent(page)).length === 2); assert.deepEqual((await sent(page))[1], { do: 'take', scene: 'wide', how: 'cut', saw: 'run 1' });
    for (const [why, run] of Object.entries({ 'someone else has it': () => window.fake.hold('scenes', 'Daniel'), 'the connection broke': () => { window.fake.client.connection = 'reconnecting'; }, 'the page was put away': () => { Object.defineProperty(document, 'hidden', { get: () => true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden; }, 'another page opened': () => [...document.querySelectorAll('.tabs button')].at(-1).click(), 'Stop': () => document.querySelector('.taps-live > .btn').click() })) {
      await on(); await bar.waitFor(); await fake(page, run); await bar.waitFor({ state: 'detached' }).catch(() => { throw new Error(`Still on: ${why}`); });
    }
    await on('Lyrics'); const count = (await sent(page)).length; await tap(page, page.locator('.open-row', { hasText: 'River of Mercy' })); await page.locator('.cue', { hasText: 'Chorus' }).waitFor(); assert.equal((await sent(page)).length, count, 'Opening a song sends nothing');
    await wait(550); await tap(page, page.locator('.cue', { hasText: 'Chorus' })); await until('the chorus', async () => (await sent(page)).length === count + 1); assert.deepEqual((await sent(page)).at(-1), { do: 'show', channel: 'songs', item: { kind: 'lyrics', songId: 'river', sectionId: 'part-2' } });
  },
  async 'Scripture: what is picked is what goes live, and then the next one is ready'(browser) {
    const page = await open(browser, '360x640'), send = '.live-btn.main', ready = words => until(words, async () => (await text(page, send)).includes(words)), verse = (verse, more = {}) => ({ do: 'show', channel: 'bible', item: { kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse, ...more } }), newest = async () => (await sent(page)).at(-1);
    await tap(page, button(page, 'Scripture')); await ready('John 3:17'); await tap(page, page.locator('.cue-main', { hasText: 'John 3:19' })); await ready('John 3:19');
    await fake(page, () => { window.keep(); window.fake.outcomes.push({ ok: false, why: 'late', message: '' }); }); await tap(page, send); await wait(60); assert.match(await text(page, send), /John 3:19/, 'It stays while its answer is on the way'); await fake(page, () => window.answer()); await notice(page, 'That took too long to arrive.'); assert.match(await text(page, send), /John 3:19/, 'and when it is refused');
    await tap(page, page.locator('.cue-main', { hasText: 'John 3:17' })); await ready('John 3:17');
    await wait(360); await tap(page, send); await ready('John 3:18'); assert.deepEqual(await newest(), verse(17)); assert.match(await text(page, '.card-words'), /John 3:17/);
    await wait(360); await tap(page, button(page, 'Previous, back by one')); await ready('John 3:17'); assert.deepEqual(await newest(), { do: 'step', channel: 'bible', by: -1, from: JSON.stringify(verse(17).item) });
    await page.evaluate(() => window.settled()); const more = button(page, 'One more verse'), place = await more.boundingBox(); await tap(page, more); await tap(page, more); await ready('John 3:17–19'); await page.evaluate(() => window.settled()); assert.deepEqual(await more.boundingBox(), place, 'The button stays under the finger');
    await wait(360); await tap(page, send); await ready('John 3:20'); assert.deepEqual(await newest(), verse(17, { endVerse: 19 }));
    const field = page.getByPlaceholder('Reference or words'); await field.fill('john 3:16-18'); await field.press('Enter'); await ready('John 3:16–18'); assert.deepEqual(await newest(), verse(17, { endVerse: 19 }), 'The Search key gets it ready and sends nothing');
    await field.fill('the'); await until('many verses', async () => await page.locator('.cue').count() > 190); const row = page.locator('.cue-main').nth(161), name = (await row.innerText()).split('\n')[0]; await row.scrollIntoViewIfNeeded(); await tap(page, row); await ready(name.replaceAll('\u00a0', ' '));
    await tap(page, send); await until('it', async () => { const { item } = await newest(); return `John ${item.chapter}:${item.verse}` === name.replaceAll('\u00a0', ' '); }); await until('its chapter', async () => await field.inputValue() === '');
    await field.fill('the'); await until('many verses', async () => await page.locator('.cue').count() > 190); await page.evaluate(() => { document.querySelector('.list-scroll').scrollTop = 4000; }); await field.fill('light'); await until('fewer verses', async () => await page.locator('.cue').count() < 50); assert.equal(await page.evaluate(() => document.querySelector('.list-scroll').scrollTop), 0, 'New results start at the top');
    await fake(page, () => { window.fake.trouble = 'Lumen is busy.'; }); await field.fill('lamb'); await page.getByText('Lumen is busy.').waitFor(); await fake(page, () => { window.fake.trouble = ''; }); await tap(page, button(page, 'Try again')); await until('verses', async () => await page.locator('.cue').count() > 5);
    await page.evaluate(() => window.go(['hidden', 'Scripture'])); assert.match(await text(page, '.card-words'), /Hidden from screen\nJohn 3:16\nSending shows it again/); assert.equal(await button(page, 'Previous, back by one').getAttribute('aria-disabled'), 'true');
    await tap(page, page.getByRole('button', { name: 'Show Scripture on the screen again' })); await page.getByRole('button', { name: 'Hide Scripture from the screen' }).waitFor(); assert.deepEqual(await newest(), { do: 'hide', channel: 'bible', hidden: false });
    await page.evaluate(() => window.go(['every', 'Scripture'])); await wait(550); await tap(page, page.getByRole('button', { name: 'Put Scripture on the screen' })); await until('On screen', async () => /On screen/.test(await text(page, '.card-words'))); assert.deepEqual(await newest(), { do: 'program', channel: 'bible', how: 'fade', ms: 500, saw: 'run 0' });
  },
  async 'A quick thumb sends nothing that the button didn’t say a moment ago'(browser) {
    const page = await open(browser, '390x664'), send = '.live-btn.main', ready = words => until(words, async () => (await text(page, send)).includes(words)), items = () => page.evaluate(() => window.fake.acts().map(({ item }) => item && [item.songId, item.sectionId, item.verse].filter(Boolean).join(' ')).join());
    await page.evaluate(async send => { await window.go(['every', 'Scripture']); window.fake.station.show('bible', { kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse: 17 }); await window.frames2(); document.querySelector(send).click(); await window.frames2(); }, send);
    await ready('John 3:18'); assert.equal(await items(), '', 'Someone else sent the verse that was ready here'); await wait(360); await tap(page, send); await until('the next verse', async () => await items() === '18');
    await page.evaluate(async send => {
      await window.go(['every', 'Scripture']); window.fake.calls.length = 0; window.fake.delay = 300; const field = document.querySelector('.search input'); field.value = 'john 3:16-18'; field.dispatchEvent(new Event('input', { bubbles: true })); field.form.requestSubmit();
      await window.frames2(); document.querySelector(send).click(); await window.frames2();
    }, send);
    assert.equal(await items(), '', 'What was typed is still being looked for'); await ready('John 3:16–18'); await tap(page, send); await until('it', async () => await items() === '16');
    // Put on screen, Hide and Show are in the same place, and so are Mute and Unmute.
    const flips = await page.evaluate(async () => {
      const { fake } = window, sent = [], press = async change => { change(); await window.frames2(); document.querySelector('.card-btn').click(); await window.frames2(); sent.push(fake.acts().length); }, hidden = hidden => () => fake.put('channel:bible', { ...fake.client.sections['channel:bible'], hidden });
      await window.go(['every', 'Scripture']); fake.calls.length = 0; await press(() => fake.station.program('scripture')); await press(hidden(true)); await press(hidden(false)); await press(() => fake.station.program('band'));
      await window.go(['every', 'Audio']); await press(() => fake.put('audio', { ...fake.client.sections.audio, muted: true })); return sent.join();
    });
    assert.equal(flips, '0,0,0,0,0'); await wait(360); await tap(page, '.card-btn'); await until('the sound', async () => (await sent(page)).length === 1);
    const song = async (name, trouble = '') => { await fake(page, ([name, send, trouble]) => { Object.assign(window.fake, { delay: 300, trouble }); return window.twice([...document.querySelectorAll('.open-row')].find(row => row.textContent.includes(name)), () => document.querySelector('.song-back'), document.querySelector(send)); }, [name, send, trouble]); };
    await page.evaluate(async () => { await window.go(['every', 'Lyrics']); window.fake.calls.length = 0; window.fake.station.show('songs', { kind: 'lyrics', songId: 'morning', sectionId: 'part-3' }); }); await until('the part after it', async () => await page.locator(send).getAttribute('aria-disabled') === null); await wait(360);
    await song('River of Mercy'); assert.equal(await items(), '', 'Another song is opening, and the button still named a part of this one'); await ready('Verse 1'); await tap(page, button(page, 'Previous, back by one')); await until('the part before', () => page.evaluate(() => window.fake.client.sections['channel:songs'].live.key === 'morning:part-2')); await ready('Verse 1'); await wait(360); await tap(page, send); await until('the new song', async () => /river part-1$/.test(await items()));
    await tap(page, '.song-back'); await wait(360); await song('Yɛda Wo Ase', 'Lumen is busy.'); await page.getByText('Lumen is busy.').waitFor(); await ready('Pick a part'); assert.equal(await page.locator(send).getAttribute('aria-disabled'), 'true', 'A song that didn’t open'); assert.match(await items(), /river part-1$/);
  },
  async 'The second half of a double tap reaches nothing that lay below'(browser) {
    const page = await open(browser, '390x664'), sheet = name => page.getByRole('dialog').getByRole('button', { name }), song = part => fake(page, part => window.fake.station.show('songs', { kind: 'lyrics', songId: 'morning', sectionId: part }), part);
    const taps = async (area, before) => { await page.evaluate(area => window.go(['every', area]), area); await before?.(); await page.evaluate(() => { const press = name => [...document.querySelectorAll('.remote button')].filter(element => !element.closest('[inert]')).find(element => (element.getAttribute('aria-label') ?? element.textContent).trim().startsWith(name)).click(); press('Menu'); return window.frames2().then(() => press('Tap to go live')); }); await page.locator('.taps-live').waitFor(); await wait(550); };
    /** Where the button in the card is, under the enlarged picture. */
    const under = async (steps, what = '.card-btn') => { await page.evaluate(steps => window.go(steps), steps); const at = await middle(page, page.locator(what)); await wait(550); await tap(page, page.getByRole('button', { name: 'Enlarge the picture' })); await page.getByRole('button', { name: 'Make the picture smaller' }).waitFor(); await wait(400); return at; };
    const cases = {
      'Stop, and Fade is there': async () => { await taps('Scenes', () => tap(page, page.locator('.tile', { hasText: 'Band' }))); return button(page, 'Stop'); },
      'Stop, and Send live is there': async () => { await taps('Lyrics', () => song('part-3')); return button(page, 'Stop'); },
      'Tap to go live, and a tile is there': async () => { await page.evaluate(() => window.go(['every', 'Scenes', 'Menu'])); await wait(550); return page.getByRole('switch'); },
      'Tap to go live, and a verse is there': async () => { await page.evaluate(() => window.go(['every', 'Scripture', 'Menu'])); await wait(550); return page.getByRole('switch'); },
      'a note, and Send live is there': async () => { await page.evaluate(() => window.go(['every', 'Notes', 'Walking by faith'])); await wait(550); return sheet('Harvest thanksgiving'); },
      'a translation, and Send live is there': async () => { await page.evaluate(() => window.go(['every', 'Scripture', 'John 3:19', 'Translation'])); await wait(550); return sheet('ARA'); },
      'a channel, and Send live is there': async () => { await page.evaluate(() => window.go(['two-channels', 'Scripture', 'Channel: Scripture'])); await wait(550); return sheet(/^Scripture(?!, small)/); },
      'the large picture, and Put on screen is there': () => under(['every', 'Scripture']),
      'the large picture, and Hide is there': () => under(['hidden', 'Scripture', 'Show Scripture on the screen again']),
      'the large picture, and Mute is there': () => under(['every', 'Audio']), 'the large picture, and the volume is there': () => under(['every', 'Audio'], '.fader input'),
      'Leave this remote, and Leave is there': async () => { await page.evaluate(() => window.go(['every', 'Menu'])); await wait(550); const { x, y, width, height } = await button(page, 'Leave this remote').boundingBox(); return [x + width * .8, y + height / 2]; },
      'a song while taps go live, and its words are there': async () => { await taps('Lyrics'); return page.locator('.open-row', { hasText: 'River of Mercy' }); },
      'the next chapter while taps go live, and its verses are there': async () => { await taps('Scripture'); return page.locator('.open-row', { hasText: 'Next chapter' }); },
      'OK while taps go live, and a tile is there': async () => { await taps('Scenes'); await fake(page, () => { window.fake.outcomes.push({ ok: false, why: 'unknown', message: '', later: new Promise(() => {}) }); }); await tap(page, page.locator('.tile', { hasText: 'Lyrics' })); await wait(1200); return button(page, 'OK'); },
    }, wrong = [];
    const pressed = () => page.evaluate(() => window.fake.calls.filter(({ what }) => what === 'act' || what === 'leave').map(({ what, with: [action] }) => action ?? what));
    for (const [what, prepare] of Object.entries(cases)) for (let left = 8, gap = Infinity; gap > 400; left--) {
      assert.ok(left, `${what}: this computer is too busy for a double tap`); const target = await prepare(), count = (await pressed()).length; gap = await double(page, target); const more = (await pressed()).slice(count); if (gap <= 400 && more.length) wrong.push(`${what}: ${JSON.stringify(more)}`);
    }
    assert.deepEqual(wrong, []);
    // A third tap right after them is no other: nervous fingers don't count. After a moment the same place works again.
    const place = await cases['Stop, and Fade is there']().then(stop => spot(page, stop)), before = (await sent(page)).length; for (let press = 0; press < 5; press++) { await page.touchscreen.tap(...place); await wait(60); } if (await page.evaluate(() => window.gap) < 400) assert.equal((await sent(page)).length, before); await wait(600); await page.touchscreen.tap(...place); await until('Fade', async () => (await sent(page)).length === before + 1);
    // Someone who misses a button by a little and hits it at once hits it, and so does a second finger beside the first.
    await page.evaluate(() => window.go(['every', 'Scenes', 'Scripture, scene 3'])); await wait(550); const cut = await page.locator('.scenes .live-btn').first().boundingBox(), count = (await sent(page)).length; await page.touchscreen.tap(cut.x + 30, cut.y - 5); await wait(60); await page.touchscreen.tap(cut.x + 30, cut.y + 12); await until('Cut', async () => (await sent(page)).length === count + 1);
  },
  // Seen on iOS 26: of two taps within some 15 ms the second one's click comes with the next finger, but at its own old place.
  async 'A click an iPhone kept from another tap goes to what the finger pressed'(browser) {
    const page = await open(browser, '390x664'), send = '.live-btn.main', ready = words => until(words, async () => (await text(page, send)).endsWith(words));
    /** A finger on one button, and the clicks that come with it. */
    const finger = (on, ...clicks) => page.evaluate(([on, clicks]) => {
      const find = name => name[0] === '.' ? document.querySelector(name) : [...document.querySelectorAll('.remote button')].find(element => (element.getAttribute('aria-label') ?? element.textContent).trim().startsWith(name));
      const at = element => { const { x, y, width, height } = element.getBoundingClientRect(); return { bubbles: true, cancelable: true, clientX: x + width / 2, clientY: y + height / 2 }; }, pressed = find(on);
      for (const name of ['pointerdown', 'pointerup']) pressed.dispatchEvent(new PointerEvent(name, { ...at(pressed), pointerId: 7 }));
      for (const element of clicks.map(find)) element.dispatchEvent(new MouseEvent('click', { ...at(element), detail: 1 }));
      return window.frames2();
    }, [on, clicks]);
    await page.evaluate(() => window.go(['every', 'Scripture', 'John 3:19'])); await wait(550); const count = (await sent(page)).length;
    await finger(send, 'One more verse'); await ready('John 3:20'); const acts = (await sent(page)).slice(count); assert.equal(acts.length, 1); assert.equal(acts[0].item.verse, 19); assert.ok(!acts[0].item.endVerse, 'What was on the button went live');
    await wait(550); await finger('One more verse', 'Lyrics', 'One more verse'); await ready('John 3:20–21'); await wait(100); assert.match(await text(page, send), /John 3:20–21$/, 'One finger, one click'); assert.equal(await page.locator('.range').count(), 1, 'No other page has opened');
    await wait(550); await tap(page, button(page, 'One more verse')); await ready('John 3:20–22'); assert.equal((await sent(page)).length, count + 1);
  },
  async 'Turning the phone keeps the list where it was'(browser) {
    const page = await open(browser, '390x664'), wrong = [];
    /** Which row is the first one in view, and how far below the edge it begins. */
    const first = () => page.evaluate(async () => { await window.settled(); const list = document.querySelector('.list-scroll'), edge = list.getBoundingClientRect().top, rows = [...list.querySelectorAll('li')], at = rows.findIndex(row => row.getBoundingClientRect().bottom > edge + 4); return [at, Math.round(rows[at].getBoundingClientRect().top - edge)]; });
    for (const [what, steps, scroll] of [['live', ['every', 'Scripture']], ['read', ['every', 'Scripture'], 900], ['found', ['every', 'Scripture', 'Reference or words=the'], 2500], ['song', ['every', 'Lyrics', 'Every Morning New']]]) {
      await page.setViewportSize({ width: 390, height: 664 }); await page.evaluate(steps => window.go(steps), steps); if (scroll) await page.evaluate(top => { document.querySelector('.list-scroll').scrollTop = top; }, scroll); const [row, below] = await first();
      for (const [width, height] of [[750, 340], [390, 664], [820, 1180], [390, 664]]) { await page.setViewportSize({ width, height }); await wait(120); const now = await first(); if (now[0] !== row || Math.abs(now[1] - below) > 24) wrong.push(`${what} at ${width}: row ${now}, not ${[row, below]}`); }
    }
    assert.deepEqual(wrong, []);
    // A list that is opened after the turn has places of its own: what is live is in view.
    await page.evaluate(() => window.go(['every', 'Scripture'])); await first(); await tap(page, button(page, 'Lyrics')); await page.setViewportSize({ width: 750, height: 340 }); await wait(120); await tap(page, button(page, 'Scripture')); await first();
    assert.equal(await page.evaluate(() => { const list = document.querySelector('.list-scroll').getBoundingClientRect(), live = document.querySelector('[data-live]').getBoundingClientRect(); return live.top >= list.top && live.top < list.bottom; }), true);
  },
  async 'While taps go live, a tap counts only for what was there a moment ago'(browser) {
    const page = await open(browser, '390x664'), wrong = [], start = async (...steps) => { await page.evaluate(steps => window.go([...steps, 'Menu', 'Tap to go live']), steps); await wait(1100); };
    const follows = verse => page.evaluate(async verse => { const list = document.querySelector('.list-scroll'), from = list.scrollTop; if (verse) window.fake.station.show('bible', { kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse }); for (const end = performance.now() + 3000; list.scrollTop === from; await window.frames2()) if (performance.now() > end) throw new Error('The list doesn’t follow'); }, verse);
    /** The change comes, and the finger that was on its way lands. */
    const lands = async (what, change, at) => { const count = (await sent(page)).length; await change(); await page.touchscreen.tap(...at); await wait(100); const more = (await sent(page)).slice(count); if (more.length) wrong.push(`${what}: ${JSON.stringify(more)}`); };
    await start('every', 'Scenes'); await lands('a scene was added in front', () => page.evaluate(async () => { const { scenes } = window.fake.client.sections; window.fake.put('scenes', [{ id: 'new', name: 'New', background: '#000' }, ...scenes]); await window.frames2(); }), await middle(page, page.locator('.tile').nth(2)));
    await start('every', 'Scripture', 'Reference or words=light'); await lands('other verses were found', () => page.evaluate(async () => { const rows = () => document.querySelectorAll('.cue-main').length, before = rows(), field = document.querySelector('.search input'); field.value = 'john 3:16-20'; field.dispatchEvent(new Event('input', { bubbles: true })); for (const end = performance.now() + 2000; rows() === before && performance.now() < end;) await new Promise(done => setTimeout(done, 5)); await window.frames2(); }), await middle(page, page.locator('.cue-main').nth(3)));
    await start('every', 'Scripture'); const row = await middle(page, page.locator('.cue-main').nth(17));
    await lands('the list went to what someone else sent', () => follows(33), row);
    // Someone who taps verse after verse finds them where they were.
    await start('every', 'Scripture'); const top = () => page.evaluate(() => Math.round(document.querySelector('.list-scroll').scrollTop)), place = await top(), count = (await sent(page)).length; await tap(page, page.locator('.cue-main', { hasText: 'John 3:18' })); await until('it', async () => (await sent(page)).length === count + 1); await wait(1500); assert.equal(await top(), place);
    assert.deepEqual(wrong, []);
  },
  async 'A page that opens by itself keeps its buttons back for a moment'(browser) {
    const page = await open(browser, '390x664'), send = '.live-btn.main';
    await page.evaluate(async send => { await window.go(['two-channels', 'Scripture', 'Channel: Scripture', 'Scripture, small hall']); window.fake.station.show('second', { kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse: 5 }); await new Promise(done => setTimeout(done, 700)); window.fake.put('channel:second', undefined); await new Promise(done => setTimeout(done)); document.querySelector(send).click(); await window.frames2(); }, send);
    assert.deepEqual(await sent(page), [], 'The channel was deleted, and another one has its place'); await wait(550); await tap(page, send); await until('that one', async () => (await sent(page)).length === 1); assert.deepEqual((await sent(page))[0], { do: 'show', channel: 'bible', item: { kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse: 17 } });
  },
  async 'An answer that is here before what it changed: a second press brings nothing old back'(browser) {
    const page = await open(browser, '390x664'), send = '.live-btn.main', cut = '.scenes .live-btn', early = () => fake(page, () => { window.fake.outcomes.push({ ok: true }); }), newest = async () => (await sent(page)).at(-1);
    await page.evaluate(() => window.go(['every', 'Scenes', 'Scripture, scene 3'])); await wait(550); await early(); await tap(page, cut); await until('the answer', async () => await text(page, '[role=status]') === 'Scripture is live.'); assert.equal(await buses(page), 'Scripture > Preacher', 'Program still shows the old one here, so it can’t be in Preview yet');
    await wait(550); await early(); await tap(page, cut); await until('the second one', async () => (await sent(page)).length === 2); assert.equal((await newest()).scene, 'scripture', 'Pressed again, it is the same scene'); await wait(550);
    await fake(page, () => window.fake.station.program('scripture')); await until('the change', async () => await buses(page) === 'Preacher > Scripture'); await page.locator(cut).first().evaluate(button => button.click()); await wait(60); assert.equal((await sent(page)).length, 2, 'Cut means another scene now, so it rests');
    await page.evaluate(async () => { await window.go(['every', 'Lyrics', 'Every Morning New']); window.fake.station.show('songs', { kind: 'lyrics', songId: 'morning', sectionId: 'part-1' }); }); const ready = words => until(words, async () => (await text(page, send)).includes(words)); await ready('Chorus'); await tap(page, page.locator('.cue', { hasText: 'Bridge' })); await ready('Bridge'); await wait(400);
    await early(); await tap(page, send); await until('the answer', async () => await text(page, '[role=status]') === 'Bridge is sent, but not on screen.'); await wait(60); assert.match(await text(page, send), /Bridge/, 'Not what comes after the old one'); await fake(page, () => window.fake.station.show('songs', { kind: 'lyrics', songId: 'morning', sectionId: 'part-4' })); await ready('Ending');
  },
  async 'Main audio: the last one of quick changes counts'(browser) {
    const page = await open(browser, '390x664'); await page.evaluate(() => window.go(['every', 'Audio'])); const slider = page.getByLabel('Volume'), box = await slider.boundingBox(), set = async to => { await page.mouse.move(box.x + box.width * Number(await slider.inputValue()) / 100, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width * to, box.y + box.height / 2, { steps: 4 }); await page.mouse.up(); };
    await fake(page, () => { window.fake.delay = 300; }); await set(.5); await set(.2); const wanted = Number(await slider.inputValue()); assert.ok(Math.abs(wanted - 20) < 5, `${wanted}`); await wait(900);
    assert.deepEqual((await sent(page)).map(({ volume }) => Math.round(volume * 100)).at(-1), wanted, 'What the finger left is what goes out last'); assert.equal(await slider.inputValue(), String(wanted));
    // A screen reader and a keyboard change it step by step.
    await fake(page, () => { window.fake.delay = 60; }); await slider.focus(); for (let step = 0; step < 6; step++) await page.keyboard.press('ArrowUp'); await wait(700); assert.equal(await slider.inputValue(), String(wanted + 6)); assert.equal(Math.round((await sent(page)).at(-1).volume * 100), wanted + 6);
  },
  async 'The end of a list stays where it is when what lay over it goes away'(browser) {
    const page = await open(browser, '390x664'), places = () => page.evaluate(() => [...document.querySelectorAll('.tile')].map(tile => Math.round(tile.getBoundingClientRect().top)).join());
    await page.evaluate(async () => { await window.go(['every', 'Scenes']); window.fake.hold('scenes', 'Daniel'); await new Promise(done => setTimeout(done, 300)); const list = document.querySelector('.list-scroll'); list.scrollTop = 9999; await window.frames2(); });
    const before = await places(); await fake(page, async () => { window.fake.hold('scenes', null); await new Promise(done => setTimeout(done, 300)); }); assert.equal(await page.locator('.notice').count(), 0); assert.equal(await places(), before);
    const extra = await page.evaluate(async () => { const list = document.querySelector('.list-scroll'), ends = () => list.scrollHeight - document.querySelector('.tiles').offsetTop - document.querySelector('.tiles').offsetHeight; list.scrollTop -= 200; await window.frames2(); await window.frames2(); return ends(); }); assert.ok(extra < 20, `Nothing is left over once someone scrolls: ${extra}`);
  },
  async 'A screen reader hears what changed, once, and no countdown'(browser) {
    const page = await open(browser, '390x664'), heard = () => page.evaluate(() => window.heard.splice(0));
    await page.evaluate(async () => { await window.go(['every', 'Scenes']); window.heard = []; new MutationObserver(() => { const now = document.querySelector('[role=status]').textContent; if (now) window.heard.push(now); }).observe(document.querySelector('[role=status]'), { childList: true, subtree: true, characterData: true }); });
    const after = async (what, run, words) => { await fake(page, run); await wait(80); assert.deepEqual(await heard(), words, what); };
    await after('Someone has the page that is opened', () => { window.fake.hold('lyrics', 'Daniel'); [...document.querySelectorAll('.tabs button')].find(tab => tab.textContent === 'Lyrics').click(); }, ['Daniel is on Lyrics.']);
    await after('Another one', () => window.fake.hold('lyrics', 'Grace'), ['Grace is on Lyrics.']); await after('and then nobody', () => window.fake.hold('lyrics', null), []);
    await after('The connection breaks', () => { window.fake.client.connection = 'reconnecting'; }, ['Reconnecting… Buttons work again when you’re back.']); await after('for longer', () => { window.fake.client.connection = 'lost'; }, ['Can’t reach Lumen. Trying again…']); await after('and comes back', () => { window.fake.client.connection = 'on'; }, ['Connected']);
    await after('A check says nothing', async () => { window.fake.client.connection = 'quiet'; await window.frames2(); window.fake.client.connection = 'on'; }, []);
    await after('Paused', () => window.fake.put('ready', { ok: false, reason: 'plan', message: 'The free time is used up.' }), ['The remote is paused. The free time is used up.']); await after('and on again', () => window.fake.put('ready', { ok: true }), ['Connected']);
    await after('Nothing is left', () => window.fake.areas([]), ['Nothing is shared with this phone right now. Ask the person at the computer.']); await after('and something again', () => window.fake.areas(['lyrics']), ['You can now use Lyrics.']);
    await after('Refused, and then the page knows it too', async () => { window.fake.outcomes.push({ ok: false, why: 'held', message: '', by: 'Daniel', area: 'lyrics' }); window.fake.station.show('songs', { kind: 'lyrics', songId: 'morning', sectionId: 'part-1' }); await new Promise(done => setTimeout(done, 600)); document.querySelector('.card-btn').click(); await new Promise(done => setTimeout(done, 80)); window.fake.hold('lyrics', 'Daniel'); }, ['Daniel is on Lyrics.']);
    for (const name of ['code', 'declined']) { await page.evaluate(name => window.show(name), name); await page.getByRole('button', { name: / in \d+ s$/ }).waitFor(); assert.equal(await page.evaluate(() => [...document.querySelectorAll('button')].filter(button => / in \d+ s$/.test(button.textContent.trim())).every(button => button.closest('[aria-live]').getAttribute('aria-live') === 'off')), true, `${name}: a countdown isn't read out every second`); }
  },
  async 'A finger that went down on something else presses nothing where it lifts'(browser) {
    if (browser.browserType() !== chromium) return; // Android clicks what is there when a finger lifts. Only Chrome can hold one down here.
    const page = await open(browser, '390x664'), cdp = await page.context().newCDPSession(page), wrong = [];
    const press = async (what, [x, y], change) => { const count = (await sent(page)).length; await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await change(); await wait(380); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(100); const more = (await sent(page)).slice(count); if (more.length) wrong.push(`${what}: ${JSON.stringify(more)}`); };
    await page.evaluate(() => window.go(['every', 'Scripture'])); await wait(550); await press('Put on screen has become Hide', await spot(page, '.card-btn'), () => fake(page, () => window.fake.station.program('scripture')));
    await page.evaluate(() => window.go(['every', 'Scenes', 'Menu', 'Tap to go live'])); await wait(550); await fake(page, async () => { window.fake.hold('lyrics', 'Ruth'); await window.frames2(); window.fake.hold('lyrics', 'Daniel'); }); await notice(page, 'Daniel took over Lyrics.');
    const card = await page.locator('.notice').boundingBox(); await press('a notice went away, and a tile is there', [card.x + card.width / 4, card.y + card.height / 2], () => fake(page, () => window.fake.hold('lyrics', null))); assert.equal(await page.locator('.notice').count(), 0);
    // A screen reader presses without a finger, also after one.
    await wait(550); await fake(page, () => document.querySelector('.tile:not(.live)').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))); await wait(60); if (!wrong.length) assert.equal((await sent(page)).length, 1, 'A press without a finger counts');
    assert.deepEqual(wrong, []);
  },
  async 'Put on screen while someone else has Scenes: one card says who, with a way to take over'(browser) {
    const page = await open(browser, '390x664'), put = page.getByRole('button', { name: 'Put Scripture on the screen' }), cards = async () => (await page.locator('.notice').allInnerTexts()).map(words => words.replace(/\n+/, '\n')), took = () => page.evaluate(() => window.fake.calls.filter(({ what }) => what === 'takeOver').map(call => call.with[0]));
    await page.evaluate(() => window.go(['every', 'Scripture'])); await fake(page, () => window.fake.hold('scenes', 'Daniel')); await wait(550); assert.deepEqual(await cards(), [], 'It is no news here until someone needs Scenes');
    for (const before of [[], ['Daniel took over Scenes.\nTake back']]) {
      if (before.length) { await fake(page, async () => { window.fake.hold('scenes', 'Ruth'); await window.frames2(); window.fake.hold('scenes', 'Daniel'); }); await notice(page, 'Daniel took over Scenes.'); await fake(page, () => window.fake.station.program('band')); await wait(550); }
      const count = (await sent(page)).length, taken = (await took()).length; assert.equal(await put.getAttribute('aria-disabled'), null); await tap(page, put); await notice(page, 'Daniel is on Scenes.'); assert.deepEqual(await cards(), ['Daniel is on Scenes.\nTake over'], 'One card, also when one was there already');
      await fake(page, () => window.fake.hold('scenes', 'Grace')); await notice(page, 'Grace is on Scenes.'); assert.equal((await cards()).length, 1, 'It follows whoever has it');
      await wait(650); await double(page, button(page, 'Take over')); assert.equal((await took()).length, taken + 1); assert.equal((await sent(page)).length, count + 1, 'Taking over puts nothing on screen'); assert.deepEqual(await cards(), []);
      await wait(550); await tap(page, put); await until('On screen', async () => /On screen/.test(await text(page, '.card-words'))); assert.equal((await sent(page)).length, count + 2); await fake(page, () => window.fake.station.program('band'));
    }
    await tap(page, put); await wait(100); await fake(page, () => { window.fake.station.program('band'); window.fake.hold('scenes', 'Daniel'); }); await wait(550); await tap(page, put); await notice(page, 'Daniel is on Scenes.'); await fake(page, () => window.fake.hold('scenes', null)); await until('the card to go', async () => (await cards()).length === 0);
    // Beside Scenes the page says it already, so the button is as dark as Cut and Fade.
    await page.setViewportSize({ width: 1180, height: 820 }); await page.evaluate(() => window.go(['every', 'Scripture'])); await fake(page, () => window.fake.hold('scenes', 'Daniel')); await notice(page, 'Daniel is on Scenes.'); await wait(550);
    const count = (await sent(page)).length; assert.equal(await put.getAttribute('aria-disabled'), 'true'); await tap(page, put); assert.deepEqual([(await sent(page)).length, (await cards()).length], [count, 1]);
  },
  async 'Something that was sent says Live only while people can see it'(browser) {
    const page = await open(browser, '390x664'), marks = () => page.evaluate(() => [document.querySelector('.card-words em').textContent, ...[...document.querySelectorAll('.cue em, .open-row em, .choices em')].map(mark => mark.textContent)]), coral = () => page.evaluate(() => { const { borderTopColor } = getComputedStyle(document.querySelector('.cue.live, .open-row.live')), probe = document.createElement('i'); probe.style.color = 'var(--status-live)'; document.querySelector('.remote').append(probe); const live = getComputedStyle(probe).color; probe.remove(); return borderTopColor === live; });
    const says = async (what, words, colour) => { await until(`${what}: ${words}`, async () => String(await marks()) === String(words)).catch(async error => { throw new Error(`${error.message}, but it says ${await marks()}`); }); assert.equal(await coral(), colour, what); };
    await page.evaluate(() => window.go(['every', 'Scripture'])); await says('Program shows something else', ['Not on screen', 'Sent'], false); await fake(page, () => window.fake.station.program('scripture')); await says('and now this', ['On screen', 'Live'], true);
    await fake(page, () => window.fake.put('channel:bible', { ...window.fake.client.sections['channel:bible'], hidden: true })); await says('Hidden', ['Hidden from screen', 'Sent'], false);
    await page.evaluate(async () => { await window.go(['every', 'Lyrics']); window.fake.station.show('songs', { kind: 'lyrics', songId: 'morning', sectionId: 'part-1' }); }); await says('A song', ['Not on screen', 'Sent'], false); await fake(page, () => window.fake.station.program('lyrics')); await says('A song on Program', ['On screen', 'Live'], true);
    await page.evaluate(() => window.go(['every', 'Notes', 'Walking by faith'])); assert.deepEqual(await marks(), ['Not on screen', 'Sent', 'Sent'], 'The list of notes as well');
    await wait(550); await page.evaluate(() => window.go(['every', 'Scripture'])); await wait(400); await tap(page, '.live-btn.main'); await until('what is heard', async () => await text(page, '[role=status]') === 'John 3:17 is sent, but not on screen.'); await fake(page, () => window.fake.station.program('scripture')); await wait(400); await tap(page, '.live-btn.main'); await until('and on Program', async () => await text(page, '[role=status]') === 'John 3:18 is live.');
  },
  async 'A keyboard that comes up in steps, or on a page with little height, never takes the field away'(browser) {
    for (const [width, ...heights] of [[360, 600, 500, 340, 600], [360, 560, 460, 300, 560], [240, 427, 330, 230, 427]]) {
      const page = await open(browser, `${width}x${heights[0]}`), field = page.getByPlaceholder('Reference or words'), there = () => field.evaluate(element => element === window.field && element === document.activeElement).catch(() => false);
      await tap(page, button(page, 'Scripture')); await tap(page, field); await field.fill('light'); await field.evaluate(element => { window.field = element; }); await page.locator('.cue').first().waitFor();
      for (const height of heights.slice(1)) { await page.setViewportSize({ width, height }); await wait(150); assert.equal(await there(), true, `${width}x${height}: the field is gone`); }
      // It goes away in steps too, and reports each of them. Nothing changes places until it has gone. When the page stays that low, it does.
      const low = heights.at(-2), layout = () => page.evaluate(() => document.querySelector('.desk').className); await page.setViewportSize({ width, height: low }); await page.locator('.desk.keyboard').waitFor(); const before = await layout(); await field.evaluate(element => element.blur());
      for (let step = 0; step < 4; step++) { await wait(70); await page.evaluate(() => { visualViewport.dispatchEvent(new Event('scroll')); }); assert.equal(await layout(), before, `${width}x${low}, step ${step}`); }
      await until('the small page', async () => await layout() === 'desk small'); await page.context().close();
    }
  },
  async 'A page enlarged to 150 or 200 % still has room to choose, and nothing lies over anything'(browser) {
    // Phones enlarge a page by giving it fewer pixels. These are 360 × 640 at 150 % and at 200 %, and the same with larger letters only.
    for (const [size, letters] of [['240x427', ''], ['180x320', ''], ['360x640', '32px']]) {
      const page = await open(browser, size), wrong = [], step = async (what, run) => { await run().catch(error => wrong.push(`${size}, ${what}: ${error.message.split('\n')[0]}`)); };
      await page.evaluate(async letters => { document.documentElement.style.fontSize = letters; await window.go(['every', 'Scenes?']); }, letters);
      await step('a scene', async () => { await tap(page, page.locator('.tile', { hasText: 'Welcome' })); await until('Preview', async () => (await buses(page)).startsWith('Welcome')); });
      await step('Cut', async () => { await tap(page, '.scenes .live-btn'); await until('Program', async () => (await buses(page)).endsWith('> Welcome')); });
      await step('the tab', async () => { await tap(page, button(page, 'Scripture')); await page.locator('.cue').first().waitFor(); });
      await step('room for a verse', async () => { const seen = await page.evaluate(() => { const list = document.querySelector('.list-scroll').getBoundingClientRect(); return Math.round(list.height); }); assert.ok(seen >= 130, `the list is ${seen} high`); });
      await step('Recent', async () => { await tap(page, button(page, 'Recent')); await tap(page, button(page, 'Chapter')); await page.locator('.cue').nth(2).waitFor(); });
      await step('the translation', async () => { await tap(page, '.head-row .picker'); await page.getByRole('dialog').waitFor(); await page.goBack(); await page.getByRole('dialog').waitFor({ state: 'detached' }); });
      await step('a verse', async () => { await wait(550); await tap(page, page.locator('.cue-main').nth(3)); await page.locator('.cue.picked').waitFor(); });
      await step('Send live', async () => { const count = (await sent(page)).length; await tap(page, '.sends .main'); await until('it', async () => (await sent(page)).length > count); });
      await step('Put on screen', async () => { const count = (await sent(page)).length; await tap(page, '.card-btn'); await until('it', async () => (await sent(page)).length > count); });
      await step('Main audio', async () => { await tap(page, button(page, 'Audio')); await tap(page, '.fader input'); await tap(page, '.card-btn'); await until('Mute', async () => (await sent(page)).at(-1).muted === true); });
      // The longest notice there is, over the shortest list.
      await step('a long notice', async () => { await page.evaluate(() => window.go(['nearby', 'Scenes?'])); await wait(650); for (const target of [button(page, 'Scripture'), '.scenes .live-btn.main', button(page, 'Menu'), page.locator('.notice button')]) await spot(page, target); });
      await page.context().close(); assert.deepEqual(wrong, []);
    }
  },
  async 'With the keyboard up, one tap is enough for what was found and for the buttons beside it'(browser) {
    const page = await open(browser, '390x664'), up = () => page.locator('.desk.keyboard').waitFor(), down = () => page.locator('.desk.keyboard').waitFor({ state: 'detached' }), wrong = [];
    /** Someone types, and the keyboard covers the lower part. The first tap has to do. */
    const first = async (what, area, label, words, target, done) => {
      await page.setViewportSize({ width: 390, height: 664 }); await page.evaluate(area => window.go(['every', area]), area); const field = page.getByPlaceholder(label); await tap(page, field); await field.fill(words);
      await page.setViewportSize({ width: 390, height: 360 }); await up(); await page.locator('.cue-main, .open-row').first().waitFor(); await wait(550); await page.touchscreen.tap(...await middle(page, page.locator(target).first())); await until(what, done, 1500).catch(() => wrong.push(what)); return field;
    };
    const send = words => async () => (await text(page, '.live-btn.main').catch(() => '')).includes(words);
    await first('a verse', 'Scripture', 'Reference or words', 'john 3:16-18', '.cue-main', send('John 3:16–18')); await page.setViewportSize({ width: 390, height: 664 }); await down();
    await first('a song', 'Lyrics', 'Find a song', 'town', '.open-row', () => page.locator('.song-back').isVisible());
    await first('the translations', 'Scripture', 'Reference or words', 'light', '.head-row .picker', () => page.getByRole('dialog').isVisible()); await page.evaluate(() => document.querySelector('.sheet .icon-btn')?.click());
    await first('the cross in the field', 'Scripture', 'Reference or words', 'light', '.search button', async () => await page.getByPlaceholder('Reference or words').inputValue() === ''); assert.deepEqual(wrong, []);
    // What a keyboard leaves of a tablet is as low as a phone on its side. Its two panes stay while the keyboard goes away.
    await page.setViewportSize({ width: 1180, height: 820 }); await page.evaluate(() => window.go(['every', 'Scripture'])); const field = page.getByPlaceholder('Reference or words'), panes = () => page.locator('.pane').count(); assert.equal(await panes(), 2); await tap(page, field); await field.fill('john 3:16-18');
    await page.setViewportSize({ width: 1180, height: 420 }); await up(); await wait(550); await page.evaluate(() => { window.least = 2; new MutationObserver(() => { window.least = Math.min(window.least, document.querySelectorAll('.pane').length); }).observe(document.querySelector('.remote'), { childList: true, subtree: true }); });
    await page.touchscreen.tap(...await middle(page, page.locator('.cue-main').first())); await wait(300); await page.setViewportSize({ width: 1180, height: 820 }); await down(); await until('it', async () => (await text(page, '.content .live-btn.main')).includes('John 3:16–18')); assert.equal(await page.evaluate(() => window.least), 2, 'One of the two panes went away');
  },
  async 'What became of a tap is said, also after one that never went out, and never to someone who isn’t in'(browser) {
    const page = await open(browser, '390x664', 'scenes'), cut = '.scenes .live-btn', unknown = () => fake(page, () => { window.fake.outcomes.push({ ok: false, why: 'unknown', message: '', later: new Promise(done => { window.settle = done; }) }); });
    await tap(page, page.locator('.tile', { hasText: 'Scripture' })); await unknown(); await tap(page, cut); await notice(page, 'We don’t know if that went live.'); await wait(550);
    await fake(page, () => { window.fake.outcomes.push({ ok: false, why: 'offline', message: '' }); }); await tap(page, cut); await notice(page, 'Not sent.'); assert.equal((await sent(page)).length, 2);
    await fake(page, () => { window.fake.station.program('scripture'); window.settle({ ok: true }); }); await notice(page, 'It went live.');
    // Someone is removed while a tap is on its way, and let in again: no word of what was, on neither page.
    await wait(550); await tap(page, page.locator('.tile', { hasText: 'Lyrics' })); await unknown(); await fake(page, () => window.keep()); await tap(page, cut);
    await fake(page, () => { window.fake.client.stage = { at: 'refused', reason: 'removed', againAt: null }; }); await page.locator('.desk').waitFor({ state: 'detached' }); await fake(page, () => window.answer()); await wait(100); const heard = await text(page, '[role=status]');
    await fake(page, () => window.fake.enter()); await page.locator('.tile').first().waitFor(); await wait(100); assert.deepEqual(await page.locator('.notice').allInnerTexts(), []); assert.ok(!heard.includes('know if that'), heard);
  },
  async 'The header says whose station this is, and what is wrong with the connection instead while something is'(browser) {
    const page = await open(browser, '390x664'), mark = page.locator('.top .church-mark img'), says = async () => (await page.locator('.top-main').innerText()).split('\n').at(-1), link = change => fake(page, change => { window.fake.put('link', { ...window.fake.client.sections.link, ...change }); }, change);
    assert.ok(await mark.evaluate(image => image.decode().then(() => image.naturalWidth > 0))); assert.equal(await says(), 'Grace Chapel'); assert.equal(await page.locator('.top .lumen-mark').count(), 0);
    await fake(page, () => { window.fake.client.connection = 'reconnecting'; }); assert.equal(await says(), 'Buttons work again when you’re back.'); await fake(page, () => { window.fake.client.connection = 'on'; }); assert.equal(await says(), 'Grace Chapel');
    // Settings changed at the computer meanwhile.
    await link({ station: 'Hope Chapel' }); assert.equal(await says(), 'Hope Chapel'); await page.evaluate(() => window.go(['no-logo'])); assert.equal(await mark.count(), 0); await page.locator('.top .lumen-mark').waitFor(); assert.equal(await says(), 'Grace Chapel');
    await link({ name: 'Grace Chapel' }); assert.equal(await page.locator('.top-station').count(), 0, 'The same name twice says nothing');
  },
  async 'The menu says why taps can’t go live, and offers it only where they can'(browser) {
    const page = await open(browser, '390x664'), about = async steps => { await page.evaluate(steps => window.go([...steps, 'Menu']), steps); const all = page.getByRole('switch'); return await all.count() ? [await all.isDisabled(), await all.locator('small').innerText()] : null; }, usual = 'One tap puts it on screen at once. Turns off when you leave this tab.';
    assert.deepEqual(await about(['every', 'Scenes']), [false, usual]); assert.deepEqual(await about(['held', 'Scenes']), [true, 'Daniel is on Scenes.']); assert.deepEqual(await about(['reconnecting', 'Scripture']), [true, 'Buttons work again when you’re back.']);
    assert.equal(await about(['every', 'Audio']), null); assert.equal(await about(['paused']), null, 'It would end in the same moment');
  },
  async 'A list stays where someone reads, whatever goes live meanwhile'(browser) {
    const page = await open(browser, '390x664'), field = page.getByPlaceholder('Reference or words'), top = () => page.evaluate(() => Math.round(document.querySelector('.list-scroll').scrollTop)), read = () => page.evaluate(() => { document.querySelector('.list-scroll').scrollTop = 700; });
    const someone = verse => fake(page, verse => window.fake.station.show('bible', { kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse }), verse), live = verse => until('it', async () => (await text(page, '.card-words')).includes(`John 3:${verse}`));
    await page.evaluate(() => window.go(['every', 'Scripture', 'Reference or words=light'])); await read(); await someone(20); await live(20); await wait(500); assert.equal(await top(), 700, 'Search results stay');
    await tap(page, button(page, 'Notes')); await page.locator('.picker', { hasText: 'Walking by faith' }).waitFor(); await someone(22); await tap(page, button(page, 'Scripture')); await page.locator('.cue').first().waitFor(); await wait(60); assert.equal(await top(), 700, 'also while another page is open');
    await field.fill(''); await page.locator('.cue.live').waitFor(); await field.fill('lamb'); await page.locator('.cue').first().waitFor(); await wait(320); assert.equal(await top(), 0, 'Another search starts at its top');
    await field.fill(''); await tap(page, page.locator('.open-row', { hasText: 'Next chapter' })); await page.locator('.cue', { hasText: 'John 4:1' }).first().waitFor(); await read(); await someone(21); await live(21); await wait(500); assert.equal(await top(), 700, 'Another chapter stays');
    await page.evaluate(() => window.go(['every', 'Scripture', 'Menu', 'Tap to go live', 'Reference or words=light'])); await read(); await wait(400); await tap(page, page.locator('.cue-main').nth(9)); await until('the tap', async () => (await sent(page)).length === 1); const place = await top(); await wait(1500); assert.equal(await top(), place, 'Results stay while taps go live');
    await page.setViewportSize({ width: 360, height: 480 }); await page.evaluate(() => window.go(['every', 'Slides', 'Before the service', 'News'])); const room = await page.locator('.list-scroll').evaluate(list => list.scrollHeight - list.clientHeight);
    assert.ok(room > 60, 'This list scrolls'); assert.equal(await top(), 0, 'The first slide opens with its heading above it');
  },
  async 'Lyrics, Notes, Slides and two channels: each opens, sends and comes back'(browser) {
    const page = await open(browser, '393x659'), send = '.live-btn.main', newest = async () => (await sent(page)).at(-1), ready = words => until(words, async () => (await text(page, send)).includes(words)), tab = name => tap(page, button(page, name));
    const back = page.getByRole('button', { name: 'Previous, back by one' }), first = async () => await back.getAttribute('aria-disabled') === 'true';
    await tab('Lyrics'); await tap(page, page.locator('.open-row', { hasText: 'Every Morning New' })); await ready('Verse 1'); await tap(page, send); await ready('Chorus'); assert.equal(await first(), true, 'Nothing comes before the first part'); assert.deepEqual(await newest(), { do: 'show', channel: 'songs', item: { kind: 'lyrics', songId: 'morning', sectionId: 'part-1' } });
    await tap(page, page.locator('.cue', { hasText: 'Ending' })); await wait(360); await tap(page, send); await until('the end', async () => /End of song\nEnding/.test(await text(page, send))); assert.equal(await page.locator(send).getAttribute('aria-disabled'), 'true', 'Nothing comes after the last part'); assert.equal(await first(), false);
    const parts = await page.locator('.cue').count(); await fake(page, () => { window.fake.delay = 250; window.fake.put('channel:songs', { ...window.fake.client.sections['channel:songs'], list: 'list 2' }); }); await wait(80); assert.equal(await page.locator('.cue').count(), parts, 'A song stays open while someone edits it on the computer'); await fake(page, () => { window.fake.delay = 40; });
    await tab('Scenes'); await page.reload(); await tab('Lyrics'); await page.getByRole('button', { name: 'Back. Every Morning New' }).waitFor(); assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('lumen-remote')).tab), 'lyrics', 'A reload returns to the same place');
    await tap(page, page.getByRole('button', { name: 'Back. Every Morning New' })); await page.getByPlaceholder('Find a song').fill('town'); await until('one song', async () => await page.locator('.open-row').count() === 1); assert.match(await text(page, '.open-row'), /River of Mercy/);
    await tab('Notes'); await ready('Keep your eyes ahead'); await tap(page, page.locator('.picker', { hasText: 'Walking by faith' })); await tap(page, page.getByRole('dialog').getByRole('button', { name: 'Harvest thanksgiving' })); await ready('Bring something you grew.'); assert.equal((await newest())?.do, undefined, 'Choosing a note sends nothing');
    await tap(page, send); await ready('Who we give thanks for'); assert.deepEqual(await newest(), { do: 'show', channel: 'sermon', item: { kind: 'slide', id: 'harvest-1' } }); assert.equal(await first(), true, 'One note at a time');
    await tab('Lyrics'); await tab('Notes'); await fake(page, () => window.fake.station.show('sermon', { kind: 'slide', id: 'faith-3' })); await ready('Three questions'); assert.equal(await first(), false); await tap(page, page.locator('.cue', { hasText: 'Whoever goes first' })); await ready('Whoever goes first');
    await tab('Scenes'); await fake(page, () => window.fake.station.show('sermon', { kind: 'slide', id: 'faith-5' })); await tab('Notes'); await until('the last slide', async () => /Last slide\nWhoever/.test(await text(page, send))); await fake(page, () => window.fake.station.show('sermon', { kind: 'slide', id: 'faith-1' })); await ready('Nobody sees the whole road');
    await tab('Slides'); await tap(page, page.locator('.picker', { hasText: 'Before the service' })); await tap(page, page.getByRole('dialog').getByRole('button', { name: 'News' })); await page.locator('.row-words.heading', { hasText: 'Later' }).waitFor(); assert.deepEqual(await page.locator('.cue-head small').allInnerTexts(), ['1', '2', '3', '4'], 'Headings have no number');
    await page.evaluate(() => window.go(['two-channels', 'Scripture', 'Channel: Scripture', 'Scripture, small hall'])); await page.getByRole('button', { name: 'Channel: Scripture, small hall' }).waitFor(); await page.getByText('Verses that were sent appear here.').or(page.locator('.cue')).first().waitFor();
    await tap(page, page.locator('.cue').first()); await tap(page, send); await until('the small hall', async () => (await newest())?.channel === 'second');
  },
  async 'Main audio: one tap to mute, and the slider speaks when the finger lifts'(browser) {
    const page = await open(browser, '390x664'); await tap(page, button(page, 'Audio')); await tap(page, page.getByRole('button', { name: 'Mute main audio' })); await page.getByRole('button', { name: 'Unmute main audio' }).waitFor(); assert.deepEqual(await sent(page), [{ do: 'audio', source: 'desk', muted: true }]);
    const slider = page.getByLabel('Volume'), box = await slider.boundingBox(), drag = async to => page.mouse.move(box.x + box.width * to, box.y + box.height / 2, { steps: 4 });
    await drag(.8); await page.mouse.down(); await drag(.5); await fake(page, () => window.fake.put('audio', { ...window.fake.client.sections.audio, volume: .1 })); await wait(80);
    const held = Number(await slider.inputValue()); assert.ok(Math.abs(held - 50) < 4, `The slider stays under the finger, at ${held}`); assert.equal((await sent(page)).length, 1, 'Nothing is sent while it moves');
    await page.mouse.up(); await until('one tap', async () => (await sent(page)).length === 2); assert.deepEqual((await sent(page))[1], { do: 'audio', source: 'desk', volume: held / 100 }); await wait(120); assert.equal(await slider.inputValue(), String(held));
    await fake(page, () => window.fake.hold('audio', 'Daniel')); await wait(60); assert.equal(await slider.isDisabled(), true);
  },
  async 'Back closes one thing after the other, and asks before it leaves'(browser) {
    const page = await open(browser, '390x664'), back = () => page.evaluate(() => history.back()), dialog = page.getByRole('dialog');
    await tap(page, button(page, 'Lyrics')); await tap(page, page.locator('.open-row').first()); await page.locator('.song-back').waitFor(); await tap(page, button(page, 'Menu')); await dialog.waitFor();
    assert.equal(await page.evaluate(() => document.querySelector('.sheet').contains(document.activeElement) && document.querySelector('.desk').inert), true, 'The sheet has the focus and the page below has none');
    await back(); await dialog.waitFor({ state: 'detached' }); await page.locator('.song-back').waitFor(); await back(); await page.locator('.song-back').waitFor({ state: 'detached' }); await tap(page, page.getByRole('button', { name: 'Enlarge the picture' })); await page.getByRole('button', { name: 'Make the picture smaller' }).waitFor(); await back(); await page.getByRole('button', { name: 'Enlarge the picture' }).waitFor();
    await back(); await notice(page, 'Press Back again to leave.'); const depth = await page.evaluate(() => history.state?.lumen ?? 0); assert.equal(depth, 0, 'One more Back leaves'); await tap(page, button(page, 'Notes')); assert.equal(await page.evaluate(() => history.state.lumen), 1, 'unless someone goes on working');
    await tap(page, button(page, 'Menu')); await dialog.waitFor(); await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' }); await until('its history to go', () => page.evaluate(() => history.state.lumen === 1)); await until('the focus to come back', () => page.evaluate(() => document.activeElement.getAttribute('aria-label') === 'Menu'));
    await tap(page, button(page, 'Menu')); await tap(page, button(page, 'Close')); await dialog.waitFor({ state: 'detached' }); await until('the focus again', () => page.evaluate(() => document.activeElement.getAttribute('aria-label') === 'Menu')); assert.equal(await page.evaluate(() => document.activeElement.matches(':focus-visible')), false, 'A finger sees no ring');
  },
  async 'Someone else: taken, taken back, areas that come and go'(browser) {
    const page = await open(browser, '390x664'), calls = what => page.evaluate(what => window.fake.calls.filter(call => call.what === what).map(call => call.with[0]), what), noticed = () => page.locator('.notice').allInnerTexts();
    await page.evaluate(() => window.go(['every', 'Scenes', 'Scripture, scene 3'])); await fake(page, () => { window.fake.hold('scenes', 'Ruth'); window.fake.hold('lyrics', 'Ruth'); }); await wait(60); assert.deepEqual(await noticed(), [], 'What this phone has itself is no news');
    await fake(page, async () => { window.fake.hold('scenes', 'Grace'); window.fake.hold('lyrics', 'Daniel'); await window.frames2(); for (const button of document.querySelectorAll('.notice button')) button.click(); }); await notice(page, 'Grace took over Scenes.'); await notice(page, 'Daniel took over Lyrics.');
    await tap(page, '.scenes .live-btn'); assert.deepEqual([await calls('takeOver'), await sent(page)], [[], []], 'Cut is off, and a button that came up under the finger just now does nothing');
    await wait(650); await page.locator('.notice', { hasText: 'Scenes' }).getByRole('button', { name: 'Take back' }).evaluate(back => window.twice(back, () => !back.isConnected, document.querySelector('.scenes .live-btn'))); assert.deepEqual([await calls('takeOver'), await sent(page)], [['scenes'], []], 'A second tap doesn’t reach Cut'); await wait(520); await tap(page, '.scenes .live-btn'); await until('Cut', async () => (await sent(page)).length === 1);
    await tap(page, button(page, 'Notes')); await fake(page, () => window.fake.hold('notes', 'Daniel')); await notice(page, 'Daniel is on Notes.'); assert.equal(await page.locator('.live-btn.main').getAttribute('aria-disabled'), 'true');
    await fake(page, () => window.fake.areas(['scenes', 'scripture'])); await notice(page, 'Lyrics, Notes, Slides and Main audio were turned off for you.'); await page.locator('.scenes').waitFor(); await fake(page, () => window.fake.areas(['scenes', 'scripture', 'lyrics'])); await notice(page, 'You can now use Lyrics.'); await fake(page, () => window.fake.put('channel:songs', undefined)); await notice(page, 'Lyrics was deleted on the computer.');
    await fake(page, () => window.fake.areas([])); await page.getByRole('heading', { name: 'Nothing is shared with this phone right now.' }).waitFor(); await fake(page, () => window.fake.areas(['notes'])); await page.locator('.content').waitFor(); assert.equal(await page.locator('.tabs').count(), 0, 'One area needs no tabs'); assert.deepEqual((await calls('look')).at(-1), { areas: ['notes'], scenes: false });
    await fake(page, () => window.fake.put('ready', { ok: false, reason: 'plan' })); await page.getByRole('heading', { name: 'The remote is paused.' }).waitFor(); assert.deepEqual((await calls('look')).at(-1), { areas: [], scenes: false });
  },
  async 'What can’t work is off and says why, and everything else goes on'(browser) {
    const page = await open(browser, '390x664');
    for (const [name, area, works, why] of [
      ['engine-off', 'Scenes', false, 'Live pictures are off. Choose Start engine on the computer.'], ['engine-off', 'Scripture', true, 'Pictures are off. You can still send.'], ['no-pictures', 'Scenes', true, 'No live picture on this phone. Buttons still work.'], ['pictures-full', 'Scenes', true, 'Other phones have the live pictures. Buttons still work.'],
      ['rest', 'Scenes', true, 'The computer is busy. Pictures come back by themselves.'], ['outage', 'Notes', true, 'The internet is down. Keep this page open.'], ['reconnecting', 'Scripture', false, 'Buttons work again when you’re back.'], ['lost', 'Scenes', false, 'Can’t reach Lumen. Trying again…'], ['held', 'Notes', false, 'Daniel is on Notes.'], ['held', 'Audio', false, 'Daniel is on Main audio.'],
    ]) {
      const taps = await page.evaluate(async steps => { await window.go(steps); const before = window.fake.acts().length; for (const button of document.querySelectorAll('.live-btn')) button.click(); await window.frames2(); return window.fake.acts().length - before; }, [name, area, ...area === 'Scenes' ? ['Scripture, scene 3'] : []]);
      assert.equal(taps > 0, works, `${name}, ${area}: ${taps} went out`); await page.getByText(why).first().waitFor();
    }
    // A button goes dark in the moment it is off, and not for the blink in which a song opens.
    const looks = await page.evaluate(async () => {
      const { fake } = window, look = () => getComputedStyle(document.querySelector('.live-btn.main')).backgroundColor, seen = [], see = async () => { await window.frames2(); seen.push(look()); };
      await window.go(['every', 'Scenes', 'Scripture, scene 3']); await see(); fake.put('engine', { ...fake.client.sections.engine, state: 'off' }); await see();
      await window.go(['every', 'Lyrics']); fake.station.show('songs', { kind: 'lyrics', songId: 'morning', sectionId: 'part-3' }); await new Promise(done => setTimeout(done, 60)); await see(); fake.delay = 60; [...document.querySelectorAll('.open-row')].find(row => row.textContent.includes('River of Mercy')).click(); await see(); await new Promise(done => setTimeout(done, 80)); await see(); return seen.map(colour => colour === seen[0]);
    });
    assert.deepEqual(looks, [true, false, true, true, true]);
  },
  async 'Asleep: the tap that wakes it reaches nothing below'(browser) {
    const page = await open(browser, '390x664'), place = await page.locator('.tile').nth(2).boundingBox(), [x, y] = [place.x + 50, place.y + 40];
    await fake(page, () => { window.fake.client.asleep = true; }); await page.getByText('Paused to save power.').waitFor(); await page.evaluate(async ([x, y]) => { for (let press = 0; press < 2; press++) { document.elementFromPoint(x, y).click(); await window.frames2(); } }, [x, y]); assert.equal(await page.evaluate(() => window.fake.client.asleep), false); assert.equal(await buses(page), ' > Preacher');
    await wait(450); await page.touchscreen.tap(x, y); await until('Preview', async () => await buses(page) === 'Scripture > Preacher');
  },
  async 'Pictures: the two videos stay the same ones, and only tiles in view are drawn'(browser) {
    const page = await open(browser, '390x664'), where = () => page.evaluate(() => { const { program, tiles } = window.fake.client.pictures; return [program.closest('.bus.program .picture') ? 'large' : program.closest('.thumb .picture') ? 'small' : 'nowhere', !!tiles.closest('.park'), program.paused, tiles.paused, document.querySelectorAll('video').length].join(' '); }), time = () => page.evaluate(() => window.fake.client.pictures.program.currentTime);
    await page.evaluate(() => { const { program, tiles } = window.fake.client.pictures; window.gone = 0; new MutationObserver(() => { if (!program.isConnected || !tiles.isConnected) window.gone++; }).observe(document, { childList: true, subtree: true }); });
    const start = await time(); for (const [name, place] of [['Scripture', 'small'], ['Audio', 'small'], ['Scenes', 'large'], ['Lyrics', 'small'], ['Scenes', 'large']]) { await tap(page, button(page, name)); await wait(60); assert.equal(await where(), `${place} true false false 2`); }
    // A page without a place for it: Program waits where nobody sees it, and goes on.
    await fake(page, () => window.fake.put('ready', { ok: false, reason: 'plan' })); await page.getByRole('heading', { name: 'The remote is paused.' }).waitFor(); assert.equal(await where(), 'nowhere true false false 2'); await fake(page, () => window.fake.put('ready', { ok: true })); await page.locator('.scenes').waitFor(); assert.equal(await where(), 'large true false false 2');
    assert.equal(await page.evaluate(() => window.gone), 0); await until('a later frame', async () => await time() > start + .2);
    const drawn = () => page.evaluate(async () => {
      const seen = new Set(), draw = CanvasRenderingContext2D.prototype.drawImage, { tiles } = window.fake.client.pictures; CanvasRenderingContext2D.prototype.drawImage = function (...args) { if (args[0] === tiles) seen.add(this.canvas); return draw.apply(this, args); };
      await new Promise(done => setTimeout(done, 800)); CanvasRenderingContext2D.prototype.drawImage = draw; const list = document.querySelector('.list-scroll').getBoundingClientRect();
      return { drawn: seen.size, missing: [...document.querySelectorAll('.tile')].filter(tile => { const box = tile.getBoundingClientRect(); return box.bottom > list.top && box.top < list.bottom && !seen.has(tile.querySelector('canvas')); }).map(tile => tile.textContent) };
    });
    await page.evaluate(() => window.go(['sixty', 'Scenes', 'Scripture, scene 3']));
    for (const top of [0, 2600]) { await page.evaluate(async top => { document.querySelector('.list-scroll').scrollTop = top; await window.frames2(); }, top); const { drawn: count, missing } = await drawn(); assert.deepEqual(missing, []); assert.ok(count >= 5 && count <= 17, `${count} of 60 tiles are drawn`); }
    // The picture still has the old order for a moment. No tile may show another scene under its name.
    const wrong = await page.evaluate(async () => {
      await window.go(['every', 'Scenes']); await new Promise(done => setTimeout(done, 500)); const { fake } = window, now = fake.drawn.order, old = now(), wrong = new Set();
      const look = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), green = canvas => { look.drawImage(canvas, 0, 0); return look.getImageData(4, 4, 1, 1).data[1]; };
      fake.drawn.order = () => old; setTimeout(() => { fake.drawn.order = now; }, 350); fake.put('scenes', fake.client.sections.scenes.toReversed());
      for (const end = performance.now() + 1300; performance.now() < end; await window.frames2()) { const white = [...document.querySelectorAll('.tile')].filter(tile => green(tile.querySelector('canvas')) > 200).map(tile => tile.querySelector('.tile-name b').textContent).join(); if (white !== 'Welcome') wrong.add(white); }
      return [...wrong];
    });
    assert.deepEqual(wrong, []);
  },
  async 'The keyboard leaves room for the field and what is found'(browser) {
    const page = await open(browser, '375x629'), field = page.getByPlaceholder('Reference or words'); await tap(page, button(page, 'Scripture')); await tap(page, field); await field.fill('light'); await page.locator('.cue').first().waitFor();
    for (const [height, top] of [[330, 0], [330, 118], [230, 40], [629, 0]]) {
      const seen = await page.evaluate(async ([height, top]) => {
        for (const [name, value] of Object.entries({ height, offsetTop: top })) Object.defineProperty(visualViewport, name, { get: () => value, configurable: true });
        visualViewport.dispatchEvent(new Event('resize')); await window.frames2(); const inside = element => { const box = element.getBoundingClientRect(); return box.top >= top && box.bottom <= top + height; };
        return { field: inside(document.querySelector('.search')), rows: [...document.querySelectorAll('.cue')].filter(inside).length, bars: [...document.querySelectorAll('.top, .tabs, .actions')].filter(element => element.offsetHeight).length };
      }, [height, top]);
      assert.ok(seen.field && seen.rows, JSON.stringify([height, top, seen])); assert.equal(seen.bars, height === 629 ? 3 : 0);
    }
    await tap(page, '.cue-main'); assert.equal(await page.evaluate(() => document.activeElement === document.body), true, 'Picking a verse closes the keyboard');
  },
  async 'Joining: a name, an address and a code, also inside another app'(browser) {
    const page = await open(browser, '360x640', 'name'), calls = () => page.evaluate(() => window.fake.calls.splice(0).map(({ what, with: given }) => [what, ...given].join(' '))), show = name => page.evaluate(name => window.show(name), name), name = page.getByLabel('Your name'), code = page.getByLabel('6-digit code');
    assert.equal(await button(page, 'Join').isDisabled(), true); await name.fill('  Ruth '); await name.press('Enter'); await page.getByText('Ask the person at the computer to allow Ruth.').waitFor(); assert.equal(await text(page, '.number b'), '42'); assert.deepEqual(await calls(), ['join Ruth']);
    await show('email'); await name.fill('Ruth'); await page.getByLabel('Email').fill('ruth'); await tap(page, button(page, 'Send code')); await page.getByText('That isn’t an email address. Check it.').waitFor(); assert.equal(await page.getByLabel('Email').getAttribute('aria-invalid'), 'true');
    await page.getByLabel('Email').fill('ruth@example.com'); await page.getByLabel('Email').press('Enter'); await code.waitFor(); assert.match(await text(page, 'form .btn:nth-of-type(2)'), /Send a new code in \d\d s/); await code.pressSequentially('000000'); await page.getByText('That code didn’t work.').waitFor(); assert.equal(await code.inputValue(), '', 'A wrong code is typed again from the start');
    await code.fill('123 456'); await page.locator('.scenes').waitFor(); assert.deepEqual((await calls()).filter(call => !call.startsWith('look')), ['email Ruth ruth', 'email Ruth ruth@example.com', 'code 000000', 'code 123456']);
    await show('code-wrong'); await tap(page, button(page, 'Send a new code')); await tap(page, button(page, 'Use another address')); assert.equal(await page.getByLabel('Email').inputValue(), 'ruth@example.com'); await tap(page, button(page, 'Back')); await tap(page, button(page, 'No code? Ask the person at the computer')); await tap(page, button(page, 'Cancel'));
    await show('removed'); await tap(page, button(page, 'Ask to join')); await show('offline'); await tap(page, button(page, 'Try again')); await show('declined'); assert.equal(await page.getByRole('button', { name: /Ask again in \d+ s/ }).isDisabled(), true); assert.deepEqual(await calls(), ['resend', 'askComputer', 'leave', 'again', 'retry']);
    const app = await open(browser, '360x640', 'name', { userAgent: 'Mozilla/5.0 (Linux; Android 15; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36 Instagram 350.0 Android' });
    await app.evaluate(() => { location.hash = 'the-link'; navigator.clipboard.writeText = async copied => { window.copied = copied; }; }); await app.getByText('For the best result, open this in Chrome').waitFor(); await tap(app, button(app, 'Copy link')); await app.getByText('Copied').waitFor(); assert.match(await app.evaluate(() => window.copied), /#the-link$/);
  },
};

const define = Object.fromEntries(['OPTIONS_API__', 'PROD_DEVTOOLS__', 'PROD_HYDRATION_MISMATCH_DETAILS__'].map(name => [`__VUE_${name}`, 'false']));
await build({ configFile: false, root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/src/remote/dev'), base: './', publicDir: false, cacheDir: path.join(temp, 'cache'), logLevel: 'error', plugins: [vue()], define, build: { outDir: site, target: ['safari15.4', 'chrome93'], reportCompressedSize: false } });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }, server = http.createServer(async (request, response) => {
  const { pathname } = new URL(request.url, base), file = path.join(site, pathname === '/' ? 'index.html' : pathname), body = await fs.readFile(file).catch(() => null);
  // What browsers may do with the real page, they may do with this one. For a picture Playwright puts a stylesheet of its own into the page, which the policy would refuse.
  response.writeHead(body ? 200 : 204, { 'content-type': TYPES[path.extname(file)] ?? 'text/plain', ...!shots && { 'content-security-policy': /Content-Security-Policy: (.+)/.exec(headersFor(base))[1] } }).end(body);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`, browsers = [], jobs = [], ENGINES = ['chrome', 'safari'], chosen = all => { const some = all.filter(one => only.includes(one)); return some.length ? some : all; }, parts = only.filter(one => ![...ENGINES, ...SIZES].includes(one)), sizes = only.some(one => SIZES.includes(one));
try {
  for (const engine of chosen(ENGINES)) {
    const browser = await (engine === 'chrome' ? chromium.launch({ executablePath: chrome, headless: true }) : webkit.launch({ executablePath: safari })); browsers.push(browser);
    for (const [name, run] of Object.entries(CHECKS)) if (parts.length ? parts.some(part => name.includes(part)) : !sizes) jobs.push([`${engine}: ${name}`, () => run(browser)]);
    if (sizes || !parts.length) for (const size of chosen(SIZES)) jobs.push([`${engine}: ${Object.keys(STATES).length} states at ${size}`, () => layout(browser, engine, size)]);
  }
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job; (job = jobs.shift());) { const [name, run] = job, from = performance.now(); try { await run(); console.log(`ok    ${name} (${((performance.now() - from) / 1000).toFixed(1)} s)`); } catch (error) { failed.push(name); console.error(`FAIL  ${name}\n${error.stack}`); } }
  }));
} finally { for (const browser of browsers) await browser.close(); server.close(); }
assert.deepEqual(errors, [], 'No page had an error'); assert.deepEqual(failed, []); console.log(`All right after ${((performance.now() - started) / 1000).toFixed(0)} s`);
