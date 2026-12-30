// The slide window, for adding and editing, against a disposable station: everything in
// sight in a small window, every ability of all four kinds, and no work lost by accident.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import ffmpeg from 'ffmpeg-static';
import { withStationNotes } from './station-notes.mjs';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = await testTempDir('lumen-slide-editor-data-'), artifacts = await testTempDir('lumen-slide-editor-report-');
const port = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
const base = `http://127.0.0.1:${port}`, checks = [], errors = [];
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
let server, browser, page, logs = '';
async function until(check, label, timeout = 15000) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { const value = await check(); if (value) return value; } catch (error) { last = error; } await new Promise(resolve => setTimeout(resolve, 50)); }
  throw new Error(`Timed out: ${label}${last ? ` (${last.message})` : ''}`);
}

try {
  const backgrounds = path.join(directory, 'media/backgrounds'); await fs.mkdir(backgrounds, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1000, height: 660 } }); context.setDefaultTimeout(10000);
  page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  const png = Buffer.from(await page.evaluate(() => { const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 400; const ctx = canvas.getContext('2d'); ctx.fillStyle = '#1d6f6c'; ctx.fillRect(0, 0, 640, 400); ctx.fillStyle = '#fff'; ctx.font = 'bold 48px sans-serif'; ctx.fillText('PRAY TOGETHER', 90, 210); return canvas.toDataURL('image/png').split(',')[1]; }), 'base64');
  const old = new Date('2026-01-01T00:00:00Z');
  await Promise.all(Array.from({ length: 24 }, async (_, i) => { const file = path.join(backgrounds, `prayer-${String(i + 1).padStart(2, '0')}.png`); await fs.writeFile(file, png); await fs.utimes(file, old, new Date(old.getTime() + i * 60000)); }));
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=#225588:size=320x180:rate=10', '-t', '4', '-c:v', 'libx264', '-preset', 'ultrafast', path.join(backgrounds, 'service-video.mp4')]);
  const fresh = path.join(directory, 'harvest.png'); await fs.writeFile(fresh, png);
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, NODE_ENV: 'production', PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', bytes => { logs += bytes; }); server.stderr.on('data', bytes => { logs += bytes; });
  await until(async () => (await fetch(`${base}/api/studio`, { signal: AbortSignal.timeout(1000) })).ok, 'isolated station ready', 30000);
  const request = context.request, image = n => `media/backgrounds/prayer-${String(n).padStart(2, '0')}.png`, video = 'media/backgrounds/service-video.mp4';
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
  const slides = [
    { id: 'prayer', type: 'prayer', title: 'Saviour of the World!', body: 'And we have seen and testify that the Father has sent his Son to be the Savior of the world.', reference: 'John 4:14', layout: 'general', durationMs: 30000, background: { kind: 'color', color: '#831843', overlayOpacity: 0 } },
    { id: 'image', type: 'image', title: 'Prayer gathering', durationMs: 30000, background: { kind: 'image', src: image(1), fit: 'cover', overlayOpacity: 0 } },
    { id: 'text', type: 'text', title: 'Welcome home', body: 'We are glad you are here', layout: 'general', durationMs: 45000, background: { kind: 'gradient', gradient: 'linear-gradient(135deg, #182b45 0%, #0b111e 100%)', overlayOpacity: 0 } },
    { id: 'video', type: 'video', title: 'Service film', durationMs: 500, background: { kind: 'video', src: video, fit: 'contain', overlayOpacity: 0, loop: false, muted: true, volume: .35 } },
    { id: 'moving', type: 'text', title: 'Words over film', body: 'Be still', layout: 'quote', durationMs: 30000, background: { kind: 'video', src: video, fit: 'cover', overlayOpacity: .5, loop: true, muted: false, volume: 1 } },
    { id: 'document', type: 'image', title: 'Sunday message page 2', durationMs: 30000, background: { kind: 'image', src: image(2), fit: 'contain', overlayOpacity: 0 }, document: { type: 'powerpoint', sourceName: 'Sunday message.pptx', page: 2, totalPages: 5 } },
    { id: 'song', type: 'lyrics', title: 'An older song', durationMs: 30000, stanzas: [{ id: 'one', label: 'Verse 1', lines: 'First line' }], background: { kind: 'color', color: '#101113', overlayOpacity: 0 } },
    { id: 'notice', type: 'announcement', title: 'Potluck', subtitle: 'After the service', body: 'Bring a dish', durationMs: 30000, background: { kind: 'color', color: '#101113', overlayOpacity: 0 } },
  ];
  const seeded = await request.put(`${base}/api/content`, { data: await withStationNotes(request, base, { version: 2, updatedAt: new Date().toISOString(), settings: { transitionMs: 0 }, music: { mode: 'off' }, sources: [], destinations: [], routes: [], program: { programSourceId: null, previewSourceId: null },
    channels: [{ id: 'presentation', name: 'Editor check', kind: 'presentation', playlistId: 'deck', defaultMode: 'manual' }],
    playlists: [{ id: 'deck', name: 'Editor check', groups: [{ id: 'prayers', name: 'Prayer focus' }], items: slides }] }) });
  assert.equal(seeded.status(), 200, await seeded.text());
  const items = async () => (await (await request.get(`${base}/api/content`)).json()).playlists.find(playlist => playlist.id === 'deck').items;
  const saved = async id => (await items()).find(item => item.id === id), original = id => slides.find(item => item.id === id);

  // Studio's lazily loaded styles stay loaded for the rest of the visit: the window must not change with them.
  await page.goto(`${base}/`); await page.locator('.studio-app').waitFor();
  const dock = page.getByRole('navigation', { name: 'Channel toolbar', exact: true }); await dock.getByRole('button', { name: 'Open Presentation', exact: true }).click();
  const card = title => page.locator('.presentation-slide-card').filter({ hasText: title }).first(); await card('Saviour').waitFor();
  const dialog = page.getByRole('dialog', { name: /^(Edit|New) slide$/ }), panel = dialog.locator('.slide-editor-dialog');
  const button = name => dialog.getByRole('button', { name, exact: true }), pressed = async name => await button(name).getAttribute('aria-pressed') === 'true';
  const settled = async () => { await dialog.waitFor(); await dialog.evaluate(async element => { await Promise.all(element.getAnimations({ subtree: true }).filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))); }); };
  const open = async title => {
    if (page.viewportSize().width < 768) { await card(title).getByTitle('More actions', { exact: true }).click(); await page.getByRole('button', { name: 'Edit', exact: true }).click(); await page.locator('[role="dialog"]').filter({ hasText: 'Jump to this slide' }).waitFor({ state: 'detached' }); }
    else { await card(title).hover(); await card(title).getByTitle('Edit', { exact: true }).click(); }
    await settled();
  };
  const create = async kind => { await page.getByRole('button', { name: 'New slide', exact: true }).click(); await page.locator('.content-chooser').getByRole('button', { name: new RegExp(`^${kind}`) }).click(); await settled(); };
  const closed = () => dialog.waitFor({ state: 'hidden' }), cancel = async () => { await button('Cancel').click(); await closed(); };
  const save = async (id, expected, label) => { await button('Save').click(); await closed(); return until(async () => { const item = await saved(id); return expected(item) && item; }, `${label} is saved`); };
  const kind = name => dialog.getByRole('group', { name: 'Slide type', exact: true }).getByRole('button', { name, exact: true });

  // 1. Up to three columns, and nothing to scroll for: whatever the kind, every control is in sight and the window stands still.
  const measure = () => panel.evaluate(element => {
    const box = el => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); };
    const inside = el => { const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && (el.contains(hit) || hit.contains(el) && hit.closest('label') === el.closest('label')); };
    // A narrow look column shows fewer of the quick backgrounds. All of them are behind “More”.
    const controls = [...element.querySelectorAll('button, input:not([type="file"]), textarea, select')].filter(el => !el.closest('.slide-media-grid') && !(el.closest('.background-preset-quick') && !el.getClientRects().length));
    return { still: [box(element), box(element.querySelector('.slide-kinds')), box(element.querySelector('.slide-editor-actions')), box(element.querySelector('.dialog-action-primary'))], stage: box(element.querySelector('.slide-stage > div')),
      hidden: controls.filter(el => !el.disabled && !inside(el)).map(el => el.getAttribute('aria-label') || el.textContent.trim() || el.tagName), clipped: controls.filter(el => el.matches('button') && el.scrollWidth > el.clientWidth + 1).map(el => el.textContent.trim()),
      scrolls: ['.slide-editor-content', '.slide-editor-look', '.slide-editor-text', '.slide-editor-body', '.slide-editor-actions'].filter(name => { const el = element.querySelector(name); return el && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1); }) };
  });
  for (const [width, height] of [[1000, 660], [1280, 720], [1512, 982]]) {
    await page.setViewportSize({ width, height }); let still;
    for (const [title, others] of [['Saviour of the World!', ['Text', 'Notes', 'Media']], ['Words over film', []], ['Prayer gathering', []], ['Service film', []], ['Sunday message page 2', []]]) {
      await open(title);
      for (const name of [null, ...others]) {
        if (name) { await kind(name).click(); await page.waitForTimeout(220); }
        const now = await measure(), label = `${title}${name ? ` as ${name}` : ''} at ${width}×${height}`;
        assert.deepEqual(now.scrolls, [], `${label}: nothing scrolls away`); assert.deepEqual(now.hidden, [], `${label}: every control can be clicked`); assert.deepEqual(now.clipped, [], `${label}: no label is cut off`);
        assert.ok(now.stage[2] >= 300 && Math.abs(now.stage[2] / now.stage[3] - 16 / 9) < .03, `${label}: a readable 16:9 preview, not ${now.stage}`);
        still ??= now.still; assert.deepEqual(now.still, still, `${label}: the window, its kinds and Save stay where they are`);
      }
      if (title !== 'Words over film' || width === 1000) await page.screenshot({ path: path.join(artifacts, `${width}-${title.split(' ')[0].toLowerCase()}.png`) });
      await cancel();
    }
  }
  assert.deepEqual(await items().then(all => all.map(item => item.type)), slides.map(item => item.type), 'Looking at other kinds and cancelling changes nothing');
  checks.push('Every kind fits without scrolling in small and large windows, and the window, its kinds and Save never move');

  // 2. Words: content, layout, type, group and duration.
  await page.setViewportSize({ width: 1000, height: 660 }); await open('Saviour of the World!');
  const title = dialog.getByLabel('Prayer point', { exact: true }); assert.ok(await title.evaluate(el => el === document.activeElement), 'Typing can start at once');
  for (const [name, layout] of [['One thought', 'statement'], ['Quote', 'quote'], ['Key points', 'key-points'], ['General', 'general']]) { await button(name).click(); assert.ok(await pressed(name)); await save('prayer', item => item.layout === layout, name); await open('Saviour of the World!'); assert.ok(await pressed(name), `${name} opens selected`); }
  await dialog.getByLabel('Font size', { exact: true }).fill('72'); await dialog.getByLabel('Font size', { exact: true }).press('Tab'); await button('Align text left').click(); await dialog.getByLabel('Font weight', { exact: true }).selectOption('700');
  await dialog.getByLabel('Place in group', { exact: true }).selectOption('prayers'); const duration = dialog.getByLabel('Duration in seconds', { exact: true }); await duration.fill('45');
  assert.equal(await duration.evaluate(el => getComputedStyle(el).appearance), 'textfield', 'No number arrows in the way of the unit');
  await dialog.getByLabel('Reference', { exact: true }).fill('1 John 4:14');
  const prayer = await save('prayer', item => item.groupId === 'prayers', 'the prayer');
  assert.deepEqual([prayer.typography, prayer.durationMs, prayer.reference, prayer.body, prayer.background], [{ size: 'xl', scale: 1.2, align: 'left', lineUp: true, weight: 700, fontWeight: 700 }, 45000, '1 John 4:14', original('prayer').body, original('prayer').background]);
  await open('An older song'); await dialog.getByRole('button', { name: 'Add stanza', exact: true }).click(); await dialog.getByLabel('Stanza 2 lines', { exact: true }).fill('Second verse'); await dialog.getByRole('button', { name: 'Remove stanza 1', exact: true }).click();
  assert.deepEqual((await save('song', item => item.stanzas?.[0]?.lines === 'Second verse', 'the older song')).stanzas.length, 1);
  await open('Potluck'); await dialog.getByLabel('Subtitle', { exact: true }).fill('At noon'); assert.equal((await save('notice', item => item.subtitle === 'At noon', 'the announcement')).type, 'announcement');
  checks.push('Words, layout, text size, alignment, weight, group, duration and older kinds save');

  // 3. Backgrounds of words: a style, a picture tried next to the preview, darkening, and a video.
  const style = () => dialog.locator('.slide-stage [style*="gradient"], .slide-stage img, .slide-stage video').first();
  await open('Welcome home'); await button('Use Emerald theme').click(); await button('Slide backgrounds').click();
  const gallery = page.getByRole('dialog', { name: 'Slide backgrounds', exact: true }); await gallery.getByRole('button', { name: 'Apply Aurora background', exact: true }).click();
  // It finds its place and its width a moment after it appears.
  const beside = popover => until(async () => { const [a, b] = await Promise.all([popover.boundingBox(), dialog.locator('.slide-stage').boundingBox()]); return a.y >= 0 && a.x > 0 && a.x + a.width <= b.x; }, 'it opens beside the preview, never on top of it', 3000);
  await beside(gallery); await page.keyboard.press('Escape'); await gallery.waitFor({ state: 'hidden' }); assert.match(await button('Slide backgrounds').innerText(), /Aurora/);
  await button('Image or video background').click(); const pictures = page.getByRole('dialog', { name: 'Image or video background', exact: true }); await pictures.waitFor(); await beside(pictures);
  assert.equal(await pictures.locator('.slide-media-grid button').nth(1).getAttribute('aria-label'), 'Use prayer-24.png', 'The newest files come first');
  await pictures.getByRole('button', { name: 'Use prayer-03.png', exact: true }).click(); await until(() => style().getAttribute('src').then(src => src.includes('prayer-03')), 'the preview shows the picture');
  await page.keyboard.press('Escape'); await pictures.waitFor({ state: 'hidden' }); assert.ok(await dialog.isVisible(), 'Escape closes only the pictures');
  await button('Contain').click(); await dialog.getByLabel('Darken background', { exact: true }).fill('0.6');
  assert.deepEqual((await save('text', item => item.background.kind === 'image', 'the picture')).background, { kind: 'image', src: image(3), fit: 'contain', overlayOpacity: .6 });
  await open('Welcome home'); await button('Image or video background').click(); await pictures.getByRole('button', { name: 'Use service-video.mp4', exact: true }).click(); await page.keyboard.press('Escape');
  const text = await save('text', item => item.background.kind === 'video', 'the video backdrop'); assert.deepEqual([text.type, text.durationMs, text.background.loop, text.background.overlayOpacity], ['text', 45000, false, .6], 'Words stay words, for as long as they were');
  checks.push('Built-in styles, pictures and videos behind words open beside the preview and save');

  // 4. Media: the file decides between image and video.
  await open('Prayer gathering');
  for (const [name, fit] of [['Contain', 'contain'], ['Fill', 'fill'], ['Cover', 'cover']]) { await button(name).click(); assert.ok(await pressed(name)); await save('image', item => item.background.fit === fit, name); await open('Prayer gathering'); assert.ok(await pressed(name)); }
  await button('Use service-video.mp4').click(); await until(async () => await duration.inputValue() === '4', 'a video slide lasts as long as its video');
  await button('Use prayer-05.png').click(); assert.equal(await duration.inputValue(), '30', 'An image gets the slide’s own duration back'); assert.equal(await dialog.getByLabel('Loop video').count(), 0);
  await button('Use service-video.mp4').click(); await until(async () => await duration.inputValue() === '4' && await button('Save').isEnabled(), 'the video again');
  const film = await save('image', item => item.type === 'video', 'the video slide'); assert.deepEqual([film.durationMs, film.background.src, film.background.overlayOpacity], [4000, video, 0]);
  await open('Service film'); assert.equal(await dialog.getByLabel('Loop video', { exact: true }).isChecked(), false); assert.ok(await pressed('Mute slide')); assert.ok(await button('Listen here').isDisabled());
  await button('Mute slide').click(); await dialog.getByLabel('Loop video', { exact: true }).check(); await dialog.getByLabel('Video volume', { exact: true }).fill('0.5');
  const sound = dialog.locator('.slide-stage video'); assert.equal(await sound.evaluate(el => el.muted), true, 'Silent until asked'); await button('Listen here').click(); await until(() => sound.evaluate(el => !el.muted && el.volume === .5), 'the preview plays its sound here');
  await button('Mute slide').click(); assert.equal(await sound.evaluate(el => el.muted), true); await button('Mute slide').click(); await button('Video length').click(); await until(async () => await duration.inputValue() === '4', 'the length of the video');
  assert.deepEqual((await save('video', item => item.durationMs === 4000, 'the playback settings')).background, { kind: 'video', src: video, fit: 'contain', overlayOpacity: 0, loop: true, muted: false, volume: .5 });
  checks.push('Media slides follow their file, with fit, loop, mute, volume, listening and the video’s own length');

  // 5. A look at another kind and back loses nothing, imported pages included.
  for (const [name, id] of [['Service film', 'moving'], ['Sunday message page 2', 'document'], ['Words over film', 'moving']]) {
    const before = (await items()).find(item => item.title === name); await open(name); const was = isMedia(before) ? 'Media' : 'Text';
    for (const other of ['Prayer', 'Notes', 'Media', 'Text']) await kind(other).click(); await kind(was).click(); assert.equal(await kind(was).getAttribute('aria-pressed'), 'true');
    const response = page.waitForResponse(res => res.url() === `${base}/api/content` && res.request().method() === 'PUT'); await button('Save').click(); assert.equal((await response).status(), 200); await closed();
    const after = (await items()).find(item => item.title === name); assert.deepEqual([after.type, after.background, after.document], [before.type, before.background, before.document], `${name} is as it was (${id})`);
  }
  await open('Sunday message page 2'); await dialog.getByText('PowerPoint · Sunday message.pptx', { exact: true }).waitFor(); await button('Use prayer-07.png').click(); assert.equal((await save('document', item => item.background.src === image(7), 'another picture')).document, undefined, 'Another picture is no longer that page');
  checks.push('Going through the kinds and back keeps the file, its settings and the imported page');

  // 6. Adding: a media slide needs a file, from an upload or the library.
  await create('Media'); assert.equal(await dialog.getByRole('heading', { name: 'New slide', exact: true }).count(), 1); assert.equal((await items()).length, slides.length);
  await button('Add slide').click(); await dialog.getByText('Choose an image or a video to add this slide.', { exact: true }).waitFor();
  await dialog.getByLabel('Upload slide media', { exact: true }).setInputFiles(fresh); await until(async () => await dialog.locator('.slide-stage img').count() === 1 && await button('Add slide').isEnabled(), 'the upload is on the slide');
  await dialog.getByLabel('Title', { exact: true }).fill('Harvest'); await page.screenshot({ path: path.join(artifacts, 'new-media.png') }); await button('Add slide').click(); await closed();
  const harvest = await until(async () => (await items()).find(item => item.title === 'Harvest'), 'the new slide'); assert.deepEqual([harvest.type, harvest.background.kind], ['image', 'image']);
  await create('Media'); await button('Choose from Media').click(); const library = page.getByRole('dialog', { name: 'Choose media', exact: true }); await library.waitFor(); await library.locator('.media-asset-button').first().click(); await library.getByRole('button', { name: /^Use (image|video)$/ }).click(); await library.waitFor({ state: 'hidden' });
  await until(() => dialog.locator('.slide-stage :is(img, video)').count(), 'the library file is on the slide'); await cancel();
  await create('Prayer'); await kind('Text').click(); await dialog.getByLabel('Title', { exact: true }).fill('A new welcome'); await button('Add slide').click(); await closed(); await until(async () => (await items()).at(-1).title === 'A new welcome', 'the new text slide');
  checks.push('Adding works from an upload, the library and any kind, and asks for a file only when one is missing');

  // 7. Work is not lost by accident; an explicit Cancel still is one click.
  const ask = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: 'Discard your changes?', exact: true })).first(), count = (await items()).length;
  await open('Welcome home'); await page.keyboard.press('Escape'); await closed();
  await open('Welcome home'); await page.mouse.click(4, 300); await closed();
  await open('Welcome home'); await dialog.getByLabel('Title', { exact: true }).fill('Half a thought'); await page.keyboard.press('Escape'); await ask.waitFor(); await page.screenshot({ path: path.join(artifacts, 'discard.png') });
  await ask.getByRole('button', { name: 'Keep editing', exact: true }).click(); await ask.waitFor({ state: 'hidden' }); assert.equal(await dialog.getByLabel('Title', { exact: true }).inputValue(), 'Half a thought');
  await page.mouse.click(4, 300); await ask.waitFor(); await ask.getByRole('button', { name: 'Discard', exact: true }).click(); await closed(); assert.equal((await saved('text')).title, 'Welcome home');
  await open('Welcome home'); await dialog.getByLabel('Title', { exact: true }).fill('For later'); await dock.getByRole('button', { name: 'Open Production Studio', exact: true }).click(); await page.locator('.studio-app').waitFor(); await dock.getByRole('button', { name: 'Open Presentation', exact: true }).click(); await card('Welcome home').waitFor(); await open('Welcome home');
  assert.equal(await dialog.getByLabel('Title', { exact: true }).inputValue(), 'For later', 'Changes wait while you work elsewhere'); await cancel(); await open('Welcome home'); assert.equal(await dialog.getByLabel('Title', { exact: true }).inputValue(), 'Welcome home'); await cancel();
  await create('Text'); await dialog.getByLabel('Title', { exact: true }).fill('Not added yet'); await dock.getByRole('button', { name: 'Open Production Studio', exact: true }).click(); await ask.waitFor(); await ask.getByRole('button', { name: 'Keep editing', exact: true }).click(); await ask.waitFor({ state: 'hidden' }); assert.equal(await dialog.getByLabel('Title', { exact: true }).inputValue(), 'Not added yet', 'A new slide is not dropped by a click on the toolbar'); await cancel();
  assert.equal((await items()).length, count, 'Nothing was added along the way');
  checks.push('Escape, a click beside the window or the toolbar never throw work away unasked');

  // 8. One column where two do not fit, with the pictures still on screen and Save in reach.
  for (const [width, height] of [[700, 800], [390, 844]]) {
    await page.setViewportSize({ width, height }); await open('Welcome home');
    const now = await measure(); assert.ok(now.still[0][0] >= 0 && now.still[0][0] + now.still[0][2] <= width, 'inside the window'); assert.ok(!now.hidden.includes('Save') && !now.scrolls.includes('.slide-editor-actions'));
    const at = await Promise.all(['.slide-stage', '.slide-editor-content', '.slide-rows'].map(name => dialog.locator(name).evaluate(el => el.getBoundingClientRect().y))); assert.deepEqual(at, [...at].sort((a, b) => a - b), 'the preview, the words, then the look');
    await button('Image or video background').scrollIntoViewIfNeeded(); await button('Image or video background').click(); await pictures.waitFor(); await page.waitForTimeout(200); const r = await pictures.boundingBox(); assert.ok(r.x >= 0 && r.x + r.width <= width && r.y >= 0 && r.y + r.height <= height, `pictures stay on screen at ${width}: ${JSON.stringify(r)}`);
    await page.screenshot({ path: path.join(artifacts, `${width}-pictures.png`) }); await page.keyboard.press('Escape'); await pictures.waitFor({ state: 'hidden' }); await cancel();
  }
  checks.push('Narrow windows get one column');
  assert.deepEqual(errors, [], 'No application errors');
  console.log(JSON.stringify({ passed: true, checks, artifacts }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
  console.error(error); console.error(logs.slice(-2000)); console.error(`Checks: ${checks.join(' | ')}\nErrors: ${errors.join(' | ')}\nArtifacts: ${artifacts}`); process.exitCode = 1;
} finally {
  await browser?.close();
  if (server && server.exitCode === null && !server.signalCode) { const exited = new Promise(resolve => server.once('exit', resolve)); server.kill('SIGTERM'); await exited; }
}
function isMedia(item) { return item.type === 'image' || item.type === 'video'; }
