// Run after npm run build. A running workflow on every page: the countdown that starts it, the strip with Next, Pause and Stop,
// and what people see when something comes in between.
import assert from 'node:assert/strict';
import { sleep, until, workflowStation } from './workflow-station.mjs';

/** What changes the screens with one click. The strip must not lie over any of it. */
const LIVE = '.transition-button, .multiview-transition, .w-take, .w-cue-group-live, .send-program-split';
await workflowStation('strip', async station => {
  const { base, signIn, call, change, take, program, news, make, open, test } = station;
  const begin = id => call('POST', `/api/workflows/${id}/start`, {}), run = async () => (await news()).run, press = (page, name) => page.strip.getByRole('button', { name, exact: true }).click();
  const channel = (page, name) => page.locator('.channel-nav button', { hasText: name }).first().click(), box = item => item.evaluate(item => { const { left, top, right, bottom } = item.getBoundingClientRect(); return { left, top, right, bottom }; });
  const says = (page, words) => until(async () => words.test((await page.strip.innerText()).replace(/\s+/g, ' ')), `the strip says ${words}`);
  /** The countdown runs a workflow after this many seconds. */
  async function count(workflow, seconds) {
    await call('POST', '/api/timers/clock/command', { type: 'reset' }).catch(() => {});
    await change('/api/content', content => { const { timer } = content.channels.find(channel => channel.id === 'clock'); Object.assign(timer, { durationMs: seconds * 1000, actions: [], after: { enabled: true, when: 'always', outputs: {}, workflow } }); });
    await call('POST', '/api/timers/clock/command', { type: 'start' });
  }

  await test('a countdown starts it: the card says so beforehand, and then the strip is there', async () => {
    const id = await make('Opening', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'), page = await open('/studio'); await count(id, 3);
    const card = page.locator('.timer-warning'); await card.waitFor(); assert.match(await card.innerText(), /Opening starts\s+When Service countdown ends/); assert.equal(await page.strip.count(), 0); assert.equal(await program(), 'empty');
    await page.strip.waitFor(); assert.equal(await program(), 'welcome'); await says(page, /Welcome Next: Worship, when you press Next/); await card.waitFor({ state: 'detached' });
    await sleep(700); await press(page, 'Next'); await until(async () => await program() === 'worship', 'the next card'); await says(page, /Worship stays Done\. The screens are yours\./); await press(page, 'Close'); await page.strip.waitFor({ state: 'detached' });
    assert.equal(await program(), 'worship'); await take('empty');
  });

  await test('Cancel in the card starts nothing', async () => {
    const id = await make('Called off', { a: 'welcome' }, 'start a now'), page = await open('/studio'); await count(id, 3); const cancel = page.locator('.timer-warning button.settled'); await cancel.click();
    await page.getByText(/Called off won’t start/).waitFor(); await sleep(3200); assert.equal(await program(), 'empty'); assert.equal(await run(), null); assert.equal(await page.strip.count(), 0);
  });

  await test('on every page, in large and small windows, over nothing that changes a screen', async () => {
    const id = await make('Everywhere', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'), over = []; await begin(id);
    const places = [['/', 'Scripture'], ['/', 'Presentation'], ['/', 'Timers'], ['/studio'], ['/studio/multiview'], ['/workflows'], ['/media'], ['/recordings'], ['/settings']];
    const look = async ([where, tool]) => {
      const page = await open(where); if (tool) await channel(page, tool);
      for (const [width, height] of [[1440, 900], [1180, 760], [1000, 700], [768, 1024]]) {
        await page.setViewportSize({ width, height }); await page.strip.waitFor(); await sleep(500);
        const found = await page.evaluate(live => { const strip = document.querySelector('.workflow-strip').getBoundingClientRect(), hit = box => box.width && box.left < strip.right - 1 && strip.left < box.right - 1 && box.top < strip.bottom - 1 && strip.top < box.bottom - 1;
          return [...strip.left < 0 || strip.right > innerWidth || strip.top < 0 || strip.bottom > innerHeight ? ['the edge of the window'] : [], ...[...document.querySelectorAll(`${live}, .floating-dock, .workflow-rail`)].filter(item => hit(item.getBoundingClientRect())).map(item => item.className)]; }, LIVE);
        for (const what of found) over.push(`${tool ?? where} ${width}: ${what}`);
      }
      await page.close();
    };
    for (let next = 0; next < places.length; next += 3) await Promise.all(places.slice(next, next + 3).map(look));
    assert.deepEqual(over, []);
  });

  await test('the last line of a long list ends above it, also when the arrow keys go there', async () => {
    const id = await make('Long lists', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'), parts = Array.from({ length: 14 }, (_, i) => ({ id: `part_${i}`, label: `Part ${i + 1}`, text: 'First line\nSecond line' })); await begin(id);
    await call('POST', '/api/worship/songs', { id: 'long', title: 'Long song', sections: parts });
    await change('/api/content', content => { content.channels.push({ id: 'songs', name: 'Songs', kind: 'lyrics', playlistId: 'songs', defaultMode: 'manual' }); content.playlists.push({ id: 'songs', name: 'Songs', items: [] }); content.playlists.find(list => list.id === 'news').items.push(...parts.map(({ id, label }) => ({ id, type: 'text', title: label }))); });
    for (const [width, height] of [[1440, 900], [1180, 760]]) {
      const page = await open('/'); await page.setViewportSize({ width, height }); await page.strip.waitFor();
      const last = async (list, row) => { const strip = await box(page.strip); assert.ok(strip.top > height / 2, 'it is above the dock'); await until(async () => { await page.locator(list).evaluate(list => { list.scrollTop = list.scrollHeight; }); return (await box(page.locator(`${list} ${row}`).last())).bottom <= strip.top; }, `the end of ${list} above the strip, at ${width}`, 3000); };
      await channel(page, 'Presentation'); await last('.presentation-slide-list', '.slide-outline-row');
      await channel(page, 'Lyrics'); await page.getByText('Long song').first().click(); await last('.w-song-cues', '.w-section-cue');
      await channel(page, 'Scripture'); const search = page.getByLabel('Search scripture', { exact: true }); await search.fill('ps 119'); await page.getByText('Psalms 119:176').waitFor({ state: 'attached' }); await last('.w-results', '.w-scripture-result-row'); await page.locator('.w-results').evaluate(list => { list.scrollTop = 0; });
      for (let i = 0; i < 12; i++) { await search.press('ArrowDown'); await sleep(40); const { bottom } = await box(page.locator('[data-search-active="true"]')), strip = await box(page.strip); assert.ok(bottom <= strip.top, `verse ${i + 1} at ${width} ends at ${bottom}, the strip begins at ${strip.top}`); }
      await page.close();
    }
  });

  await test('an open window makes room for it, and moves only once', async () => {
    const id = await make('Windows', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next');
    for (const where of ['/studio', '/studio/multiview']) {
      const page = await open(where), panel = page.getByTestId('keyboard-shortcuts'); await page.setViewportSize({ width: 1440, height: 640 }); await page.locator('.application-workspace header').first().waitFor(); await sleep(600);
      const show = async () => { await page.keyboard.press('?'); await panel.waitFor(); await sleep(400); return box(panel); }, before = await show(); await begin(id); await page.strip.waitFor(); await sleep(900);
      const made = await box(panel), strip = await box(page.strip); assert.ok(made.bottom <= strip.top || made.top >= strip.bottom, `${where}: the window is at ${made.top}–${made.bottom}, the strip at ${strip.top}–${strip.bottom}`);
      await press(page, 'Stop'); await page.strip.waitFor({ state: 'detached' }); await sleep(500); assert.deepEqual(await box(panel), made, `${where}: it stays where it is`);
      await page.keyboard.press('Escape'); await panel.waitFor({ state: 'detached' }); assert.deepEqual(await show(), before, `${where}: the next one has all the room again`); await page.close();
    }
  });

  await test('nothing that is live moves when it comes or goes', async () => {
    const id = await make('Quietly', { a: 'welcome@stage', b: 'worship@stage' }, 'start a now', 'a b next');
    for (const [width, height] of [[1440, 900], [1000, 700]]) {
      const pages = await Promise.all([['/studio'], ['/studio/multiview'], ['/', 'Scripture'], ['/', 'Presentation'], ['/', 'Timers']].map(async ([where, tool]) => { const page = await open(where); await page.setViewportSize({ width, height }); if (tool) await channel(page, tool); await page.locator(LIVE).first().waitFor(); return page; })); await sleep(900);
      const places = () => Promise.all(pages.map(page => page.locator(LIVE).evaluateAll(items => items.map(item => { const { x, y, width, height } = item.getBoundingClientRect(); return [x, y, width, height].map(Math.round).join(' '); }))));
      const before = await places(); await begin(id); for (const page of pages) await page.strip.waitFor(); await sleep(900); assert.deepEqual(await places(), before, `it comes, at ${width}`);
      await press(pages[0], 'Stop'); for (const page of pages) await page.strip.waitFor({ state: 'detached' }); await sleep(500); assert.deepEqual(await places(), before, `it goes, at ${width}`); for (const page of pages) await page.close();
    }
  });

  await test('Multiview that fills the screen has it in its top bar, and none of its own buttons move', async () => {
    const id = await make('Control room', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next');
    for (const [width, height] of [[1440, 900], [1000, 700]]) {
      const page = await open('/'), view = page.getByTestId('floating-multiview'), full = () => page.evaluate(() => !!document.fullscreenElement); await page.setViewportSize({ width, height }); await channel(page, 'Timers'); await page.locator('.send-program-split').first().waitFor();
      await page.locator('[data-multiview-trigger]').first().click(); await view.getByRole('button', { name: /fullscreen/i }).click(); await until(full, 'it fills the screen'); await view.locator('.multiview-transition').first().waitFor(); await sleep(700);
      const places = () => view.locator('button, a').evaluateAll(items => items.filter(item => !item.closest('.workflow-strip')).map(item => { const { x, y, width, height } = item.getBoundingClientRect(); return [x, y, width, height].map(Math.round).join(' '); }));
      const before = await places(); await begin(id); await page.strip.waitFor(); await sleep(700); assert.deepEqual(await places(), before, `it comes, at ${width}`);
      const strip = await box(page.strip), bar = await box(view.locator('header')), covered = await view.locator('header > *').evaluateAll((items, strip) => items.filter(item => { const { left, right, width } = item.getBoundingClientRect(); return width && left < strip.right && right > strip.left; }).map(item => item.className), strip);
      assert.ok(strip.top >= bar.top && strip.bottom <= bar.bottom, `the strip is at ${strip.top}–${strip.bottom}, the bar at ${bar.top}–${bar.bottom}`); assert.deepEqual(covered, []);
      await press(page, 'Next'); await until(async () => await program() === 'worship', 'the next card'); await says(page, /Worship stays/);
      await page.keyboard.press('f'); await until(async () => !await full(), 'the page is back'); await until(async () => (await box(page.strip)).bottom <= (await box(page.locator('.floating-dock'))).top, 'it is above the dock again');
      await press(page, 'Close'); await page.strip.waitFor({ state: 'detached' }); await view.getByRole('button', { name: 'Collapse Multiview' }).click(); await view.waitFor({ state: 'detached' }); await page.close(); await take('empty');
    }
  });

  await test('a click in the strip leaves the keyboard where it was, and a click on its words opens the canvas', async () => {
    const id = await make('Keyboard', { a: 'welcome', b: 'worship', c: 'empty' }, 'start a now', 'a b next', 'b c next'), page = await open('/'); await begin(id); await page.strip.waitFor(); await page.locator('.channel-nav button', { hasText: 'Scripture' }).first().click();
    const search = page.locator('.w-search input, input[type=search], input[placeholder*="jn3"]').first(); await search.click(); await sleep(700); await press(page, 'Next'); await until(async () => await program() === 'worship', 'Next');
    assert.ok(await search.evaluate(input => input === document.activeElement), 'typing goes on'); await page.locator('.workflow-strip-words').click(); await page.waitForURL('**/workflows*'); await page.locator('.workflow-card.is-live[data-card="b"]').waitFor();
  });

  await test('whoever cuts in Studio has the word: it waits, and Continue brings its own picture back', async () => {
    const id = await make('By hand', { a: 'welcome', b: 'worship' }, 'start a now', 'a b 2000'), page = await open('/studio'); await begin(id); await page.strip.waitFor(); await page.getByRole('button', { name: /^Cut/ }).first().click(); await says(page, /Program was changed By hand waits for you\./);
    const mine = await program(); assert.notEqual(mine, 'welcome'); await sleep(2300); assert.equal(await program(), mine, 'nothing switches meanwhile'); await press(page, 'Continue'); await until(async () => await program() === 'welcome', 'its picture'); await until(async () => await program() === 'worship', 'and it goes on');
  });

  await test('Lumen restarts in the middle: every page says where it stopped, and nothing switches until someone continues', async () => {
    const id = await make('Restart', { a: 'welcome', b: 'worship' }, 'start a now', 'a b 1500'), page = await open('/studio'); await begin(id); await page.strip.waitFor(); await station.stop('SIGKILL'); await sleep(300); await station.start();
    await says(page, /Lumen was restarted Restart waits at Welcome\./); await sleep(1800); assert.equal(await program(), 'welcome'); await press(page, 'Continue'); await until(async () => await program() === 'worship', 'it goes on', 9000); await says(page, /Worship stays/);
  });

  await test('a scene that someone deletes meanwhile is skipped, and the strip says so', async () => {
    const extra = () => change('/api/studio', state => { state.scenes.push({ id: 'extra', name: 'Extra', background: '#111111', layers: [] }); }), gone = () => change('/api/studio', state => { state.scenes = state.scenes.filter(scene => scene.id !== 'extra'); });
    await extra(); const timed = await make('Gone', { a: 'welcome', b: 'extra', c: 'worship', d: 'empty' }, 'start a now', 'a b next', 'b c 60000', 'c d next'), page = await open('/studio'); await begin(timed); await page.strip.waitFor(); await gone(); await sleep(700);
    await press(page, 'Next'); await until(async () => await program() === 'worship', 'the card after it comes at once'); await says(page, /Extra was skipped\. Its scene was deleted\./);
    // Where someone decides when to go on, that stays so.
    await extra(); const asked = await make('Asked', { a: 'welcome', b: 'extra', c: 'worship' }, 'start a now', 'a b next', 'b c next'); await begin(asked); await says(page, /Welcome/); await gone(); await sleep(700);
    await press(page, 'Next'); await says(page, /Extra was skipped/); await sleep(600); assert.equal(await program(), 'welcome'); await press(page, 'Next'); await until(async () => await program() === 'worship', 'Next once more');
  });

  await test('the last one that starts takes over, in one strip', async () => {
    const first = await make('First', { a: 'welcome', b: 'empty' }, 'start a now', 'a b 1500'), second = await make('Second', { a: 'worship', b: 'empty' }, 'start a now', 'a b next'), page = await open('/studio'); await begin(first); await says(page, /Welcome/); await begin(second);
    await says(page, /Worship Next: Empty/); await sleep(1800); assert.equal(await page.strip.count(), 1); assert.equal(await program(), 'worship', 'the first one does nothing any more');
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

  await test('people without Studio access see neither the strip nor the canvas', async () => {
    const id = await make('Private', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'); await begin(id);
    const { user } = await call('POST', '/api/users', { username: 'reader', displayName: 'Reader', password: 'fixture-reader-password' }); await call('POST', `/api/users/${user.id}/grants`, { channelId: 'news', role: 'author' });
    const context = await signIn({}, 'reader', 'fixture-reader-password'), page = await open('/', context); await page.locator('.channel-nav').waitFor(); await sleep(900); assert.equal(await page.strip.count(), 0); assert.equal(await page.getByRole('link', { name: /Workflows/ }).count(), 0);
    for (const [method, url] of [['get', '/api/workflows'], ['post', `/api/workflows/${id}/start`]]) assert.equal((await context.request[method](base + url)).status(), 403, url);
    await page.goto(`${base}/workflows`); await sleep(700); assert.equal(await page.locator('.workflow-canvas').count(), 0);
  });
});
