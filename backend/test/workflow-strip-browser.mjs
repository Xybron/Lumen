// Run after npm run build. A running workflow in the windows of the operator: its tab on the dock, the strip with Next, Pause
// and Stop on the page of the workflows, the countdown that starts it, and what people see when something comes in between.
import assert from 'node:assert/strict';
import { sleep, until, workflowStation } from './workflow-station.mjs';

/** What changes the screens with one click. Nothing may lie over any of it, or move it. */
const LIVE = '.transition-button, .multiview-transition, .w-take, .w-cue-group-live, .send-program-split';
await workflowStation('strip', async station => {
  const { base, signIn, call, change, take, program, news, make, open, test } = station;
  const begin = id => call('POST', `/api/workflows/${id}/start`, {}), run = async () => (await news()).run, press = (page, name) => page.strip.getByRole('button', { name, exact: true }).click();
  const channel = (page, name) => page.locator('.channel-nav button', { hasText: name }).first().click(), box = item => item.evaluate(item => { const { left, top, right, bottom } = item.getBoundingClientRect(); return { left, top, right, bottom }; });
  const read = async item => (await item.innerText()).replace(/\s+/g, ' ').trim(), says = (page, words) => until(async () => words.test(await read(page.strip)), `the strip says ${words}`);
  /** What the tab on the dock says. Without a running workflow it is only an icon. */
  const shows = (page, words) => until(async () => words.test(await read(page.tab.locator('.dock-run'))), `the tab says ${words}`), plain = page => until(async () => !await page.locator('.dock-run').count(), 'only a tab again');
  const manage = async page => { await page.tab.click(); await page.strip.waitFor(); await sleep(700); };
  /** The countdown runs a workflow after this many seconds. */
  async function count(workflow, seconds) {
    await call('POST', '/api/timers/clock/command', { type: 'reset' }).catch(() => {});
    await change('/api/content', content => { const { timer } = content.channels.find(channel => channel.id === 'clock'); Object.assign(timer, { durationMs: seconds * 1000, actions: [], after: { enabled: true, when: 'always', outputs: {}, workflow } }); });
    await call('POST', '/api/timers/clock/command', { type: 'start' });
  }

  await test('a countdown starts it: the card says so beforehand, then its tab does, and the buttons are one click away', async () => {
    const id = await make('Opening', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'), page = await open('/studio'); await count(id, 3);
    const card = page.locator('.timer-warning'); await until(async () => /Opening starts\s+When Service countdown ends/.test(await card.innerText()), 'the card with its name'); await plain(page); assert.equal(await program(), 'empty');
    await shows(page, /^Your turn$/); assert.equal(await program(), 'welcome'); await card.waitFor({ state: 'detached' }); assert.equal(await page.strip.count(), 0, 'no buttons in Studio'); assert.match(await page.tab.getAttribute('title'), /^Opening: Welcome\. Next: Worship, when you press Next/);
    await manage(page); await says(page, /^Welcome Next: Worship, when you press Next/); await press(page, 'Next'); await until(async () => await program() === 'worship', 'the next card');
    await says(page, /Worship stays Done\. The screens are yours\./); await plain(page); await press(page, 'Close'); await page.strip.waitFor({ state: 'detached' }); assert.equal(await program(), 'worship'); await take('empty');
  });

  await test('Cancel in the card starts nothing', async () => {
    const id = await make('Called off', { a: 'welcome' }, 'start a now'), page = await open('/studio'); await count(id, 3); const cancel = page.locator('.timer-warning button.settled'); await cancel.click();
    await page.getByText(/Called off won’t start/).waitFor(); await sleep(3200); assert.equal(await program(), 'empty'); assert.equal(await run(), null); await plain(page);
  });

  await test('the tab is level with that of a timer, counts down, and never changes its width', async () => {
    const page = await open('/studio'), widths = new Set(), wide = async () => { await sleep(350); widths.add(Math.round(await page.tab.evaluate(tab => tab.getBoundingClientRect().width))); }; await page.tab.waitFor(); await page.mouse.move(300, 300);
    const idle = await page.tab.evaluate(tab => tab.getBoundingClientRect().width), timed = await make('Timed', { a: 'welcome', b: 'worship' }, 'start a now', 'a b 75000'), asked = await make('Asked for', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next');
    await begin(timed); await shows(page, /^1:1[345]$/); await wide(); const first = await read(page.tab.locator('.dock-run')); await until(async () => await read(page.tab.locator('.dock-run')) < first, 'it counts down');
    const rows = await page.evaluate(() => ['.is-running .dock-tool-label', '[data-channel-group="timer"] .channel-group-text'].map(text => { const label = document.querySelector(text), small = label.querySelector('small'), icon = label.parentElement.querySelector('svg'); return [label, small, icon].flatMap(item => { const { top, bottom } = item.getBoundingClientRect(); return [top, bottom].map(Math.round); }); }));
    assert.deepEqual(rows[0], rows[1], 'in line with the timer'); await call('POST', '/api/workflows/run', { type: 'pause', run: (await run()).id }); await shows(page, /^Paused$/); await wide(); await begin(asked); await shows(page, /^Your turn$/); await wide();
    assert.equal(widths.size, 1, `${[...widths]}`); assert.ok([...widths][0] < 112 && idle < 40, `${idle} → ${[...widths]}`); await call('POST', '/api/workflows/run', { type: 'stop', run: (await run()).id }); await plain(page); await until(async () => await page.tab.evaluate(tab => tab.getBoundingClientRect().width) === idle, 'only the icon');
  });

  await test('it is seen on every page with the dock, in every window, and only the page of the workflows has the buttons', async () => {
    const id = await make('Everywhere', { a: 'welcome', b: 'worship' }, 'start a now', 'a b 600000'), wrong = []; await begin(id);
    const places = [['/', 'Scripture'], ['/', 'Presentation'], ['/', 'Timers'], ['/studio'], ['/media'], ['/workflows'], ['/studio/multiview'], ['/recordings'], ['/settings']];
    const look = async ([where, tool]) => {
      const page = await open(where), docked = !['/studio/multiview', '/recordings', '/settings'].includes(where); if (docked) await page.tab.waitFor(); else await page.locator('main, header').first().waitFor(); if (tool) await channel(page, tool);
      for (const [width, height] of [[1440, 900], [1180, 760], [1000, 700], [768, 1024]]) {
        await page.setViewportSize({ width, height }); await sleep(600);
        const found = await page.evaluate(([live, docked, buttons]) => { const strip = document.querySelector('.workflow-strip')?.getBoundingClientRect(), tab = document.querySelector('.dock-utility.is-running')?.getBoundingClientRect(), row = document.querySelector('.dock-items')?.getBoundingClientRect(), found = [];
          if (docked !== !!tab) found.push(docked ? 'no tab' : 'a tab'); else if (tab && (tab.left < row.left - 1 || tab.right > row.right + 1 || row.left < 0 || row.right > innerWidth)) found.push(`the tab at ${tab.left} is out of view`);
          if (tab && !document.elementFromPoint(tab.left + tab.width / 2, tab.top + tab.height - 9)?.closest('.is-running')) found.push('something lies over the tab');
          if (buttons !== !!strip) found.push(buttons ? 'no strip' : 'a strip'); if (!strip) return found; const hit = box => box.width && box.left < strip.right - 1 && strip.left < box.right - 1 && box.top < strip.bottom - 1 && strip.top < box.bottom - 1;
          if (strip.left < 0 || strip.right > innerWidth || strip.top < 0 || strip.bottom > innerHeight) found.push('the strip leaves the window'); return [...found, ...[...document.querySelectorAll(`${live}, .floating-dock, .workflow-rail`)].filter(item => hit(item.getBoundingClientRect())).map(item => `the strip is over ${item.className}`)]; }, [LIVE, docked, where === '/workflows']);
        for (const what of found) wrong.push(`${tool ?? where} ${width}: ${what}`);
      }
      await page.close();
    };
    for (let next = 0; next < places.length; next += 3) await Promise.all(places.slice(next, next + 3).map(look));
    assert.deepEqual(wrong, []);
  });

  await test('where the dock scrolls, the tab stays at its end, and never over the tab of the open page', async () => {
    const id = await make('Narrow', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'), page = await open('/studio'); await page.setViewportSize({ width: 700, height: 900 }); await page.tab.waitFor(); await begin(id); await shows(page, /^Your turn$/); await sleep(400);
    const free = name => page.evaluate(name => { const item = [...document.querySelectorAll('.dock-items button, .dock-items a')].find(item => item.getAttribute('aria-label') === name), { left, top, width, height } = item.getBoundingClientRect(); return [.1, .5, .9].every(part => item.contains(document.elementFromPoint(left + width * part, top + height / 2))); }, name);
    assert.ok(await free('Open Production Studio'), 'Studio is the open page'); for (const to of [0, 9999]) { await page.locator('.dock-items').evaluate((items, to) => { items.scrollLeft = to; }, to); await sleep(80); assert.ok(await free('Open Workflows'), `scrolled to ${to}`); }
    for (const [name, label] of [['Presentation', 'Open Presentations'], ['Timers', 'Open Timers'], ['Scripture', 'Open Scripture']]) { await page.locator('.dock-items').evaluate(items => { items.scrollLeft = 0; }); await page.locator('.dock-items button', { hasText: name }).first().evaluate(item => item.click()); await sleep(500); const open = await page.locator('.channel-group-main[aria-pressed="true"]').getAttribute('aria-label'); assert.ok(open.includes(name), `${label}: ${open}`); assert.ok(await free(open), `${open} is in view`); }
  });

  await test('the collapsed dock says it too, and leads there', async () => {
    const id = await make('Small dock', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'), page = await open('/studio'); await page.tab.waitFor(); await page.getByRole('button', { name: 'Collapse toolbar' }).click(); assert.equal(await page.locator('.dock-run').count(), 0); await begin(id);
    const sign = page.getByRole('button', { name: 'Open the running workflow' }); await sign.waitFor(); assert.equal(await read(sign), 'Your turn'); await sign.click(); await page.waitForURL('**/workflows*'); await page.locator('.workflow-card.is-live[data-card="a"]').waitFor(); await page.getByRole('button', { name: 'Expand toolbar' }).click(); await shows(page, /^Your turn$/);
  });

  await test('on its page an open window makes room for the strip, and moves only once; elsewhere no window moves', async () => {
    const id = await make('Windows', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next');
    for (const where of ['/workflows', '/studio']) {
      const page = await open(where), panel = page.getByTestId('keyboard-shortcuts'); await page.setViewportSize({ width: 1440, height: 640 }); await page.tab.waitFor(); await sleep(600);
      const show = async () => { await page.keyboard.press('?'); await panel.waitFor(); await sleep(400); return box(panel); }, before = await show(); await begin(id); await shows(page, /^Your turn$/); await sleep(900); const made = await box(panel);
      if (where === '/studio') assert.deepEqual(made, before); else { const strip = await box(page.strip); assert.ok(made.bottom <= strip.top, `the window ends at ${made.bottom}, the strip begins at ${strip.top}`); }
      await call('POST', '/api/workflows/run', { type: 'stop', run: (await run()).id }); await plain(page); await sleep(500); assert.deepEqual(await box(panel), made, `${where}: it stays where it is`);
      await page.keyboard.press('Escape'); await panel.waitFor({ state: 'detached' }); assert.deepEqual(await show(), before, `${where}: the next one has all the room again`); await page.close();
    }
  });

  await test('nothing that is live moves when it comes or goes', async () => {
    const id = await make('Quietly', { a: 'welcome@stage', b: 'worship@stage' }, 'start a now', 'a b next');
    for (const [width, height] of [[1440, 900], [1000, 700]]) {
      const pages = await Promise.all([['/studio'], ['/studio/multiview'], ['/', 'Scripture'], ['/', 'Presentation'], ['/', 'Timers']].map(async ([where, tool]) => { const page = await open(where); await page.setViewportSize({ width, height }); if (tool) await channel(page, tool); await page.locator(LIVE).first().waitFor(); return page; })); await sleep(900);
      const places = () => Promise.all(pages.map(page => page.locator(LIVE).evaluateAll(items => items.map(item => { const { x, y, width, height } = item.getBoundingClientRect(); return [x, y, width, height].map(Math.round).join(' '); }))));
      const before = await places(); await begin(id); await shows(pages[0], /^Your turn$/); await sleep(900); assert.deepEqual(await places(), before, `it comes, at ${width}`);
      await call('POST', '/api/workflows/run', { type: 'stop', run: (await run()).id }); await plain(pages[0]); await sleep(500); assert.deepEqual(await places(), before, `it goes, at ${width}`); for (const page of pages) await page.close();
    }
  });

  await test('a floating Multiview over the canvas keeps its live buttons free, and fills the screen without the strip', async () => {
    const id = await make('Control room', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'), page = await open('/workflows'), view = page.getByTestId('floating-multiview'), full = () => page.evaluate(() => !!document.fullscreenElement); await page.tab.waitFor(); await begin(id); await page.strip.waitFor();
    await page.locator('[data-multiview-trigger]').first().click(); await view.locator('.multiview-transition').first().waitFor(); await sleep(1000);
    const over = () => page.evaluate(() => { const strip = document.querySelector('.workflow-strip').getBoundingClientRect(); return [...document.querySelectorAll('.multiview-transition')].map(item => item.getBoundingClientRect()).filter(box => box.width && box.left < strip.right && box.right > strip.left && box.top < strip.bottom && box.bottom > strip.top).length; });
    assert.equal(await over(), 0); await view.getByRole('button', { name: /fullscreen/i }).click(); await until(full, 'it fills the screen'); await sleep(600); assert.equal(await page.evaluate(() => document.fullscreenElement.querySelectorAll('.workflow-strip, .dock-run').length), 0);
    await page.keyboard.press('f'); await until(async () => !await full(), 'the page is back'); await sleep(700); assert.equal(await over(), 0); const strip = await box(page.strip), dock = await box(page.locator('.floating-dock')); assert.ok(strip.bottom <= dock.top || strip.top >= dock.bottom); await view.getByRole('button', { name: 'Collapse Multiview' }).click(); await view.waitFor({ state: 'detached' });
  });

  await test('whichever workflow is open, the tab, its key and the words of the strip lead to the one that runs', async () => {
    const other = await make('Another', { a: 'empty' }, 'start a now'), id = await make('The one', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'), page = await open(`/workflows?open=${other}`), opened = async name => { await page.locator('.workflow-rail [aria-current="true"]', { hasText: name }).waitFor(); };
    const back = async () => { await page.locator('.workflow-rail').getByText('Another', { exact: true }).click(); await opened('Another'); }; await opened('Another'); await begin(id); await page.strip.waitFor(); await opened('Another');
    await page.locator('.workflow-strip-words').click(); await opened('The one'); await back(); await page.tab.click(); await opened('The one'); await back(); await page.keyboard.press(`Alt+${(await page.tab.getAttribute('aria-keyshortcuts')).slice(-1)}`); await opened('The one');
    // From another page as well, and a click in the strip leaves the keyboard where it was.
    const studio = await open('/studio'); await studio.tab.click(); await studio.locator('.workflow-card.is-live[data-card="a"]').waitFor(); const row = studio.locator('.workflow-rail [aria-current="true"]'); await row.focus(); await sleep(700); await press(studio, 'Next'); await until(async () => await program() === 'worship', 'Next'); assert.ok(await row.evaluate(row => row === document.activeElement));
  });

  await test('whoever cuts in Studio has the word: it waits, and Continue brings its own picture back', async () => {
    const id = await make('By hand', { a: 'welcome', b: 'worship' }, 'start a now', 'a b 2000'), page = await open('/studio'); await page.tab.waitFor(); await begin(id); await shows(page, /^0:0\d$/); await page.getByRole('button', { name: /^Cut/ }).first().click(); await shows(page, /^Paused$/); assert.match(await page.tab.getAttribute('title'), /^Program was changed\. By hand waits for you\./);
    const mine = await program(); assert.notEqual(mine, 'welcome'); await sleep(2300); assert.equal(await program(), mine, 'nothing switches meanwhile'); await manage(page); await says(page, /Program was changed By hand waits for you\./); await press(page, 'Continue'); await until(async () => await program() === 'welcome', 'its picture'); await until(async () => await program() === 'worship', 'and it goes on');
  });

  await test('Lumen restarts in the middle: every page says that it waits, and nothing switches until someone continues', async () => {
    const id = await make('Restart', { a: 'welcome', b: 'worship' }, 'start a now', 'a b 1500'), page = await open('/studio'); await page.tab.waitFor(); await begin(id); await shows(page, /^0:0\d$/); await station.stop('SIGKILL'); await sleep(300); await station.start();
    await until(async () => await read(page.tab.locator('.dock-run')) === 'Paused', 'the tab says so', 9000); await sleep(1800); assert.equal(await program(), 'welcome'); await manage(page); await says(page, /Lumen was restarted Restart waits at Welcome\./); await press(page, 'Continue'); await until(async () => await program() === 'worship', 'it goes on', 9000); await says(page, /Worship stays/);
  });

  await test('a scene that someone deletes meanwhile is skipped, and the strip says so', async () => {
    const extra = () => change('/api/studio', state => { state.scenes.push({ id: 'extra', name: 'Extra', background: '#111111', layers: [] }); }), gone = () => change('/api/studio', state => { state.scenes = state.scenes.filter(scene => scene.id !== 'extra'); });
    await extra(); const timed = await make('Gone', { a: 'welcome', b: 'extra', c: 'worship', d: 'empty' }, 'start a now', 'a b next', 'b c 60000', 'c d next'), page = await open('/workflows'); await begin(timed); await page.strip.waitFor(); await gone(); await sleep(700);
    await press(page, 'Next'); await until(async () => await program() === 'worship', 'the card after it comes at once'); await says(page, /Extra was skipped\. Its scene was deleted\./);
    // Where someone decides when to go on, that stays so.
    await extra(); const asked = await make('Asked', { a: 'welcome', b: 'extra', c: 'worship' }, 'start a now', 'a b next', 'b c next'); await begin(asked); await says(page, /Welcome/); await gone(); await sleep(700);
    await press(page, 'Next'); await says(page, /Extra was skipped/); await sleep(600); assert.equal(await program(), 'welcome'); await press(page, 'Next'); await until(async () => await program() === 'worship', 'Next once more');
  });

  await test('the last one that starts takes over, in one strip', async () => {
    const first = await make('First', { a: 'welcome', b: 'empty' }, 'start a now', 'a b 1500'), second = await make('Second', { a: 'worship', b: 'empty' }, 'start a now', 'a b next'), page = await open('/workflows'); await begin(first); await says(page, /Welcome/); await begin(second);
    await says(page, /Worship Next: Empty/); await shows(page, /^Your turn$/); await sleep(1800); assert.equal(await page.strip.count(), 1); assert.equal(await program(), 'worship', 'the first one does nothing any more');
  });

  await test('a screen reader hears what is on, once, on every page', async () => {
    const id = await make('Read out', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'), pages = [await open('/studio'), await open('/workflows'), await open('/settings')], heard = page => page.locator('[aria-live="polite"]').allInnerTexts().then(all => all.filter(text => /Next: Worship/.test(text))); await sleep(700); await begin(id);
    for (const page of pages) { await until(async () => (await heard(page)).length, 'it is read out'); await sleep(200); assert.deepEqual(await heard(page), ['Welcome. Next: Worship, when you press Next'], page.url()); }
  });

  await test('music fades out in the window that plays it, once', async () => {
    const id = await make('Quiet', { a: 'music', b: 'welcome' }, 'start a now', 'start b now'), page = await open('/studio'), other = await open('/studio'), playing = page => page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('music').playing);
    // The engine would have to run for the music to be heard. This is about the player only.
    await page.context().route('**/api/studio/engine/start', async route => route.fulfill({ json: await call('GET', '/api/studio/status') })); await page.evaluate(() => { const studio = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('studio'); studio.publishPresentationMusic = async () => {}; });
    await page.locator('.music-mini-player:visible').getByRole('button', { name: 'Play music', exact: true }).click(); await until(() => playing(page), 'the music plays'); assert.equal(await playing(other), false);
    await begin(id); await until(async () => !await playing(page), 'it fades'); assert.equal(await program(), 'welcome');
    // Whoever wants it back presses Play, and a page that opens now doesn't stop it again.
    await page.locator('.music-mini-player:visible').getByRole('button', { name: 'Play music', exact: true }).click(); await until(() => playing(page), 'it plays again'); await sleep(900); assert.equal(await playing(page), true);
  });

  await test('people without Studio access see neither the tab nor the strip nor the canvas', async () => {
    const id = await make('Private', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'); await begin(id);
    const { user } = await call('POST', '/api/users', { username: 'reader', displayName: 'Reader', password: 'fixture-reader-password' }); await call('POST', `/api/users/${user.id}/grants`, { channelId: 'news', role: 'author' });
    const context = await signIn({}, 'reader', 'fixture-reader-password'), page = await open('/', context); await page.locator('.channel-nav').waitFor(); await sleep(900); assert.equal(await page.strip.count(), 0); assert.equal(await page.locator('.dock-run').count(), 0); assert.equal(await page.getByRole('link', { name: /Workflows/ }).count(), 0);
    // Nor when it starts while their page is open, also with a collapsed dock.
    await page.getByRole('button', { name: 'Collapse toolbar' }).click(); await begin(id); await sleep(900); assert.equal(await page.locator('.dock-run').count(), 0, 'the collapsed dock');
    for (const [method, url] of [['get', '/api/workflows'], ['post', `/api/workflows/${id}/start`]]) assert.equal((await context.request[method](base + url)).status(), 403, url);
    await page.goto(`${base}/workflows`); await sleep(700); assert.equal(await page.locator('.workflow-canvas').count(), 0); assert.equal(await page.strip.count(), 0);
  });
});
