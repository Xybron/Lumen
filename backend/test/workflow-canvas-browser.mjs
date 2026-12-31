// Run after npm run build. The canvas for workflows as people use it: with a mouse, with fingers and with the keyboard, in
// one window and in two, and while a workflow is running.
import assert from 'node:assert/strict';
import { sleep, until, workflowStation } from './workflow-station.mjs';

const mod = process.platform === 'darwin' ? 'Meta' : 'Control', free = { x: 900, y: 720 };
await workflowStation('canvas', async station => {
  const { signIn, call, take, program, news, saved, make, test } = station;
  async function open(id, context) {
    const page = await station.open(`/workflows${id ? `?open=${id}` : ''}`, context); await page.locator(id ? '.workflow-card' : '.workflow-page').first().waitFor(); await sleep(250);
    const at = selector => page.locator(selector), card = id => at(`.workflow-card[data-card="${id}"]`), middle = async spot => { const { x, y, width, height } = await spot.boundingBox(); return { x: x + width / 2, y: y + height / 2 }; };
    async function drag(from, to, steps = 6) { await page.mouse.move(from.x, from.y); await page.mouse.down(); for (let step = 1; step <= steps; step++) await page.mouse.move(from.x + (to.x - from.x) * step / steps, from.y + (to.y - from.y) * step / steps); await page.mouse.up(); }
    return Object.assign(page, { at, card, middle, drag, label: line => at(`.workflow-when[data-when="${line}"]`), item: name => page.getByRole('menuitem', { name, exact: true }),
      tile: name => page.getByRole('dialog').getByRole('button', { name, exact: true }), out: id => card(id).locator('.workflow-out'), percent: async () => parseInt(await at('.workflow-tool.percent').innerText(), 10) });
  }
  const cardOf = async (id, card) => (await saved(id)).cards.find(({ id }) => id === card), lineOf = async (id, line) => (await saved(id)).lines.find(({ id }) => id === line);

  await test('from an empty page to a saved workflow, with the keyboard kept on the newest card', async () => {
    const page = await open(); await page.at('.workflow-none button').click(); await page.at('.workflow-first').click();
    await page.getByLabel('Find a scene').fill('welc'); await page.keyboard.press('Enter'); const first = page.at('.workflow-card:not(.is-start)').first(); await first.waitFor();
    await until(() => page.evaluate(() => document.activeElement?.closest('.workflow-card')?.textContent.includes('Welcome')), 'the keyboard is on the new card');
    await page.locator('.workflow-card.is-picked .workflow-out').click(); await page.getByRole('dialog').getByRole('button', { name: 'Slides', exact: true }).click(); await page.tile('This week').click();
    const { workflows: [flow] } = await until(async () => { const now = await news(); return now.workflows[0]?.cards.length === 3 && now; }, 'it is saved');
    assert.deepEqual(flow.lines.map(line => line.when), ['now', 10_000]); assert.deepEqual(flow.cards.slice(1).map(card => card.shows), [{ type: 'scene', sceneId: 'welcome' }, { type: 'slide', channelId: 'news', itemId: 'week' }]);
    await call('DELETE', `/api/workflows/${flow.id}`); await page.at('.workflow-none').waitFor();
  });

  await test('dragging moves a card in steps, and one Undo takes the whole way back', async () => {
    const id = await make('Drag', { a: 'welcome', b: 'worship' }, 'start a now', 'a b 10000'), page = await open(id), from = await page.middle(page.card('b')), zoom = await page.percent() / 100;
    await page.drag(from, { x: from.x + 83, y: from.y + 121 }); const moved = await until(async () => { const card = await cardOf(id, 'b'); return card.y !== 0 && card; }, 'the new place is saved');
    assert.ok(moved.x % 5 === 0 && moved.y % 5 === 0, JSON.stringify(moved)); assert.ok(Math.abs(moved.x - 680 - 83 / zoom) <= 4 && Math.abs(moved.y - 121 / zoom) <= 4, `${JSON.stringify(moved)} at ${zoom}`);
    await page.keyboard.press(`${mod}+z`); await until(async () => (await cardOf(id, 'b')).y === 0, 'back where it was'); assert.equal(await page.getByRole('button', { name: 'Undo', exact: true }).getAttribute('aria-disabled'), 'true');
    await page.keyboard.press(`${mod}+Shift+z`); await until(async () => (await cardOf(id, 'b')).y === moved.y, 'and there again');
  });

  await test('a line can be drawn to a card or into empty space, and nothing is added when nothing is chosen', async () => {
    const id = await make('Join', { a: 'film', b: 'worship', c: 'welcome' }, 'start a now'), page = await open(id);
    await page.drag(await page.middle(page.out('a')), await page.middle(page.card('c'))); const line = await until(async () => (await saved(id)).lines.find(line => line.from === 'a'), 'the line'); assert.equal(line.to, 'c'); assert.equal(line.when, 'end');
    // The same way once more, onto itself, or to the start: no line, and no error.
    for (const to of ['c', 'a', 'start']) await page.drag(await page.middle(page.out('a')), await page.middle(page.card(to)));
    await page.drag(await page.middle(page.out('a')), free); await page.getByRole('dialog').waitFor(); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'detached' }); assert.equal((await saved(id)).lines.length, 2); assert.equal((await saved(id)).cards.length, 4);
    const corner = await page.card('start').boundingBox(), zoom = await page.percent() / 100, there = { x: (free.x - corner.x) / zoom, y: (free.y - corner.y) / zoom + 50 };
    await page.drag(await page.middle(page.out('a')), free); await page.tile('Empty').click(); const made = await until(async () => (await saved(id)).cards[4], 'the new card'); assert.equal(made.outputId, 'stage', 'Program changes at that moment already');
    const high = (await page.card('a').boundingBox()).height / zoom; assert.ok(Math.abs(made.x - there.x) < 12 && Math.abs(made.y + high / 2 - there.y) < 12, `it is where the line was dropped: ${JSON.stringify([made, there])}`);
  });

  await test('a line waits for the video, some time, Next or nothing', async () => {
    const id = await make('When', { a: 'film', b: 'worship' }, 'start a now', 'a b 10000'), page = await open(id), when = async () => (await lineOf(id, 'a-b'))?.when;
    const choose = async name => { await page.label('a-b').click(); await page.item(name).click(); };
    await choose('When the video ends'); await until(async () => await when() === 'end', 'the end'); await choose('When I press Next'); await until(async () => await when() === 'next', 'Next');
    // The film ends, so a time begins there, and the line says so.
    await page.label('a-b').click(); await page.getByRole('menu').getByText('After the video ends', { exact: true }).waitFor(); await page.item('30 s after it ends').click(); await until(async () => await when() === 30_000, 'half a minute'); assert.equal((await page.label('a-b').innerText()).trim(), '30 s after it ends');
    await choose('Another time'); await page.getByLabel('Minutes').fill('1'); await page.getByLabel('Seconds').fill('15'); await page.keyboard.press('Enter'); await until(async () => await when() === 75_000, 'a time of its own'); assert.equal((await page.label('a-b').innerText()).trim(), '1:15 after it ends');
    // Between two cards at the distance that new ones get it touches neither of them, nor the + of the first.
    await page.getByRole('button', { name: 'Tidy up' }).click(); await sleep(500); const [left, label, right] = await Promise.all([page.out('a'), page.label('a-b'), page.card('b')].map(item => item.boundingBox())); assert.ok(left.x + left.width < label.x && label.x + label.width < right.x, `it fits: ${JSON.stringify([left, label, right])}`);
    // Of a card without a video it is a time after it came.
    await page.card('a').click({ position: { x: 60, y: 60 } }); await page.keyboard.press('Enter'); await page.tile('Welcome').click(); await until(async () => (await page.label('a-b').innerText()).trim() === 'After 1 min 15 s', 'without a video'); await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.label('a-b').click(); await page.getByRole('menu').getByText('After a time', { exact: true }).waitFor(); assert.equal(await page.item('When the video ends').count(), 0); await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Undo', exact: true }).click(); await until(async () => (await cardOf(id, 'a')).shows.sceneId === 'film', 'the film again');
    await choose('At once'); await until(async () => await when() === 'now', 'at once');
    // The line itself answers as well, and is easier to hit than its label.
    const a = await page.out('a').boundingBox(), b = await page.card('b').boundingBox(), begin = a.x + a.width; await page.mouse.click(begin + (b.x - begin) * .3, a.y + a.height / 2); await page.item('Remove line').click(); await until(async () => !await lineOf(id, 'a-b'), 'no line');
    await page.getByRole('button', { name: 'Undo', exact: true }).click(); await until(async () => await when() === 'now', 'it is back');
  });

  await test('the keyboard moves, changes and removes a card', async () => {
    const id = await make('Keys', { a: 'welcome', b: 'worship' }, 'start a now', 'a b 10000'), page = await open(id); await page.card('b').click();
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowDown'); await until(async () => { const { x, y } = await cardOf(id, 'b'); return x === 700 && y === 50; }, 'moved');
    await page.keyboard.press('Enter'); await page.tile('Empty').click(); await until(async () => (await cardOf(id, 'b')).shows.sceneId === 'empty', 'another picture');
    await page.getByRole('dialog').waitFor({ state: 'detached' }); await sleep(100); await page.keyboard.press('Delete'); await until(async () => !await cardOf(id, 'b'), 'gone'); assert.equal((await saved(id)).lines.length, 1, 'with its line');
    await page.keyboard.press(`${mod}+z`); await until(async () => await cardOf(id, 'b'), 'back'); assert.equal((await saved(id)).lines.length, 2);
    await page.card('start').click(); await page.keyboard.press('Delete'); await sleep(700); assert.equal((await saved(id)).cards.length, 3, 'the start can’t be removed');
    await page.keyboard.press('Escape'); await until(async () => !await page.at('.workflow-card.is-picked').count(), 'nothing is chosen');
  });

  await test('moving around: the background, the wheel, and zooming on the pointer', async () => {
    const id = await make('Look', { a: 'welcome', b: 'worship' }, 'start a now', 'a b 10000'), page = await open(id), spot = () => page.card('a').boundingBox(), before = await spot();
    await page.drag(free, { x: free.x - 60, y: free.y - 40 }); const after = await spot(); assert.ok(Math.abs(after.x - before.x + 60) < 2 && Math.abs(after.y - before.y + 40) < 2, 'it goes with the hand');
    await page.mouse.move(free.x, free.y); await page.mouse.wheel(30, 50); await until(async () => { const now = await spot(); return Math.abs(now.x - after.x + 30) < 2 && Math.abs(now.y - after.y + 50) < 2; }, 'and with the wheel');
    const { x, y } = await page.middle(page.card('b')), zoom = await page.percent(); await page.mouse.move(x, y); await page.keyboard.down('Control'); await page.mouse.wheel(0, -20); await page.mouse.wheel(0, -20); await page.keyboard.up('Control');
    await until(async () => await page.percent() > zoom + 20, 'larger'); const now = await page.middle(page.card('b')); assert.ok(Math.hypot(now.x - x, now.y - y) < 3, 'what is under the pointer stays there');
    await page.getByRole('button', { name: 'Show everything' }).click(); await until(async () => { const boxes = await Promise.all(['start', 'a', 'b'].map(card => page.card(card).boundingBox())); return boxes.every(box => box.x > 230 && box.x + box.width < 1440); }, 'everything is in view');
    assert.equal(await page.evaluate(() => document.scrollingElement.scrollLeft + document.scrollingElement.scrollTop + document.querySelector('.workflow-canvas').scrollLeft), 0, 'the page itself never scrolls');
    assert.deepEqual((await saved(id)).cards.map(({ x }) => x), [0, 340, 680], 'looking around changes nothing');
  });

  await test('fingers: one moves, two zoom wherever they land, and a tap is a tap', async () => {
    const id = await make('Touch', { a: 'welcome', b: 'worship' }, 'start a now', 'a b 10000'), context = await signIn({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true }), page = await open(id, context), cdp = await context.newCDPSession(page);
    const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) }), tap = async ({ x, y }) => { await touch('touchStart', [x, y]); await touch('touchEnd'); };
    const label = await page.middle(page.label('a-b')), zoom = await page.percent(); await touch('touchStart', [label.x, label.y]); await touch('touchStart', [label.x, label.y], [label.x, label.y + 120]); for (let step = 1; step <= 5; step++) await touch('touchMove', [label.x, label.y - 10 * step], [label.x, label.y + 120 + 10 * step]); await touch('touchEnd');
    await until(async () => await page.percent() > zoom * 1.4, 'two fingers zoom, one of them on a label'); assert.equal(await page.getByRole('menu').count(), 0);
    const from = await page.card('a').boundingBox(); await touch('touchStart', [800, 560]); for (let step = 1; step <= 4; step++) await touch('touchMove', [800 - 20 * step, 560]); await touch('touchEnd'); const moved = await page.card('a').boundingBox(); assert.ok(Math.abs(moved.x - from.x + 80) < 3, `one finger moves the canvas: ${moved.x - from.x}`);
    await page.getByRole('button', { name: 'Show everything' }).tap(); await sleep(350); await tap(await page.middle(page.card('b'))); await page.at('.workflow-card.is-picked[data-card="b"]').waitFor(); await page.getByRole('toolbar', { name: 'Worship' }).getByRole('button', { name: 'Change' }).tap(); await page.getByRole('dialog').getByRole('button', { name: 'Welcome', exact: true }).tap();
    await until(async () => (await cardOf(id, 'b')).shows.sceneId === 'welcome', 'chosen with a finger'); await page.getByRole('dialog').waitFor({ state: 'detached' });
    await sleep(300); await tap(await page.middle(page.label('a-b'))); await page.item('When I press Next').tap(); await until(async () => (await lineOf(id, 'a-b')).when === 'next', 'and a line');
  });

  await test('each card says what is wrong: two at once on a screen, a deleted scene, two slides of one presentation', async () => {
    const id = await make('Marks', { a: 'welcome', b: 'worship', c: 'gone@stage', d: 'news/week', e: 'news/youth@stage' }, 'start a now', 'start b now', 'a c 10000', 'c d next', 'c e 5000'), page = await open(id);
    const about = async card => (await page.card(card).getAttribute('aria-label')) ?? ''; assert.match(await about('a'), /The last one wins/); assert.match(await about('b'), /The last one wins/); assert.match(await about('c'), /deleted|no longer|missing/i); assert.match(await about('d'), /different slide/);
    await page.card('b').locator('.workflow-screen').click(); await page.item('Stage screen').click(); await until(async () => (await cardOf(id, 'b')).outputId === 'stage', 'on the other screen'); await until(async () => !/last one wins/.test(await about('a')), 'nothing is wrong with it any more');
    await page.card('c').click({ position: { x: 60, y: 60 } }); await page.at('.workflow-card-bar p').waitFor();
  });

  await test('a way back that would never stop for a moment is not offered', async () => {
    const id = await make('Round', { a: 'welcome', b: 'worship' }, 'start a now', 'a b now'), page = await open(id);
    await page.drag(await page.middle(page.out('b')), await page.middle(page.card('a'))); const back = await until(async () => (await saved(id)).lines.find(line => line.from === 'b'), 'the line back'); assert.equal(back.when, 10_000);
    await page.label(back.id).click(); await page.item('When I press Next').waitFor(); assert.equal(await page.item('At once').count(), 0); await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('button', { name: 'Start', exact: true }).getAttribute('aria-disabled'), 'false');
  });

  await test('names, copies, and a timer that starts it', async () => {
    const id = await make('Opening', { a: 'welcome' }, 'start a now'), page = await open(id), timerNow = async () => (await call('GET', '/api/content')).channels.find(channel => channel.id === 'clock').timer.after?.workflow;
    await page.card('start').click(); await page.getByRole('button', { name: 'What starts it' }).click(); await page.getByRole('menuitemcheckbox', { name: /Service countdown ends/ }).click(); await until(async () => await timerNow() === id, 'the timer knows it'); assert.match(await page.card('start').innerText(), /Service countdown/);
    const options = async (name, item) => { await page.getByRole('button', { name: `Options for ${name}` }).click(); await page.item(item).click(); };
    await options('Opening', 'Duplicate'); await page.locator('.workflow-row.active', { hasText: 'Opening copy' }).waitFor(); await until(async () => /Start button/.test(await page.card('start').innerText()), 'the copy has no timer');
    await options('Opening copy', 'Rename'); await page.getByLabel('Workflow name').fill('Evening'); await page.keyboard.press('Enter'); await until(async () => (await news()).workflows.some(({ name }) => name === 'Evening'), 'the new name');
    await options('Opening', 'Delete workflow'); const asked = page.getByRole('alertdialog').or(page.getByRole('dialog')); await asked.getByText('Service countdown').first().waitFor(); await asked.getByRole('button', { name: 'Delete workflow' }).click();
    await until(async () => !await saved(id), 'deleted'); await until(async () => !await timerNow(), 'the timer starts none'); assert.equal(await page.at('.workflow-row').count(), await news().then(({ workflows }) => workflows.length));
  });

  await test('a rehearsal goes through it here and touches no screen', async () => {
    const id = await make('Rehearse', { a: 'film', b: 'worship', c: 'welcome@stage' }, 'start a now', 'a b end', 'start c now'), page = await open(id), before = await call('GET', '/api/studio');
    await page.getByRole('button', { name: 'Rehearse', exact: true }).click(); await page.at('.workflow-screens').waitFor(); await page.at('.workflow-card.is-live[data-card="a"]').waitFor(); await page.at('.workflow-card.is-live[data-card="c"]').waitFor();
    assert.equal(await page.strip.getAttribute('aria-label'), 'Rehearsal'); assert.match(await page.strip.innerText(), /Church film/); assert.equal(await page.at('.workflow-out').count(), 0, 'nothing can be changed meanwhile');
    await sleep(700); await page.strip.getByRole('button', { name: 'Next', exact: true }).click(); await page.at('.workflow-card.is-live[data-card="b"]').waitFor(); assert.match(await page.strip.innerText(), /over/); await page.strip.getByRole('button', { name: 'Close' }).click(); await page.at('.workflow-screens').waitFor({ state: 'detached' });
    const after = await call('GET', '/api/studio'); assert.equal(after.revision, before.revision); assert.equal((await news()).run, null);
  });

  await test('for real: it locks, moves on, waits when someone switches by hand, and gives the canvas back', async () => {
    const id = await make('Real', { a: 'welcome', b: 'worship', c: 'empty' }, 'start a now', 'a b next', 'b c next'), page = await open(id); await page.getByRole('button', { name: 'Start', exact: true }).click(); await until(async () => await program() === 'welcome', 'Program changes');
    await page.at('.workflow-card.is-live[data-card="a"]').waitFor(); assert.equal(await page.at('.workflow-out').count(), 0); const text = () => page.strip.innerText();
    const { x, y } = await page.card('b').boundingBox(); await page.drag(await page.middle(page.card('b')), { x: x + 200, y: y + 200 }); await sleep(600); assert.equal((await cardOf(id, 'b')).x, 680, 'a card can’t be moved, only the canvas');
    // The second click of a double click must not skip a card.
    await page.strip.getByRole('button', { name: 'Next', exact: true }).dblclick(); await until(async () => await program() === 'worship', 'Next'); await sleep(500); assert.equal(await program(), 'worship');
    await take('empty'); await until(async () => /hand|someone|changed|switched/i.test(await text()), 'it says why it waits'); await page.strip.getByRole('button', { name: 'Continue' }).click(); await until(async () => await program() === 'worship', 'back where it was');
    await sleep(700); await page.strip.getByRole('button', { name: 'Stop', exact: true }).click(); await page.strip.waitFor({ state: 'detached' }); assert.equal(await program(), 'worship', 'stopping switches nothing'); await page.out('b').waitFor();
  });

  await test('it can start from any card', async () => {
    const id = await make('Middle', { a: 'welcome', b: 'worship', c: 'empty' }, 'start a now', 'a b next', 'b c next'), page = await open(id); await page.card('b').click(); await page.getByRole('button', { name: 'From here' }).click(); await page.item('Start from here').click();
    await until(async () => (await news()).run?.path.on.program === 'b', 'it begins there'); assert.equal(await program(), 'worship'); await page.at('.workflow-card.is-live[data-card="b"]').waitFor();
  });

  await test('Studio says that a workflow still uses a scene, before someone deletes it', async () => {
    await make('Needs it', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'); const page = await station.open('/studio'), question = page.getByRole('dialog'); await page.locator('.scene-card', { hasText: 'Worship' }).first().click(); await page.getByRole('button', { name: 'Delete scene', exact: true }).click();
    await question.waitFor(); assert.match(await question.innerText(), /This scene will be removed from Studio\. .*“Needs it”.* still uses? it\./); await page.keyboard.press('Escape'); await question.waitFor({ state: 'detached' }); assert.ok((await call('GET', '/api/studio')).scenes.some(scene => scene.id === 'worship'));
  });

  await test('two windows: each sees the other’s changes, and an older one never overwrites them', async () => {
    const id = await make('Two', { a: 'welcome' }, 'start a now'), here = await open(id), there = await open(id); await here.card('a').click(); await here.keyboard.press('ArrowDown'); await until(async () => (await cardOf(id, 'a')).y === 10, 'saved here');
    await until(async () => (await there.card('a').getAttribute('style')).includes('top: 10px'), 'and seen there');
    // This one doesn't hear of the next change before it saves its own.
    const flow = await saved(id); await there.route('**/api/workflows', async route => { await sleep(900); await route.continue(); }); await there.card('a').click(); await there.keyboard.press('Shift+ArrowRight');
    await call('PUT', `/api/workflows/${id}`, { name: 'Two', cards: flow.cards.map(card => card.id === 'a' ? { ...card, y: 300 } : card), lines: flow.lines, rev: flow.rev }); await there.getByText('was changed on another device').waitFor();
    assert.deepEqual(await cardOf(id, 'a').then(({ x, y }) => [x, y]), [340, 300], 'the first change stays'); await there.keyboard.press(`${mod}+z`); await until(async () => { const { x, y } = await cardOf(id, 'a'); return x === 390 && y === 10; }, 'Undo brings the own one back');
  });

  await test('what could not be saved is said, tried again, and never lost by leaving the page', async () => {
    const id = await make('Save', { a: 'welcome' }, 'start a now'), page = await open(id); let down = true; await page.route(`**/api/workflows/${id}`, route => down ? route.abort() : route.continue());
    await page.card('a').click(); await page.keyboard.press('ArrowDown'); await page.getByText('Your last changes are not saved').waitFor(); down = false; await page.getByRole('button', { name: 'Try again' }).click(); await until(async () => (await cardOf(id, 'a')).y === 10, 'saved');
    await page.getByText('Your last changes are not saved').waitFor({ state: 'detached' }); await page.keyboard.press('ArrowDown'); await page.getByRole('link', { name: 'Open Media library' }).click(); await page.waitForURL('**/media'); await until(async () => (await cardOf(id, 'a')).y === 20, 'saved on the way out');
  });

  await test('nothing on the canvas lies over anything else, from a phone to a large screen', async () => {
    const id = await make('Everything fits here, even with a long name', { a: 'welcome', b: 'worship' }, 'start a now', 'a b next'), page = await open(id), over = [];
    const look = (width, about) => page.evaluate(() => { const boxes = ['.workflow-tools', '.workflow-go', '.workflow-zoom', '.workflow-rail', '.workflow-screens', '.workflow-strip', '.floating-dock', '.lumen-header'].map(name => ({ name, box: document.querySelector(name)?.getBoundingClientRect() })).filter(({ box }) => box?.width);
      return boxes.flatMap(({ name, box: a }, index) => [...a.left < 0 || a.right > innerWidth + 1 ? [`${name} leaves the window`] : [], ...boxes.slice(index + 1).filter(({ box: b }) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1).map(other => `${name} and ${other.name}`)]); }).then(found => found.forEach(what => over.push(`${width} ${about}: ${what}`)));
    const widths = [375, 430, 519, 520, 620, 719, 768, 779, 780, 820, 859, 860, 959, 960, 1024, 1180, 1280, 1920];
    for (const width of widths) { await page.setViewportSize({ width, height: width < 700 ? 800 : 860 }); await sleep(120); await look(width, 'editing'); }
    await page.setViewportSize({ width: 1440, height: 900 }); await page.getByRole('button', { name: 'Rehearse', exact: true }).click(); await page.strip.waitFor(); await sleep(400);
    for (const width of widths) { await page.setViewportSize({ width, height: width < 700 ? 800 : 860 }); await sleep(120); await look(width, 'running'); }
    assert.deepEqual(over, []);
  });
});
