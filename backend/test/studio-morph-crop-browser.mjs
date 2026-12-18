// Synthetic media and disposable station only. Never opens operator data.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import ffmpeg from 'ffmpeg-static';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = await testTempDir('lumen-morph-crop-browser-');
const port = 3481;
const base = `http://127.0.0.1:${port}`;
await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(port, '127.0.0.1', () => probe.close(resolve));
});

// Create a synthetic 16:9 quad-color source image (left red, right green) so Program pixels verify exact crop & morph.
const mediaDir = path.join(dir, 'media', 'backgrounds');
await fs.mkdir(mediaDir, { recursive: true });
execFileSync(ffmpeg, [
  '-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'color=c=0xd92626:s=640x360,drawbox=x=320:y=0:w=320:h=360:color=0x22b84c:t=fill:replace=1',
  '-frames:v', '1',
  path.join(mediaDir, 'rode-a-quad.png'),
]);

let browser, page, server, logs = '';
const errors = [], checks = [];
async function until(fn, label, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const result = await fn();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw new Error(`Timed out: ${label}`);
}

try {
  server = spawn(process.execPath, ['backend/dist/server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', LUMEN_DATA_DIR: dir, LUMEN_RENDERER_URL: base },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', chunk => { logs += chunk; });
  server.stderr.on('data', chunk => { logs += chunk; });
  await until(() => fetch(`${base}/api/studio`).then(r => r.ok).catch(() => false), 'station starts', 30000);

  browser = await chromium.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const request = context.request;
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);

  const get = async () => (await request.get(`${base}/api/studio`)).json();
  const save = async mutate => {
    const state = await get();
    mutate(state);
    const result = await request.put(`${base}/api/studio`, { data: state });
    assert.equal(result.status(), 200, await result.text());
    return result.json();
  };
  const command = async cmd => {
    const state = await get();
    const result = await request.post(`${base}/api/studio/command`, { data: { revision: state.revision, command: cmd } });
    assert.equal(result.status(), 200, await result.text());
    return result.json();
  };

  const layer = (id, patch = {}) => ({
    id, name: id, kind: 'source', sourceId: 'rode_a', visible: true, locked: false,
    x: 0, y: 0, width: 100, height: 100, opacity: 1, fit: 'cover', text: '',
    color: '#ffffff', background: '#00000000', fontSize: 48, fontWeight: 500, align: 'center', radius: 0,
    ...patch,
  });

  await save(state => {
    state.sources.push({
      id: 'rode_a', name: 'Rode A', kind: 'image', url: 'media/backgrounds/rode-a-quad.png',
      loop: false, audio: { muted: true, volume: 1, mode: 'follow', delayMs: 0 },
    });
    state.scenes = [
      { id: 'scene_full', name: 'Rode A Full', background: '#0c1018', layers: [layer('rode_full')] },
      {
        id: 'scene_split', name: 'Rode A + Scripture', background: '#18366e',
        layers: [
          layer('rode_split', { x: 4, y: 8, width: 42, height: 84, radius: 18 }),
          layer('scripture_card', {
            kind: 'shape', sourceId: undefined, x: 52, y: 12, width: 44, height: 76,
            background: '#111622', radius: 16,
          }),
        ],
      },
    ];
    state.previewSceneId = 'scene_split';
  });

  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));

  // 1. Test Inspector Figma-style Crop & Frame controls + Canvas Crop Mode
  await page.goto(`${base}/studio`);
  await page.getByRole('heading', { name: 'Production Studio' }).waitFor();
  const inspector = page.getByRole('complementary', { name: 'Design inspector' });
  if (!await inspector.isVisible()) await page.getByRole('button', { name: 'Show inspector', exact: true }).click();

  await page.locator('.scene-card[data-scene-id="scene_split"]').click();
  await page.locator('.layer-row[data-layer-id="rode_split"]').click();
  await page.getByRole('button', { name: 'Frame ratio 4:5', exact: true }).click();
  await until(async () => {
    const l = (await get()).scenes.find(s => s.id === 'scene_split').layers.find(i => i.id === 'rode_split');
    return Math.abs((l.width * 19.2) / (l.height * 10.8) - 4 / 5) < 0.02;
  }, '4:5 ratio preset saves');

  await page.getByRole('button', { name: 'Focus center left', exact: true }).click();
  await until(async () => {
    const l = (await get()).scenes.find(s => s.id === 'scene_split').layers.find(i => i.id === 'rode_split');
    return l.mediaFrame?.x === 0 && l.mediaFrame?.y === 0.5;
  }, '9-point focus anchor saves');

  await page.getByRole('button', { name: 'Oval mask', exact: true }).click();
  await until(async () => {
    const l = (await get()).scenes.find(s => s.id === 'scene_split').layers.find(i => i.id === 'rode_split');
    return l.crop?.shape === 'ellipse';
  }, 'oval mask saves');

  const cropLeftInput = page.getByLabel('Crop left', { exact: true });
  await cropLeftInput.fill('10');
  await cropLeftInput.press('Tab');
  await until(async () => {
    const l = (await get()).scenes.find(s => s.id === 'scene_split').layers.find(i => i.id === 'rode_split');
    return l.crop?.left === 10;
  }, 'edge crop input saves');

  // Verify zero inspector overflow at standard laptop viewports
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 1366, height: 768 }]) {
    await page.setViewportSize(viewport);
    const overflow = await inspector.evaluate(node => {
      const body = node.querySelector('.inspector-body');
      return body.scrollWidth - body.clientWidth;
    });
    assert.ok(overflow <= 1, `Inspector must not horizontally overflow at ${viewport.width}x${viewport.height} (overflow=${overflow})`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  checks.push('Figma-style Crop & Frame inspector controls save and fit cleanly');

  // Enter on-canvas Crop Mode via double-click and drag right crop handle
  await page.getByRole('button', { name: 'Reset crop and framing', exact: true }).click();
  await until(async () => {
    const l = (await get()).scenes.find(s => s.id === 'scene_split').layers.find(i => i.id === 'rode_split');
    return !l.crop && !l.mediaFrame;
  }, 'reset crop & framing clears values');

  const hitbox = page.locator('.layer-hitbox[data-layer-id="rode_split"]');
  await hitbox.dblclick();
  await page.locator('[data-crop-mode]').waitFor();
  const eastHandle = page.locator('[data-crop-handle="e"]');
  const handleBox = await eastHandle.boundingBox();
  assert.ok(handleBox, 'east crop handle visible');
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x - 45, handleBox.y + handleBox.height / 2, { steps: 6 });
  await page.mouse.up();
  await until(async () => {
    const l = (await get()).scenes.find(s => s.id === 'scene_split').layers.find(i => i.id === 'rode_split');
    return (l.crop?.right ?? 0) > 5;
  }, 'dragging right crop handle updates crop.right');
  await page.keyboard.press('Escape');
  await until(async () => (await page.locator('[data-crop-mode]').count()) === 0, 'Escape exits crop mode');
  checks.push('on-canvas double-click Crop Mode, edge handle drag, and Escape exit');

  // Verify Crop & Frame works on non-media layers too (shapes/text/channels)
  await page.locator('.layer-row[data-layer-id="scripture_card"]').click();
  await page.locator('.layer-hitbox[data-layer-id="scripture_card"]').dblclick();
  await page.locator('[data-crop-mode]').waitFor();
  const shapeRight = page.locator('[data-crop-handle="e"]');
  const shapeBox = await shapeRight.boundingBox();
  assert.ok(shapeBox, 'shape layer crop handle visible');
  await page.mouse.move(shapeBox.x + shapeBox.width / 2, shapeBox.y + shapeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(shapeBox.x - 35, shapeBox.y + shapeBox.height / 2, { steps: 5 });
  await page.mouse.up();
  await until(async () => {
    const l = (await get()).scenes.find(s => s.id === 'scene_split').layers.find(i => i.id === 'scripture_card');
    return (l.crop?.right ?? 0) > 3;
  }, 'non-media shape layer edge crop saves');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Reset crop and framing', exact: true }).click();
  await until(async () => !(await get()).scenes.find(s => s.id === 'scene_split').layers.find(i => i.id === 'scripture_card').crop, 'shape crop resets');
  checks.push('Crop & Frame works on shapes/text/channel layers as well as media sources');

  // Restore clean left portrait placement (left edge red side of Rode A visible in left frame, blue bg on right)
  await save(state => {
    const l = state.scenes.find(s => s.id === 'scene_split').layers.find(i => i.id === 'rode_split');
    l.x = 4; l.y = 8; l.width = 40; l.height = 84; l.radius = 20; l.fit = 'cover';
    l.crop = { top: 0, right: 0, bottom: 0, left: 0, shape: 'rect' };
    l.mediaFrame = { x: 0, y: 0.5, zoom: 1 }; // show red left half of Rode A inside left portrait frame
    state.previewSceneId = 'scene_split';
  });

  // 2. Start engine, take Scene A (full screen) live, verify morph indicator, then Fade to Scene B and inspect live Program pixels!
  await command({ type: 'take', sceneId: 'scene_full' });
  await save(state => { state.previewSceneId = 'scene_split'; });
  assert.equal((await request.post(`${base}/api/studio/engine/start`)).status(), 200);

  const fadeButton = page.locator('.transition-button.fade-button');
  await until(async () => (await fadeButton.getAttribute('data-morph-ready')) === 'true', 'Fade button indicates morph ready for shared source');

  const video = page.locator('.program-panel video').first();
  const samplePixels = () => video.evaluate(v => {
    if (v.readyState < 2) return null;
    const c = document.createElement('canvas');
    c.width = 320; c.height = 180;
    const ctx = c.getContext('2d');
    ctx.drawImage(v, 0, 0, 320, 180);
    const at = (x, y) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3);
    // (45, 90) = left camera area (x=14%); (154, 90) = center-right gap (x=48%);
    // (220, 90) = x=68.75% (covered by Rode A until mid-morph, then scripture card);
    // (306, 90) = x=95.6% (green in full screen, revealed to Scene B blue early in morph!).
    return {
      left: at(45, 90),
      midRight: at(154, 90),
      midSweep: at(220, 90),
      farRight: at(306, 90),
      topEdge: at(45, 4),
    };
  });

  // Wait for Scene A (full screen Rode A: red on left, green on right)
  await until(async () => {
    const px = await samplePixels();
    return px && px.left[0] > 160 && px.left[1] < 80 && px.farRight[1] > 130 && px.farRight[0] < 80;
  }, 'Scene A full-screen Rode A renders in Program', 30000);
  checks.push('Scene A full-screen source renders in Program');

  // Trigger a 1200ms Fade (morph) from Scene A -> Scene B and sample mid-flight + final frames!
  const durationInput = page.getByLabel('Fade duration', { exact: true });
  await durationInput.fill('1200');
  await durationInput.press('Tab');
  await fadeButton.click();

  // Sample continuously during morph: left camera area must stay vibrant red (no dip to black / no fade-out)
  // AND at least one intermediate frame must show farRight already past Rode A's right edge while midSweep is still green!
  let sawIntermediate = false;
  let minLeftRed = 255;
  const morphStart = Date.now();
  while (Date.now() - morphStart < 2500) {
    const px = await samplePixels();
    if (px) {
      minLeftRed = Math.min(minLeftRed, px.left[0]);
      if (px.farRight[1] < 90 && px.midSweep[1] > 120) sawIntermediate = true;
      if (px.topEdge[2] > 70 && px.topEdge[0] < 70 && px.left[0] > 150 && px.midRight[2] > 70 && px.midRight[0] < 70 && px.midSweep[1] < 60) {
        break;
      }
    }
    await new Promise(r => setTimeout(r, 30));
  }
  const finalPx = await until(async () => {
    const px = await samplePixels();
    return px && px.left[0] > 150 && px.left[1] < 80 && px.midRight[2] > 70 && px.midRight[0] < 70 && px.topEdge[2] > 70 ? px : null;
  }, 'Scene B portrait masked Rode A settles cleanly in Program');
  assert.ok(minLeftRed > 130, `Morphed shared source must stay continuously visible without dipping to black (minLeftRed=${minLeftRed})`);
  assert.ok(sawIntermediate, 'Program video must render genuine intermediate morphed geometry (far right uncovers before center-right)');
  assert.ok(finalPx.left[0] > 150 && finalPx.midRight[2] > 70, 'Scene B keeps Rode A framed on left and reveals blue background in split gap');
  checks.push(`Live Program morph kept shared Rode A continuous (minLeftRed=${minLeftRed}, intermediate=${sawIntermediate}) and settled in portrait mask`);

  // 3. Test Settings -> Data & defaults toggle for Morph shared sources on Fade
  await page.goto(`${base}/settings?section=data`);
  const morphSwitch = page.getByRole('switch', { name: 'Morph shared sources on Fade' });
  await morphSwitch.waitFor();
  assert.equal(await morphSwitch.getAttribute('aria-checked'), 'true', 'Morph toggle defaults to On');
  await morphSwitch.click();
  await until(async () => (await get()).morphOnFade === false, 'Morph toggle persists Off');
  assert.equal(await morphSwitch.getAttribute('aria-checked'), 'false');

  await page.reload();
  const reloadedSwitch = page.getByRole('switch', { name: 'Morph shared sources on Fade' });
  await reloadedSwitch.waitFor();
  assert.equal(await reloadedSwitch.getAttribute('aria-checked'), 'false', 'Morph Off persists across reload');

  await page.goto(`${base}/studio`);
  await page.getByRole('heading', { name: 'Production Studio' }).waitFor();
  await until(async () => (await page.locator('.transition-button.fade-button').getAttribute('data-morph-ready')) === null, 'Fade button omits morph cue when setting is Off');
  checks.push('Settings -> Data & defaults morph toggle persists and updates Studio Fade indicator');

  // 4. Test Scene Templates gallery (categories, search, hover/example toggle, smart source binding, blank scene, zero Program impact)
  const programBeforeTemplates = (await get()).program;
  await page.getByRole('button', { name: 'New scene', exact: true }).click();
  const tplDialog = page.getByRole('dialog');
  await tplDialog.waitFor();
  await tplDialog.getByRole('tab', { name: /Picture-in-Picture/ }).click();
  assert.ok((await tplDialog.locator('.tpl-card').count()) >= 4, 'PiP category filters templates');
  await tplDialog.getByRole('tab', { name: /^All/ }).click();
  await tplDialog.getByLabel('Filter scene templates', { exact: true }).fill('oval');
  await until(async () => (await tplDialog.locator('.tpl-card').count()) === 1, 'Search narrows to Oval PiP template');
  await tplDialog.getByLabel('Clear template search', { exact: true }).click();
  await tplDialog.getByRole('button', { name: 'Example', exact: true }).click();
  assert.ok((await tplDialog.locator('.tpl-preview.is-example-forced').count()) > 0, 'Example toggle reveals filled production previews');
  await tplDialog.locator('.tpl-card[data-template-id="split-camera-scripture"]').click();
  await tplDialog.getByLabel('New scene name', { exact: true }).fill('Template Split Demo');
  await tplDialog.getByRole('button', { name: 'Create scene', exact: true }).click();
  await tplDialog.waitFor({ state: 'hidden' });
  const afterTemplate = await until(async () => {
    const state = await get();
    return state.scenes.find(s => s.name === 'Template Split Demo') ? state : null;
  }, 'Template scene saves and selects in Preview');
  const createdScene = afterTemplate.scenes.find(s => s.name === 'Template Split Demo');
  assert.equal(afterTemplate.previewSceneId, createdScene.id);
  assert.ok(createdScene.layers.some(l => l.sourceId === 'rode_a'), 'Template auto-bound existing Rode A source');
  assert.deepEqual(afterTemplate.program, programBeforeTemplates, 'Creating a template scene never alters Program');
  checks.push('Scene Templates gallery filters, previews, auto-binds sources, and leaves Program untouched');

  assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join('; ')}`);
  console.log('PASS studio-morph-crop-browser:', checks.join(' | '));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) {
    server.kill('SIGTERM');
    await new Promise(resolve => server.once('exit', resolve));
  }
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  if (errors.length) console.error('Server logs:\n', logs);
}
