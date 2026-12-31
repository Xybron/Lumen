// A station of its own with a few scenes, slides, a video, a song and a countdown, and a browser to look at it, for the
// suites about workflows. Arguments of a suite pick cases by their name. No operator data is used.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpeg from 'ffmpeg-static';
import { chromium } from 'playwright-core';
import { defaultTimerConfig } from '../../shared/timers.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), wanted = process.argv.slice(2);
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function until(check, label, timeout = 6000) { let last; for (const end = Date.now() + timeout; ; await sleep(25)) { try { last = await check(); if (last) return last; } catch (error) { last = error; } if (Date.now() > end) throw Error(`Timed out: ${label}${last instanceof Error ? ` (${last.message.split('\n')[0]})` : ''}`); } }

/** `run` gets the station and calls its `test` for every case. */
export async function workflowStation(name, run) {
  const directory = await testTempDir(`lumen-workflow-${name}-`), port = await new Promise(resolve => { const probe = net.createServer(); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  const base = `http://127.0.0.1:${port}`, errors = [], failed = []; let server, browser, cases = 0;
  await fs.mkdir(path.join(directory, 'media/backgrounds'), { recursive: true }); await fs.mkdir(path.join(directory, 'media/music'), { recursive: true });
  const make = (...options) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...options]);
  make('-f', 'lavfi', '-i', 'color=c=green:size=320x180:rate=10:d=20', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(directory, 'media/backgrounds/film.mp4')); make('-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:d=60', path.join(directory, 'media/music/Prelude.wav'));
  const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LUMEN_|VPS_|MEDIA_ENGINE_|SUPABASE_|POWERSYNC_|VITE_|NODE_OPTIONS$|NODE_PATH$|ELECTRON_RUN_AS_NODE$)/i.test(name)));
  async function start() {
    server = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env: { ...environment, HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: directory, LUMEN_RENDERER_URL: base }, stdio: 'ignore' });
    await until(async () => (await fetch(`${base}/api/studio`)).ok, 'the station', 30000);
  }
  async function stop(signal = 'SIGTERM') { if (!server || server.exitCode !== null || server.signalCode !== null) return; const exited = new Promise(resolve => server.once('exit', resolve)); server.kill(signal); await exited; }

  try {
    await start(); browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
    async function signIn(options = {}, username = 'admin', password = 'admin') {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options }); context.setDefaultTimeout(5000);
      await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
      assert.equal((await context.request.post(`${base}/api/auth/login`, { data: { username, password } })).status(), 200);
      return context;
    }
    const desk = await signIn(), { request } = desk;
    async function call(method, url, data) { const answer = await request.fetch(base + url, { method, ...(data && { data }) }), text = await answer.text(); assert.ok(answer.ok(), `${method} ${url}: ${answer.status()} ${text}`); return text && JSON.parse(text); }
    async function change(url, edit) { const now = await call('GET', url); edit(now); await call('PUT', url, now); }

    const slide = (id, title) => ({ id, type: 'text', title, body: title, durationMs: 5000, background: { kind: 'color', color: '#335577', overlayOpacity: 0 } });
    await change('/api/content', content => {
      content.channels.push({ id: 'news', name: 'News', kind: 'presentation', playlistId: 'news', defaultMode: 'manual' }, { id: 'clock', name: 'Service countdown', kind: 'timer', playlistId: 'clock', defaultMode: 'manual', timer: { ...defaultTimerConfig(), durationMs: 600_000 } });
      content.playlists.push({ id: 'news', name: 'News', items: [slide('week', 'This week'), slide('youth', 'Youth night')] }, { id: 'clock', name: 'Service countdown', items: [] });
      content.music = { ...content.music, mode: 'loop', volume: .5, current: 'music/Prelude.wav', queue: ['music/Prelude.wav'], fadeInMs: 0, fadeOutMs: 300 };
    });
    const audio = { volume: 1, muted: false, mode: 'follow', delayMs: 0 }, scene = (id, name, layers = []) => ({ id, name, background: '#223344', layers });
    const film = { id: 'l', name: 'Film', kind: 'source', sourceId: 'film', visible: true, locked: false, x: 0, y: 0, width: 100, height: 100, opacity: 1, fit: 'cover', text: '', color: '#ffffff', background: '#00000000', fontSize: 48, fontWeight: 500, align: 'center', radius: 0 };
    await change('/api/studio', state => {
      state.sources.push({ id: 'film', name: 'Church film', kind: 'video', url: 'media/backgrounds/film.mp4', loop: false, audio });
      state.scenes = [scene('empty', 'Empty'), scene('welcome', 'Welcome'), scene('worship', 'Worship'), scene('film', 'Church film', [film])]; state.outputs = [{ ...state.outputs[0], id: 'stage', name: 'Stage screen' }]; state.previewSceneId = 'empty';
    });
    const take = async sceneId => call('POST', '/api/studio/command', { revision: (await call('GET', '/api/studio')).revision, command: { type: 'take', sceneId, transition: 'cut' } }); await take('empty');

    const news = () => call('GET', '/api/workflows');
    const station = { base, desk, signIn, call, change, take, program: async () => (await call('GET', '/api/studio')).program?.id, news, saved: async id => (await news()).workflows.find(workflow => workflow.id === id), start, stop,
      /** Cards in a row, 340 apart: `welcome`, `worship@stage` for another screen, `news/week` for a slide, or `music`. Lines: `start a now`. */
      async make(name, cards, ...lines) {
        const place = ([id, text], index) => {
          const [what, screen] = text.split('@'), [channelId, itemId] = what.split('/'), at = { id, x: 340 * (index + 1), y: 0 };
          return what === 'music' ? { ...at, kind: 'music', does: 'fade-out' } : { ...at, kind: 'show', shows: itemId ? { type: 'slide', channelId, itemId } : { type: 'scene', sceneId: what }, outputId: screen ?? null };
        };
        return (await call('POST', '/api/workflows', { name, cards: [{ id: 'start', kind: 'start', x: 0, y: 50 }, ...Object.entries(cards).map(place)],
          lines: lines.map(line => { const [from, to, when] = line.split(' '); return { id: `${from}-${to}`, from, to, when: /^\d+$/.test(when) ? Number(when) : when }; }) })).workflow.id;
      },
      async open(where, context = desk) { const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message)); await page.goto(base + where); return Object.assign(page, { strip: page.locator('.workflow-strip'), tab: page.locator('.dock-utility[aria-label="Open Workflows"]') }); },
      async test(name, check) {
        if (wanted.length && !wanted.some(word => name.includes(word))) return;
        const begun = Date.now(); cases++;
        try { await check(); console.log(`ok   ${name} (${Date.now() - begun} ms)`); }
        catch (error) {
          failed.push(name); console.log(`FAIL ${name} (${Date.now() - begun} ms)\n     ${error.message.split('\n').slice(0, 12).join('\n     ')}`);
          for (const [index, page] of browser.contexts().flatMap(context => context.pages()).entries()) if (process.env.ARTIFACT_DIR) await page.screenshot({ path: path.join(process.env.ARTIFACT_DIR, `${name.split(/[ :,]/).slice(0, 4).join('-')}-${index + 1}.png`) }).catch(() => {});
        }
        const { run } = await news(); if (run && run.state !== 'done') await call('POST', '/api/workflows/run', { type: 'stop', run: run.id });
        for (const context of browser.contexts()) { for (const page of context.pages()) await page.close(); if (context !== desk) await context.close(); }
      } };
    await run(station);
    assert.deepEqual(errors, [], 'no error in any window'); assert.equal(failed.length, 0, `${failed.length} of ${cases} cases failed: ${failed.join(' · ')}`);
    console.log(JSON.stringify({ result: 'PASS', cases }));
  } finally { await browser?.close(); await stop(); await fs.rm(directory, { recursive: true, force: true }).catch(() => {}); }
}
