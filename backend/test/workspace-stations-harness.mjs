// Two disposable local stations for the opt-in team test. Workspace IDs come from the
// caller's real QA memberships; nothing is read from the operator's own station.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpeg from 'ffmpeg-static';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const canonical = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reservePort = () => new Promise((resolve, reject) => {
  const server = net.createServer(); server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(error => error ? reject(error) : resolve(port)); });
});
async function until(fn, label, timeout = 45000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await fn()) return; await new Promise(resolve => setTimeout(resolve, 150)); }
  throw new Error(`Timed out: ${label}`);
}
async function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const finished = new Promise(resolve => child.once('exit', resolve)); child.kill('SIGTERM');
  let timer; await Promise.race([finished, new Promise(resolve => { timer = setTimeout(resolve, 8000); })]); clearTimeout(timer);
  if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await finished; }
}

export async function createWorkspaceStations({ workspaceIds, browser }) {
  assert.ok(Array.isArray(workspaceIds) && workspaceIds.length === 2 && workspaceIds.every(id => canonical.test(id)) && workspaceIds[0] !== workspaceIds[1], 'Two distinct canonical QA workspace IDs are required.');
  assert.ok(browser, 'Pass the isolated test browser.');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-real-workspace-stations-'));
  const contexts = [], children = [], stations = [];
  let closed = false;
  async function close() {
    if (closed) return; closed = true;
    for (const child of children) await stopChild(child);
    for (const context of contexts) await context.close().catch(() => {});
    await fs.rm(directory, { recursive: true, force: true });
  }
  try {
    for (const [index, workspaceId] of workspaceIds.entries()) {
      const stationDirectory = path.join(directory, `station-${index}`), port = await reservePort(), base = `http://127.0.0.1:${port}`;
      await fs.mkdir(path.join(stationDirectory, 'media', 'music'), { recursive: true });
      execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${index === 0 ? 440 : 660}:sample_rate=48000`, '-t', '20', '-c:a', 'pcm_s16le', path.join(stationDirectory, 'media', 'music', 'main.wav')]);
      const env = { ...process.env };
      for (const key of Object.keys(env)) if (/^(?:LUMEN_|VITE_|SUPABASE_|POWERSYNC_)/.test(key)) delete env[key];
      Object.assign(env, { NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), LUMEN_DATA_DIR: stationDirectory, LUMEN_WORKSPACE_ID: workspaceId, LUMEN_TEAM_LOCAL_TEST: 'true' });
      const child = spawn(process.execPath, ['backend/dist/server.js'], { cwd: root, env, stdio: 'ignore' }); children.push(child);
      await until(async () => { if (child.exitCode !== null) throw new Error('Disposable workspace station stopped during startup.'); try { return (await fetch(`${base}/api/workspace`)).ok; } catch { return false; } }, 'disposable provisioned station startup');
      const operator = await browser.newContext(); contexts.push(operator); const request = operator.request;
      assert.equal((await request.post(`${base}/api/auth/login`, { data: { username: 'admin', password: 'admin' } })).status(), 200);
      const identity = await (await request.get(`${base}/api/workspace`)).json(); assert.equal(identity.id, workspaceId); assert.equal(identity.mode, 'provisioned');
      const state = await (await request.get(`${base}/api/studio`)).json();
      state.sources = [{ id: 'main', name: `QA Main ${index + 1}`, kind: 'audio', url: 'media/music/main.wav', loop: true, audio: { volume: .6, muted: true, mode: 'follow', delayMs: 0 } }];
      state.scenes = [{ id: 'program_scene', name: `QA Workspace ${index + 1}`, background: index === 0 ? '#bb202b' : '#204fbb', layers: [] }];
      state.previewSceneId = 'program_scene'; state.program = null; state.mainAudioSourceId = null; state.masterVolume = 1; state.masterMuted = false;
      assert.equal((await request.put(`${base}/api/studio`, { data: state })).status(), 200);
      const command = async command => { const document = await (await request.get(`${base}/api/studio`)).json(); const response = await request.post(`${base}/api/studio/command`, { data: { revision: document.revision, command } }); assert.equal(response.status(), 200); };
      await command({ type: 'set-main-audio', sourceId: 'main' }); await command({ type: 'take', sceneId: 'program_scene' });
      stations.push({ workspaceId, base, request });
    }
    return { stations, close };
  } catch (error) { await close(); throw error; }
}
