// Disposable station and simulated broadcast responses. No stream or recording
// is started, and no operator accounts, credentials or station files are used.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { testTempDir } from '../../scripts/test-temp.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = await testTempDir('lumen-broadcast-consent-');
const port = await new Promise(resolve => { const socket = net.createServer(); socket.listen(0, '127.0.0.1', () => { const p = socket.address().port; socket.close(() => resolve(p)); }); });
const base = `http://127.0.0.1:${port}`;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|ASSEMBLYAI_|OPENAI_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(key)));
let server, browser, page, logs = '';
const errors = [], starts = [], stops = [], saves = [];
const snapshot = { config: { profile: '720p', recordOnStart: true, destinations: ['youtube', 'facebook', 'instagram'].map(id => ({ id, enabled: id === 'youtube', configured: true, hasKey: true })), watch: { enabled: false, configured: false } }, session: null,
  preflight: { ready: true, estimatedUploadKbps: 3000, checks: [{ id: 'program', ok: true, message: 'Program is ready.' }] }, production: { engineState: 'offline', programName: 'Main', mainAudioName: 'Main audio', masterMuted: false, recording: null } };
const recording = () => ({ id: 'isolated-recording', name: 'Rehearsal recording', status: 'recording', createdAt: new Date().toISOString(), durationMs: 12000, bytes: 12000 });
async function until(fn, label, timeout = 15000) { const end = Date.now() + timeout; while (Date.now() < end) { try { if (await fn()) return; } catch {} await new Promise(r => setTimeout(r, 90)); } throw Error(`Timed out: ${label}`); }
async function json(response) { assert(response.ok(), await response.text()); return response.json(); }
const panel = () => page.getByRole('dialog', { name: 'Go Live', exact: true }).locator('.broadcast-panel');
const button = name => panel().getByRole('button', { name, exact: true });
async function open() { await page.getByRole('button', { name: 'Open Go Live controls', exact: true }).click(); await panel().waitFor(); }
async function close() { await button('Close Go Live controls').click(); await panel().waitFor({ state: 'hidden' }); }
async function review() { await button('Review stream').click(); await panel().getByRole('heading', { name: 'Ready to go live?', exact: true }).waitFor(); }
async function bounds(label) {
  await page.waitForTimeout(180);
  const box = await panel().evaluate(el => { const r = el.getBoundingClientRect(), d = document.querySelector('[aria-label="Channel toolbar"]')?.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: innerWidth, height: innerHeight, overflow: el.scrollWidth - el.clientWidth, overlap: d ? Math.max(0, Math.min(r.right, d.right) - Math.max(r.left, d.left)) * Math.max(0, Math.min(r.bottom, d.bottom) - Math.max(r.top, d.top)) : 0 }; });
  assert(box.x >= -1 && box.y >= -1 && box.right <= box.width + 1 && box.bottom <= box.height + 1 && box.overflow <= 2 && box.overlap <= 1, `${label}: ${JSON.stringify(box)}`);
  const actions = panel().locator('.broadcast-panel-footer button');
  for (let i = 0; i < await actions.count(); i++) assert(await actions.nth(i).evaluate(el => { const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.x+r.width/2, r.y+r.height/2); return r.y >= 0 && r.bottom <= innerHeight && (hit === el || el.contains(hit)); }), `${label}: footer action reachable`);
}
try {
  server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...env, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: dir, LUMEN_RENDERER_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', b => logs += b);
  await until(async () => (await fetch(`${base}/api/workspace`)).ok, 'station ready');
  browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1512, height: 982 } }); context.setDefaultTimeout(12000);
  await json(await context.request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } }));
  const productionBefore = await fs.readFile(path.join(dir, 'production.json'));
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith('/api/studio/broadcast')) return route.continue();
    const endpoint = url.pathname.slice('/api/studio/broadcast'.length);
    if (endpoint === '/preflight') return route.fulfill({ json: snapshot.preflight });
    if (endpoint === '/config') { const data = request.postDataJSON(); saves.push(data); snapshot.config.profile = data.profile; }
    if (endpoint === '/start') { const data = request.postDataJSON(); starts.push(data); snapshot.session = { id: `session-${starts.length}`, profile: snapshot.config.profile, state: 'live', startedAt: new Date().toISOString(), chunks: 0, bytes: 0, destinations: [{ id: 'youtube', state: 'live', retries: 0, bytes: 0 }], watch: { id: 'watch', state: 'disabled', retries: 0, bytes: 0 } }; if (data.record && !snapshot.production.recording) snapshot.production.recording = { ...recording(), name: data.title || 'Rehearsal recording' }; }
    if (endpoint === '/stop') { const data = request.postDataJSON(); stops.push(data); snapshot.session.state = 'stopped'; if (data.stopRecording) snapshot.production.recording = null; }
    return route.fulfill({ json: snapshot });
  });
  page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
  await page.goto(base); await open();
  await panel().getByRole('radio', { name: 'Stream only', exact: true }).waitFor();
  assert(await panel().getByRole('radio', { name: 'Stream only', exact: true }).isChecked(), 'Legacy recording default is ignored');
  assert.equal(await panel().getByText('Station defaults', { exact: true }).count(), 0);
  await panel().getByRole('radio', { name: 'Stream and record', exact: true }).check();
  await close(); await open();
  assert(await panel().getByRole('radio', { name: 'Stream only', exact: true }).isChecked(), 'Reopening clears recording consent');
  await panel().getByLabel('Stream quality', { exact: true }).selectOption('1080p');
  await button('Save setup').click(); await until(() => saves.length === 1, 'setup saved');
  assert.equal(Object.hasOwn(saves[0], 'recordOnStart'), false, 'Setup never persists recording consent');
  assert(await panel().getByRole('radio', { name: 'Stream only', exact: true }).isChecked());
  const selectStyle = await panel().getByLabel('Stream quality', { exact: true }).evaluate(el => { const s = getComputedStyle(el); return { appearance: s.appearance, inset: s.backgroundPosition, space: parseFloat(s.paddingInlineEnd) }; });
  assert.equal(selectStyle.appearance, 'none'); assert(selectStyle.space >= 36); assert.match(selectStyle.inset, /12px/);
  for (const [width,height] of [[1512,982],[1024,768],[640,450],[390,844],[320,568]]) {
    await page.setViewportSize({width,height}); await bounds(`setup ${width}`);
    await review(); await bounds(`review ${width}`);
    assert.equal(await panel().locator('.broadcast-review-hero img').evaluate(el => el.complete && el.naturalWidth > 0), true);
    await page.screenshot({ path: path.join(dir, `review-${width}.png`) });
    await button('Back').click();
  }
  assert.equal(starts.length, 0, 'Reviewing never starts streaming or recording');
  await page.setViewportSize({width:1512,height:982}); await review();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Ready to go live?', 'Step heading receives focus');
  await page.keyboard.press('Enter'); assert.equal(starts.length, 0, 'Entering review does not focus a destructive or start action');
  await button('Go live without recording').click();
  await button('End stream').waitFor(); assert.deepEqual(starts[0], { record: false });
  await panel().getByRole('heading', { name: 'No local recording', exact: true }).waitFor();
  await button('End stream').click(); assert.equal(await panel().getByRole('radio').count(), 0);
  await button('End stream only').click(); await until(() => stops.length === 1, 'stream ended'); assert.equal(stops[0].stopRecording, false);
  await panel().getByRole('radio', { name: 'Stream and record', exact: true }).check();
  await review(); await panel().getByLabel('Service recording name', { exact: true }).fill('Sunday rehearsal');
  await button('Go live & record').click(); await button('End stream').waitFor();
  assert.deepEqual(starts[1], { record: true, title: 'Sunday rehearsal' });
  await button('End stream').click(); assert(await panel().getByRole('radio', { name: 'Keep recording when ending stream', exact: true }).isChecked());
  await button('End stream only').click(); await until(() => stops.length === 2, 'keep-recording stop');
  await panel().getByRole('heading', { name: 'A recording is already running', exact: true }).waitFor();
  await review(); await panel().getByRole('heading', { name: 'Your current recording will continue', exact: true }).waitFor();
  assert.equal(await panel().getByLabel('Service recording name', { exact: true }).count(), 0);
  await button('Go live · keep recording').click(); await button('End stream').waitFor();
  assert.deepEqual(starts[2], { record: false }, 'An existing recording never starts a second one');
  assert.equal(snapshot.production.recording.name, 'Sunday rehearsal');
  await button('End stream').click(); await panel().getByRole('radio', { name: 'Stop recording when ending stream', exact: true }).check();
  await button('End stream & recording').click(); await until(() => stops.length === 3, 'stop both');
  assert.equal(stops[2].stopRecording, true);
  assert(await panel().getByRole('radio', { name: 'Stream only', exact: true }).isChecked(), 'A subsequent session starts with recording off');
  await close(); snapshot.production.recording = { ...recording(), status: 'finalizing' }; await open();
  await panel().getByRole('heading', { name: 'Recording is finishing', exact: true }).waitFor(); await review();
  await button('Go live without new recording').waitFor(); assert.equal(await panel().getByLabel('Service recording name', { exact: true }).count(), 0);
  await close(); snapshot.production.recording = null; snapshot.preflight.ready = false; snapshot.preflight.checks = [{ id: 'destinations', ok: false, message: 'Enable at least one destination.' }]; await open(); await review();
  assert(await button('Go live without recording').isDisabled(), 'Preflight blockers remain enforced');
  await page.keyboard.press('Escape'); await panel().waitFor({state:'hidden'});
  await until(() => page.getByRole('button', { name:'Open Go Live controls',exact:true }).evaluate(el=>el===document.activeElement), 'Focus returns to Go Live after the closing transition');
  assert.deepEqual(await fs.readFile(path.join(dir,'production.json')), productionBefore);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,dir,checks:['Legacy defaults ignored; choice resets per opening and session','Recording intent matches each start request','Existing and finishing recordings are explicit','End-stream choices preserve or stop recording deliberately','Responsive setup/review, imagery and reachable footers','Shared inset select and keyboard focus','Preflight blockers and production preservation'],errors},null,2));
} catch(error) { if(page) await page.screenshot({path:path.join(dir,'failure.png')}).catch(()=>{}); console.error(error); console.error('Artifacts:',dir); process.exitCode=1; }
finally { await browser?.close().catch(()=>{}); if(server&&!server.killed)server.kill('SIGTERM'); await fs.writeFile(path.join(dir,'server.log'),logs); }
