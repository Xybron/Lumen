// Responsive layout of Scripture and Lyrics: every action stays reachable at each
// size, and the live buttons keep their place whatever the length of the text.
// Uses only a disposable station and never starts its production engine, opens an
// input, or touches operator content.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { withStationNotes } from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = await testTempDir('lumen-channel-height-');
const port = Number(process.env.LUMEN_CHANNEL_HEIGHT_TEST_PORT ?? 3442);
const base = `http://127.0.0.1:${port}`;
await new Promise((resolve, reject) => {
  const probe = net.createServer(); probe.once('error', reject);
  probe.listen(port, '127.0.0.1', () => probe.close(resolve));
});
let logs = '', browser, page;
const errors = [], checks = [], measurements = [];
const server = spawn(process.execPath, ['backend/dist/server.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: dir, LUMEN_RENDERER_URL: base },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', value => { logs += value; });
server.stderr.on('data', value => { logs += value; });
async function until(fn, label, timeout = 15000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) {
    try { const result = await fn(); if (result) return result; } catch (error) { last = error; }
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}
const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
try {
  await until(async () => (await fetch(`${base}/api/studio`, { signal: AbortSignal.timeout(1000) })).ok, 'temporary station startup', 30000);
  browser = await chromium.launch({
    executablePath: process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  const request = context.request;
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const content = {
    version: 2, updatedAt: new Date().toISOString(), settings: { transitionMs: 0 }, music: { mode: 'off' },
    channels: ['scripture', 'lyrics'].map(kind => ({ id: kind, name: kind === 'scripture' ? 'Scripture' : 'Lyrics', kind, playlistId: `p_${kind}`, defaultMode: 'manual' })),
    playlists: ['scripture', 'lyrics'].map(kind => ({ id: `p_${kind}`, name: `${kind} archive`, items: [] })),
  };
  await withStationNotes(request, base, content);
  const saved = await request.put(`${base}/api/content`, { data: content });
  assert.equal(saved.status(), 200, await saved.text());
  async function command(channel, value) {
    const state = await (await request.get(`${base}/api/worship/channels/${channel}`)).json();
    const response = await request.post(`${base}/api/worship/channels/${channel}/command`, { data: { revision: state.revision, command: value } });
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  }
  for (let verse = 1; verse <= 8; verse++) await command('scripture', { type: 'take', selection: { kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse } });
  const songIds = [];
  for (let index = 0; index < 12; index++) {
    const song = await request.post(`${base}/api/worship/songs`, { data: {
      id: `layout_song_${index}`, title: `Service song ${String(index + 1).padStart(2, '0')}`, author: 'Local test library',
      sections: Array.from({ length: 12 }, (_, section) => ({ id: `section_${section}`, label: section === 0 ? 'Verse' : `Chorus ${section}`, text: 'Together in this place\nLet every voice sing out with joy\nA song for this moment\nHope for every heart' })),
    } });
    assert.equal(song.status(), 201, await song.text()); songIds.push((await song.json()).id);
  }
  await command('lyrics', { type: 'setlist', songIds });
  await command('lyrics', { type: 'take', selection: { kind: 'lyrics', songId: songIds[0], sectionId: 'section_0' } });
  const initialStudio = await (await request.get(`${base}/api/studio`)).json();
  const initialWorship = await Promise.all(['scripture', 'lyrics'].map(async id => (await request.get(`${base}/api/worship/channels/${id}`)).json()));
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/#channels`); await page.getByRole('navigation', { name: 'Channel toolbar', exact: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const dock = page.getByRole('navigation', { name: 'Channel toolbar', exact: true });
  async function expandDock() {
    const expand = dock.getByRole('button', { name: 'Expand toolbar', exact: true });
    if (await expand.isVisible()) await expand.click();
  }
  async function openChannel(kind) {
    await expandDock();
    await dock.getByRole('button', { name: `Open ${kind === 'scripture' ? 'Scripture' : 'Lyrics'}`, exact: true }).click();
    await page.getByRole('heading', { name: kind === 'scripture' ? 'Find a passage' : 'Find a song', exact: true }).waitFor();
    await page.getByTestId('live-cue').getByText(kind === 'scripture' ? 'John 3:8 · KJV' : 'Verse', { exact: true }).waitFor();
    if (kind === 'scripture') {
      await page.getByLabel('Search scripture', { exact: true }).fill('John 3');
      await page.locator('.w-verse-result').first().waitFor();
      await page.locator('.w-verse-result').first().click();
    } else {
      // Narrower windows keep the setlist and the whole library behind one switch.
      const library = page.getByRole('button', { name: 'All songs', exact: true }); if (await library.isVisible()) await library.click();
      await page.locator('.w-song-select').first().waitFor();
      await page.locator('.w-song-select').first().click();
      await page.locator('.w-section-cue').first().waitFor();
    }
    await until(() => page.getByRole('button', { name: 'Send live', exact: true }).isEnabled(), `${kind} prepared content`);
    await settle();
  }
  async function resetAndTop() {
    await expandDock();
    await dock.getByRole('button', { name: 'Reset toolbar position', exact: true }).click();
    await page.locator('.w-workspace').evaluate(element => { element.scrollTop = 0; });
    await page.locator('.w-lists,.w-sidebar-body,.w-song-cues,.w-cue-panel,.w-results').evaluateAll(elements => elements.forEach(element => { element.scrollTop = 0; }));
    await settle();
  }
  async function geometry(kind, size) {
    const result = await page.evaluate(() => {
      const workspace = document.querySelector('.w-workspace'), layout = document.querySelector('.w-layout'), lists = layout.querySelector('.w-lists');
      const box = element => { const r = element.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
      const joined = getComputedStyle(lists).display !== 'contents';
      return {
        workspace: box(workspace), layout: box(layout), lists: joined ? box(lists) : null,
        columns: [...(joined ? [lists] : lists.children), ...[...layout.children].slice(1)].map(box),
        search: box(layout.querySelector('.w-search-panel')),
        song: layout.querySelector('.w-song-panel') ? box(layout.querySelector('.w-song-panel')) : null,
        setlist: layout.querySelector('.w-setlist-panel') ? box(layout.querySelector('.w-setlist-panel')) : null,
        cue: box(layout.querySelector('.w-cue-panel')),
        listenerCount: layout.querySelectorAll('.w-listening-trigger').length,
        listenerInSearch: !!layout.querySelector('.w-search-heading .w-listening-trigger'),
        gutters: [getComputedStyle(workspace).paddingTop, getComputedStyle(workspace).paddingBottom].map(parseFloat),
        horizontalFits: document.documentElement.scrollWidth <= innerWidth,
        documentFits: document.documentElement.scrollHeight <= innerHeight,
        scrollable: workspace.scrollHeight > workspace.clientHeight + 1,
      };
    });
    measurements.push({ channel: kind, ...size, ...result });
    const at = `at ${size.width}×${size.height}`, bottom = size.height - result.gutters[1];
    assert.ok(result.horizontalFits, `${kind} has no horizontal page overflow ${at}`);
    assert.ok(result.gutters[1] <= 24 && result.gutters[0] === result.gutters[1], `${kind} uses equal outer gutters, not a reserved toolbar-sized empty row, ${at}`);
    if (size.width > 560) {
      assert.ok(result.documentFits && !result.scrollable, `${kind} keeps its panels in place; only what is inside them scrolls, ${at}`);
      assert.ok(Math.abs(result.cue.bottom - bottom) < 2 && Math.abs(result.cue.top - result.columns[0].top) < 2, `Prepared and live take the full height ${at}`);
      assert.ok(Math.max(...result.columns.map(column => column.bottom)) - bottom < 2, `${kind} panels end at the bottom gutter ${at}`);
      assert.ok(result.columns.every(column => column === result.columns.at(-1) || column.right <= result.cue.left), `Prepared and live are always on the right ${at}`);
    } else assert.ok(result.scrollable, `${kind} stacks its panels and scrolls the page ${at}`);
    if (kind === 'lyrics') {
      assert.equal(result.listenerCount, 1, 'Lyrics has one listening instance at every breakpoint');
      assert.ok(result.listenerInSearch, 'Local listening stays in the search heading');
      if (size.width >= 1200) assert.ok(result.setlist.right <= result.search.left && result.search.right <= result.song.left && result.song.right <= result.cue.left, `Columns follow setlist, search, song, live order ${at}`);
      else if (size.width > 760) assert.ok(result.lists && result.lists.right <= result.song.left && result.song.right <= result.cue.left, `The setlist and all songs share one column ${at}`);
      else if (size.width > 560) assert.ok(result.lists.bottom <= result.song.top, `The song sits below the lists ${at}`);
      else assert.ok(result.song.top >= result.search.bottom && result.cue.top >= result.song.bottom && result.setlist.top >= result.cue.bottom, 'Phone layout keeps search, selected song, prepared/live, then setlist in reading order');
    }
  }
  async function reachable(locator, label) {
    // Native focus/scroll can move every nested overflow container. This checks
    // the actual hit-tested target, not only an element's "visible" CSS state.
    await locator.evaluate(element => element.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await settle();
    const hit = await locator.evaluate(element => {
      const r = element.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      const top = document.elementFromPoint(x, y);
      const clipped = (() => {
        for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
          const style = getComputedStyle(ancestor);
          if (style.display !== 'contents' && ['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowY)) {
            const a = ancestor.getBoundingClientRect(); if (y < a.top || y > a.bottom) return true;
          }
        }
        return false;
      })();
      return { reachable: x >= 0 && x <= innerWidth && y >= 0 && y <= innerHeight && !clipped && (top === element || element.contains(top)),
        center: { x, y }, top: top?.outerHTML.slice(0, 160) };
    });
    assert.ok(hit.reachable, `${label} is scroll-reachable and not covered by the floating toolbar: ${JSON.stringify(hit)}`);
  }

  async function independentLyricsScroll(size) {
    const scrolls = () => page.evaluate(() => ({
      workspace: document.querySelector('.w-workspace').scrollTop,
      search: document.querySelector('.w-lyrics-results').scrollTop,
      song: document.querySelector('.w-song-panel').scrollTop + document.querySelector('.w-song-cues').scrollTop,
    }));
    const before = await scrolls();
    await page.locator('.w-song-cues .w-section-cue').last().evaluate(element => element.scrollIntoView({ block: 'end', inline: 'nearest' }));
    await settle();
    const after = await scrolls();
    assert.ok(after.song > before.song, `The long song has its own scroll area at ${size.width}×${size.height}`);
    assert.equal(after.workspace, before.workspace, 'Reading later sections does not move the workspace');
    assert.equal(after.search, before.search, 'Reading later sections preserves the song-search position');
    await resetAndTop();
  }

  for (const kind of ['scripture', 'lyrics']) {
    await openChannel(kind);
    for (const size of [{ width: 1512, height: 982 }, { width: 2048, height: 1287 }, { width: 1280, height: 720 }, { width: 1280, height: 600 }, { width: 1100, height: 768 }, { width: 1000, height: 660 }, { width: 800, height: 900 }, { width: 700, height: 800 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size); await resetAndTop(); await geometry(kind, size);
      if (kind === 'lyrics' && size.width >= 1280 && size.height >= 720) await independentLyricsScroll(size);
      await page.screenshot({ path: path.join(dir, `${kind}-${size.width}x${size.height}.png`), fullPage: false });
      for (const collapsed of [false, true]) {
        if (collapsed) await dock.getByRole('button', { name: 'Collapse toolbar', exact: true }).click();
        const label = `${kind} ${size.width}×${size.height}, toolbar ${collapsed ? 'collapsed' : 'expanded'}`;
        const trigger = page.getByRole('button', { name: 'Open listening controls', exact: true });
        await reachable(trigger, `${label}: Listening controls`);
        await trigger.click(); await page.getByRole('dialog', { name: 'Open listening controls', exact: true }).waitFor();
        await reachable(page.getByRole('button', { name: 'Start listening', exact: true }), `${label}: Start listening`);
        await reachable(page.getByLabel('Listening mode', { exact: true }), `${label}: Listening mode`);
        if (size.width === 1280 && size.height === 600 && !collapsed) await page.screenshot({ path: path.join(dir, `${kind}-listening-1280x600.png`), fullPage: false });
        await page.getByRole('button', { name: 'Close listening controls', exact: true }).click();
        await page.getByRole('dialog', { name: 'Open listening controls', exact: true }).waitFor({ state: 'hidden' });
        await reachable(page.getByRole('button', { name: 'Send live', exact: true }), `${label}: Send live`);
        await reachable(page.getByRole('button', { name: 'Next', exact: true }), `${label}: Next`);
        await reachable(page.getByRole('button', { name: kind === 'scripture' ? 'Manage Bible library' : 'Add a song', exact: true }), `${label}: Library action`);
        if (kind === 'lyrics') {
          await reachable(page.locator('.w-song-cues .w-section-cue').last(), `${label}: Last song section`);
          const shared = size.width > 560 && size.width < 1200;
          if (shared) await page.getByRole('button', { name: 'All songs', exact: true }).click();
          await reachable(page.locator('.w-song-select').last(), `${label}: Last search result`);
          if (shared) await page.getByRole('button', { name: /^Setlist/ }).click();
          await reachable(page.locator('.w-setlist-song').last().locator('button').first(), `${label}: Last setlist song`);
        }
      }
      if (size.width <= 560) {
        await page.locator('.w-workspace').evaluate(element => { element.scrollTop = element.scrollHeight; }); await settle();
        const bottom = await page.evaluate(() => {
          const workspace = document.querySelector('.w-workspace'), layout = document.querySelector('.w-layout');
          return workspace.getBoundingClientRect().bottom - layout.getBoundingClientRect().bottom;
        });
        assert.ok(bottom >= 0 && bottom <= 24, `${kind} stacked layout ends at its normal gutter, not an empty external toolbar row (${bottom}px)`);
      }
    }
    checks.push(`${kind}: nine responsive sizes, expanded/collapsed toolbar, nested-scroll action reachability${kind === 'lyrics' ? ', adjacent song sections and listening popover' : ''}`);
  }
  assert.deepEqual(await (await request.get(`${base}/api/studio`)).json(), initialStudio, 'Layout-only interactions preserve scenes, Program, outputs and audio');
  for (const [index, id] of ['scripture', 'lyrics'].entries()) assert.deepEqual(await (await request.get(`${base}/api/worship/channels/${id}`)).json(), initialWorship[index], 'Preparing content and checking layout never publishes or changes channel state');
  assert.equal((await (await request.get(`${base}/api/studio/status`)).json()).state, 'offline', 'Layout checks never start the engine or capture inputs');

  // The live buttons never move: not with the shortest or the longest text, not
  // with nothing live, and not between Scripture and Lyrics.
  const long = Array.from({ length: 30 }, (_, line) => `Line ${line + 1} of a part that goes on for quite a while`).join('\n');
  assert.equal((await request.post(`${base}/api/worship/songs`, { data: { id: 'lengths', title: 'Lengths', sections: [{ id: 'short', label: 'Short', text: 'Sing' }, { id: 'long', label: 'Long', text: long }, { id: 'longer', label: 'Longer', text: `${long}\n${long}` }] } })).status(), 201);
  const passage = (book, chapter, verse, endVerse) => ({ kind: 'scripture', versionId: 'KJV', book, chapter, verse, ...(endVerse ? { endVerse } : {}) }), part = sectionId => ({ kind: 'lyrics', songId: 'lengths', sectionId });
  const texts = { scripture: [['John 11:35', passage(43, 11, 35)], ['Psalms 119:1–12', passage(19, 119, 1, 12)], ['Esther 8:1–12', passage(17, 8, 1, 12)]], lyrics: [['Short', part('short')], ['Long', part('long')], ['Longer', part('longer')]] };
  const steadySizes = [{ width: 1000, height: 660 }, { width: 1512, height: 982 }, { width: 1280, height: 720 }, { width: 700, height: 800 }], places = {};
  const live = page.getByTestId('live-cue'), prepared = page.getByTestId('prepared-cue');
  const place = () => page.evaluate(() => Object.fromEntries([['previous', '.w-step-controls button:first-child'], ['next', '.w-step-controls button:last-child'], ['send', '[data-testid="channel-send-live"]'], ['program', '[data-testid="channel-program"] button'], ['live', '[data-testid="live-cue"]'], ['prepared', '[data-testid="prepared-cue"]']].map(([name, selector]) => {
    const element = document.querySelector(selector), r = element.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return [name, { left: r.left, top: r.top, width: r.width, height: r.height, clear: element.contains(hit) }];
  })));
  for (const kind of ['scripture', 'lyrics']) {
    await page.setViewportSize(steadySizes[0]); await openChannel(kind); await resetAndTop();
    const states = [['nothing live', async () => { await command(kind, { type: 'blank', value: true }); await live.locator('.w-preview-empty').waitFor(); }],
      ...texts[kind].map(([name, selection]) => [name, async () => {
        await command(kind, { type: 'take', selection }); await live.getByText(kind === 'scripture' ? `${name} · KJV` : name, { exact: true }).waitFor();
        // The same text in Prepared, chosen the way an operator would.
        if (kind === 'scripture') { await page.locator('.w-recent').first().click(); await prepared.getByText(`${name} · KJV`, { exact: true }).waitFor(); }
        else { await page.getByLabel('Search songs', { exact: true }).fill('Lengths'); await page.locator('.w-song-select').first().click(); await page.locator('.w-section-cue').filter({ hasText: name }).first().click(); await prepared.getByText(name, { exact: true }).waitFor(); }
      }])];
    for (const [name, show] of states) {
      await show();
      for (const size of steadySizes) {
        await page.setViewportSize(size); await settle(); const key = `${size.width}×${size.height}`, now = await place(); places[key] ??= now;
        assert.deepEqual(now, places[key], `The live buttons and text boxes keep their exact place ${key}, ${kind}: ${name}`);
        assert.ok(['previous', 'next', 'send', 'program'].every(button => now[button].clear), `Every live button is in sight and clear of the toolbar ${key}`);
        assert.ok(now.live.height >= 104 && now.prepared.height >= 104, `Both text boxes show enough to recognise the text ${key}`);
        if (name === 'nothing live' || /John|Short$/.test(name)) continue;
        for (const [label, box] of [['live', live], ['prepared', prepared]]) {
          const text = box.locator('.cue-box-text'), scroll = await text.evaluate(element => ({ top: element.scrollTop, more: element.scrollHeight - element.clientHeight }));
          assert.ok(scroll.more > 40, `Longer text scrolls inside the ${label} box ${key}`);
          if (size === steadySizes[0]) assert.equal(scroll.top, 0, `${name} starts at the top of the ${label} box`);
          await text.evaluate(element => { element.scrollTop = element.scrollHeight; });
        }
      }
      if (name !== 'nothing live') await page.screenshot({ path: path.join(dir, `steady-${kind}-${name.replaceAll(/\W+/g, '-')}.png`) });
      await page.setViewportSize(steadySizes[0]);
    }
  }
  checks.push('Previous, Next, Send live, Send to Program and both text boxes keep the same place on both pages for no text, the shortest and the longest; longer text scrolls in its box and starts at the top');
  assert.deepEqual(errors, [], `Unexpected browser errors: ${errors.join('\n')}`);
  await fs.writeFile(path.join(dir, 'measurements.json'), JSON.stringify(measurements, null, 2));
  console.log(JSON.stringify({ result: 'PASS', artifacts: dir, checks }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(dir, 'channel-height-failure.png'), fullPage: true }).catch(() => {});
  await fs.writeFile(path.join(dir, 'measurements.json'), JSON.stringify(measurements, null, 2));
  console.error(error); console.error(logs); console.error(`Artifacts: ${dir}`); process.exitCode = 1;
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    const exited = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM');
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 6000))]);
  }
}
