import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import express from 'express';
import ffmpeg from 'ffmpeg-static';
import type { ClipTranscriptStatus } from '../../shared/clips.js';
import type { RecordingStore } from '../src/production-recordings.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// Station modules are imported only after LUMEN_DATA_DIR points at a scratch station.
const execute = promisify(execFile);
const engine = fileURLToPath(new URL('./fixtures/local-listener-worker.mjs', import.meta.url));
const said = (text: string, delayMs = 0) => ({ delayMs, segments: [{ words: [{ word: ` ${text}`, start: .5, end: .9, t_dtw: 50 }] }] });
async function until(check: () => boolean | Promise<boolean>, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (!await check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the station.');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

test('an idle station transcribes finished recordings itself and steps aside for the team', { timeout: 60_000 }, async t => {
  const directory = await testTempDir('lumen-clip-speech-api-');
  const previous = { data: process.env.LUMEN_DATA_DIR, server: process.env.LUMEN_WHISPER_SERVER, model: process.env.LUMEN_WHISPER_MODEL };
  process.env.LUMEN_DATA_DIR = directory; process.env.LUMEN_WHISPER_SERVER = engine; delete process.env.LUMEN_WHISPER_MODEL;
  await fs.chmod(engine, 0o755);
  const { initDb } = await import('../src/db.js'); const database = initDb();
  const { createUser, login } = await import('../src/auth.js'); const { createClips } = await import('../src/clips.js');
  const models = path.join(directory, 'ai/models'), source = path.join(directory, 'service.wav');
  await fs.mkdir(models, { recursive: true });
  await fs.writeFile(path.join(models, 'ggml-base.en.bin'), 'fixture weights');
  await execute(ffmpeg!, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', '-ac', '1', '-ar', '16000', source]);
  const respond = (body: unknown) => fs.writeFile(path.join(models, 'worker-response.json'), JSON.stringify(body));
  const calls = async () => (await fs.readFile(path.join(models, 'worker-calls.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).length;
  const recording = (id: string, createdAt: string) => ({ id, name: 'Service', status: 'complete' as const, durationMs: 11 * 60_000, bytes: 1, createdAt });
  const list = [recording('rec_sunday', '2026-12-16T09:00:00.000Z'), recording('rec_older', '2026-12-09T09:00:00.000Z')];
  const recordings = { list: () => list.map(value => ({ ...value })), download: () => ({ path: source, name: 'Service' }) } as unknown as RecordingStore;
  const clipsDir = path.join(directory, 'clips'), stale = path.join(clipsDir, 'shorts', 'rec_sunday.json');
  await fs.mkdir(path.dirname(stale), { recursive: true });
  await fs.writeFile(stale, '{}');
  // The second chunk is slow, so the team's request arrives while it runs.
  await respond({ responses: [said('grace'), said('mercy', 10_000)] });
  const clips = await createClips({ dir: clipsDir, recordings, isLive: () => false, dataDir: directory, backgroundSpeechQuietMs: 300 });
  const app = express(); app.use(express.json()); app.use('/api', clips.router);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); instance.once('error', reject); });
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await clips.close();
    database.close();
    for (const [key, value] of [['LUMEN_DATA_DIR', previous.data], ['LUMEN_WHISPER_SERVER', previous.server], ['LUMEN_WHISPER_MODEL', previous.model]] as const) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await fs.rm(directory, { recursive: true, force: true });
  });
  createUser('editor', 'Editor', 'test-password'); const cookie = `lumen_session=${login('editor', 'test-password')!.sessionId}`;
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/clips`;
  const status = async (id: string) => (await (await fetch(`${origin}/recordings/${id}/transcript`, { headers: { Cookie: cookie } })).json()).status as ClipTranscriptStatus | null;

  // Nobody asks: the newest recording starts transcribing once the station is idle.
  await until(async () => await calls() === 2);
  const sunday = await status('rec_sunday');
  assert.equal(sunday?.status, 'transcribing'); assert.equal(sunday?.automatic, true);
  assert.equal(await status('rec_older'), null);

  // The team's request goes first; the automatic transcript steps aside and later finishes from where it was.
  await respond(said('peace'));
  const asked = await fetch(`${origin}/recordings/rec_older/transcript`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(asked.status, 202);
  await until(async () => (await status('rec_sunday'))?.status === 'complete');
  assert.equal((await status('rec_older'))?.status, 'complete');
  const done = await status('rec_sunday');
  assert.equal(done?.automatic, undefined); assert.equal(done?.model, 'ggml-base.en.bin'); assert.equal(done?.wordCount, 1);
  assert.equal(await calls(), 7, 'two Sunday chunks, three requested, then the two Sunday chunks left');
  // Suggestions made from the old transcript are removed.
  await until(() => fs.access(stale).then(() => false, () => true));
});
