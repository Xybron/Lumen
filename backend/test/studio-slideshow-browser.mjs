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
const dir = await testTempDir('lumen-slideshow-browser-');
const screenshotDir = process.env.LUMEN_SCREENSHOT_DIR || '';
const port = 3483;
const base = `http://127.0.0.1:${port}`;
await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(port, '127.0.0.1', () => probe.close(resolve));
});

// Create two distinct synthetic images:
// 1. 16:9 warm amber sanctuary-like slide
// 2. 1:1 royal-blue square flyer (tests smart blurred-backdrop mode)
const mediaDir = path.join(dir, 'media', 'backgrounds');
await fs.mkdir(mediaDir, { recursive: true });
execFileSync(ffmpeg, [
  '-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'color=c=0xd97724:s=640x360',
  '-frames:v', '1',
  path.join(mediaDir, 'slide-amber-16x9.png'),
]);
execFileSync(ffmpeg, [
  '-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'color=c=0x1e64e8:s=480x480,drawbox=x=40:y=40:w=400:h=400:color=0x38bdf8:t=fill:replace=1',
  '-frames:v', '1',
  path.join(mediaDir, 'flyer-blue-square.png'),
]);

let browser, page, server, logs = '';
const errors = [], checks = [];
async function until(fn, label, timeout = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const result = await fn();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 75));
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 980 } });
  const request = context.request;
  assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);

  const getStudio = async () => (await request.get(`${base}/api/studio`)).json();

  page = await context.newPage();
  page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });

  await page.goto(`${base}/studio`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Add production source' }).waitFor({ timeout: 15000 });

  // 1. Create a dynamic Image Slideshow source through SourceDialog
  await page.getByRole('button', { name: 'Add production source' }).click();
  await page.getByRole('button', { name: 'Image slideshow' }).click();
  const editor = page.getByTestId('slideshow-source-editor');
  await editor.waitFor({ timeout: 10000 });

  // Select both images from the Media Library grid
  const amberBtn = editor.locator('.ss-asset', { hasText: /slide-amber/i }).first();
  const blueBtn = editor.locator('.ss-asset', { hasText: /flyer-blue/i }).first();
  await amberBtn.waitFor({ timeout: 10000 });
  await amberBtn.click();
  await blueBtn.click();

  // Verify order badges and slide reel count
  assert.equal(await editor.locator('.ss-slide-row').count(), 2);

  // Select slide 1 and enter an optional Netflix-style caption
  await editor.locator('.ss-slide-row').first().click();
  await editor.getByLabel('Slide caption eyebrow').fill('WELCOME HOME');
  await editor.getByLabel('Slide caption title').fill('Sunday Worship Service');
  await editor.getByLabel('Slide caption subtitle').fill('Coffee open in the foyer');

  // Set faster demo timing (4s slide, 0.5s crossfade) so live transition tests fast
  const durInput = editor.getByLabel('Slide duration seconds');
  await durInput.fill('4');
  await durInput.dispatchEvent('change');
  const fadeInput = editor.getByLabel('Crossfade duration seconds');
  await fadeInput.fill('0.5');
  await fadeInput.dispatchEvent('change');

  // Wait briefly for live canvas preview inside SourceDialog to paint
  await page.waitForTimeout(350);
  if (screenshotDir) {
    await fs.mkdir(screenshotDir, { recursive: true });
    await page.screenshot({ path: path.join(screenshotDir, 'slideshow-dialog.png') });
  }

  await page.getByRole('button', { name: 'Add to Studio' }).click();
  await editor.waitFor({ state: 'hidden', timeout: 10000 });

  const afterCreate = await getStudio();
  const createdSource = afterCreate.sources.find(s => s.kind === 'slideshow');
  assert.ok(createdSource, 'slideshow source saved to station');
  assert.equal(createdSource.slideshow?.slides.length, 2);
  assert.equal(createdSource.slideshow?.slides[0].eyebrow, 'WELCOME HOME');
  assert.equal(createdSource.slideshow?.slides[0].title, 'Sunday Worship Service');
  assert.equal(createdSource.slideshow?.durationMs, 4000);
  assert.equal(createdSource.slideshow?.transitionMs, 500);
  // Slideshow must NOT appear in Audio mixer
  assert.equal(await page.locator('[data-testid="audio-mixer-source"]', { hasText: createdSource.name }).count(), 0);
  checks.push('SourceDialog creates dynamic Image Slideshow with captions and keeps Audio mixer clean');

  // 2. Select the newly placed Slideshow layer and verify Inspector Slideshow panel controls
  await page.locator('.layer-row', { hasText: createdSource.name }).first().click();
  const panel = page.getByTestId('layer-slideshow-panel');
  await panel.waitFor({ timeout: 10000 });
  await panel.getByRole('button', { name: 'Strong' }).click();
  await until(async () => {
    const s = await getStudio();
    return s.sources.find(item => item.id === createdSource.id)?.slideshow?.scrim === 'strong';
  }, 'scrim updated to strong');
  await panel.getByRole('button', { name: 'Subtle', exact: true }).first().click();
  checks.push('Figma-style Inspector Slideshow panel saves scrim and live settings');

  // 3. Open Scene Templates -> Service & Timers and verify all 4 new Slideshow presets
  await page.getByRole('button', { name: 'Add scene' }).click();
  const tplDialog = page.locator('.scene-template-dialog');
  await tplDialog.waitFor({ timeout: 10000 });
  await tplDialog.getByRole('tab', { name: /Service & Timers/i }).click();
  await tplDialog.locator('[data-template-id="service-idle-slideshow"]').waitFor({ timeout: 5000 });
  await tplDialog.locator('[data-template-id="service-preservice-idle-timer"]').waitFor({ timeout: 5000 });
  await tplDialog.locator('[data-template-id="service-hero-slideshow-countdown"]').waitFor({ timeout: 5000 });
  await tplDialog.locator('[data-template-id="service-slideshow-split-timer"]').waitFor({ timeout: 5000 });

  // Preview filled example mode & capture screenshot
  await tplDialog.getByRole('button', { name: 'Example' }).click();
  await tplDialog.locator('[data-template-id="service-preservice-idle-timer"]').click();
  await page.waitForTimeout(250);
  if (screenshotDir) {
    await page.screenshot({ path: path.join(screenshotDir, 'slideshow-templates.png') });
  }
  // Verify auto-bound to our slideshow source!
  const bindingSelect = tplDialog.getByLabel('Image slideshow source');
  assert.equal(await bindingSelect.inputValue(), `src:${createdSource.id}`);

  await tplDialog.getByRole('button', { name: /Create scene/i }).click();
  await tplDialog.waitFor({ state: 'hidden', timeout: 10000 });
  checks.push('Scene Templates displays 4 pre-service slideshow presets and auto-binds slideshow source');

  // 4. Start Studio engine, Cut to Program, verify live WebRTC Program renders slide 1 amber, then steps to slide 2 blue!
  await page.getByRole('button', { name: /Start engine/i }).click();
  await until(async () => (await (await request.get(`${base}/api/studio/status`)).json()).state === 'running', 'engine running', 30000);

  await page.getByRole('button', { name: 'Cut', exact: true }).click();
  await page.locator('.program-badge').waitFor({ timeout: 25000 });

  const sampleProgramPixel = async (nx, ny) => page.evaluate(([x, y]) => {
    const video = document.querySelector('.program-panel video');
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(video, 0, 0);
    const d = ctx.getImageData(Math.floor(c.width * x), Math.floor(c.height * y), 1, 1).data;
    return { r: d[0], g: d[1], b: d[2] };
  }, [nx, ny]);

  // Wait for Slide 1 warm amber pixels (upper center, clear of bottom scrim/caption)
  const slide1Pixel = await until(async () => {
    const px = await sampleProgramPixel(0.5, 0.28);
    return px && px.r > 150 && px.r > px.b + 70 ? px : null;
  }, 'Slide 1 warm amber renders live in Program', 15000);

  // Pause and manually step to Slide 2 (square blue flyer) via Sources Next button!
  await page.getByRole('button', { name: new RegExp(`Pause ${createdSource.name}`) }).click();
  await page.getByRole('button', { name: new RegExp(`Next slide for ${createdSource.name}`) }).click();

  // Wait for smooth crossfade into Slide 2 crisp blue square flyer in the center!
  const slide2Center = await until(async () => {
    const px = await sampleProgramPixel(0.5, 0.45);
    return px && px.b > 150 && px.b > px.r + 60 ? px : null;
  }, 'Slide 2 blue square flyer crossfades live in Program even while paused', 15000);

  // Also sample outer left edge to verify blurred ambient backdrop (not flat black pillar!)
  const slide2Edge = await sampleProgramPixel(0.06, 0.25);
  assert.ok(slide2Edge && slide2Edge.b > 25, `blurred backdrop fills pillar edge instead of pure black (got ${JSON.stringify(slide2Edge)})`);

  if (screenshotDir) {
    await page.screenshot({ path: path.join(screenshotDir, 'slideshow-studio.png') });
  }

  checks.push(`Live WebRTC Program rendered Slide 1 amber (${slide1Pixel.r},${slide1Pixel.g},${slide1Pixel.b}), crossfaded to Slide 2 blue flyer (${slide2Center.r},${slide2Center.g},${slide2Center.b}) with blurred backdrop edge (${slide2Edge.r},${slide2Edge.g},${slide2Edge.b})`);

  assert.deepEqual(errors, [], `Unexpected browser errors:\n${errors.join('\n')}`);
  console.log(`PASS studio-slideshow-browser: ${checks.join(' | ')}`);
} catch (error) {
  console.error('FAIL studio-slideshow-browser:', error);
  if (logs) console.error('Server logs:\n', logs.slice(-2500));
  process.exitCode = 1;
} finally {
  if (page) await page.close().catch(() => {});
  if (browser) await browser.close().catch(() => {});
  if (server) {
    server.kill('SIGTERM');
    await new Promise(resolve => server.once('exit', resolve));
  }
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}
