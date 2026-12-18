import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { ClipShortsAnalysis, ClipTranscriptStatus, ClipWorkspace } from '../../shared/clips.js';
import type { RecordingStore } from '../src/production-recordings.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

test('transcripts wait for live production, report a missing speech engine, and gate shorts', { timeout: 60_000 }, async t => {
  const directory = await testTempDir('lumen-transcripts-api-'), previous = { data: process.env.LUMEN_DATA_DIR, server: process.env.LUMEN_WHISPER_SERVER };
  process.env.LUMEN_DATA_DIR = directory;
  process.env.LUMEN_WHISPER_SERVER = path.join(directory, 'missing-whisper-server');
  const { initDb } = await import('../src/db.js'); const database = initDb();
  const { createUser, login } = await import('../src/auth.js'); const { createClips } = await import('../src/clips.js');
  const original = path.join(directory, 'recording.webm');
  await fs.writeFile(original, 'fixture');
  const source = { id: 'rec_test', name: 'Service', status: 'complete' as const, durationMs: 60_000, bytes: 7, createdAt: '2026-12-16T09:00:00.000Z' };
  const recordings = { list: () => [{ ...source }], download: () => ({ path: original, name: source.name }) } as unknown as RecordingStore;
  let live = true, firstClosed = false;
  const clips = await createClips({ dir: path.join(directory, 'clips'), recordings, isLive: () => live, dataDir: directory });
  const app = express(); app.use(express.json()); app.use('/api', clips.router);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); instance.once('error', reject); });
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (!firstClosed) await clips.close();
    database.close();
    for (const [key, value] of [['LUMEN_DATA_DIR', previous.data], ['LUMEN_WHISPER_SERVER', previous.server]] as const) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await fs.rm(directory, { recursive: true, force: true });
  });
  createUser('editor', 'Editor', 'test-password'); const cookie = `lumen_session=${login('editor', 'test-password')!.sessionId}`;
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/clips`;
  const json = (method: string, body: unknown) => ({ method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const get = (url: string) => fetch(url, { headers: { Cookie: cookie } });

  assert.equal((await fetch(`${origin}/recordings/rec_test/transcript`)).status, 401);
  assert.deepEqual(await (await get(`${origin}/recordings/rec_test/transcript`)).json(), { status: null });
  assert.deepEqual(await (await get(`${origin}/recordings/rec_test/shorts`)).json(), { analysis: null });
  assert.equal((await get(`${origin}/recordings/rec_missing/transcript`)).status, 404);
  assert.equal((await fetch(`${origin}/recordings/rec_test/transcript`, json('POST', { path: '/etc/passwd' }))).status, 422);

  const queued = await fetch(`${origin}/recordings/rec_test/transcript`, json('POST', {}));
  assert.equal(queued.status, 202);
  const status = await queued.json() as ClipTranscriptStatus;
  assert.equal(status.status, 'waiting-live');
  assert.match(status.waitMessage ?? '', /Transcription will start automatically/);
  const workspace = await (await get(origin)).json() as ClipWorkspace;
  assert.equal(workspace.transcripts?.rec_test?.status, 'waiting-live');
  const blocked = await fetch(`${origin}/recordings/rec_test/shorts`, json('POST', {}));
  assert.equal(blocked.status, 409);
  assert.match((await blocked.json()).error, /Transcribe this recording first/);

  live = false;
  let latest: ClipTranscriptStatus | null = null;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    latest = (await (await get(`${origin}/recordings/rec_test/transcript`)).json()).status;
    if (latest?.status === 'error') break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(latest?.status, 'error');
  assert.match(latest?.error ?? '', /speech engine is not installed/);
  // A failed request is retried explicitly; the same idle worker picks it up again.
  const retried = await (await fetch(`${origin}/recordings/rec_test/transcript`, json('POST', { retry: true }))).json() as ClipTranscriptStatus;
  assert.ok(['queued', 'transcribing', 'error'].includes(retried.status));

  // A completed transcript on disk feeds the offline analyzer when no AI is configured.
  const words = Array.from({ length: 400 }, (_, index) => ({ text: index % 12 === 11 ? 'grace.' : ['God', 'is', 'faithful', 'and', 'his', 'love', 'gives', 'hope', 'today', 'listen', 'church'][index % 11]!, startMs: index * 400, endMs: index * 400 + 300 }));
  const transcriptsDir = path.join(directory, 'clips', 'transcripts');
  await new Promise(resolve => setTimeout(resolve, 300));
  await clips.close(); firstClosed = true;
  await fs.writeFile(path.join(transcriptsDir, 'rec_test.json'), JSON.stringify({ recordingId: 'rec_test', language: 'en', model: 'fixture', createdAt: new Date().toISOString(), durationMs: 160_000, words }));
  await fs.writeFile(path.join(transcriptsDir, 'status.json'), JSON.stringify({ rec_test: { recordingId: 'rec_test', status: 'complete', progress: 1, wordCount: words.length, updatedAt: new Date().toISOString() } }));
  const reopened = await createClips({ dir: path.join(directory, 'clips'), recordings, isLive: () => false, dataDir: directory, ai: { key: async () => '' } });
  const second = express(); second.use(express.json()); second.use('/api', reopened.router);
  const other = await new Promise<ReturnType<typeof second.listen>>((resolve, reject) => { const instance = second.listen(0, '127.0.0.1', () => resolve(instance)); instance.once('error', reject); });
  try {
    const base = `http://127.0.0.1:${(other.address() as AddressInfo).port}/api/clips`;
    const transcript = await (await get(`${base}/recordings/rec_test/transcript`)).json();
    assert.equal(transcript.transcript.words.length, 400);
    const analysed = await fetch(`${base}/recordings/rec_test/shorts`, json('POST', { focus: 'grace' }));
    assert.equal(analysed.status, 200);
    const analysis = await analysed.json() as ClipShortsAnalysis;
    assert.equal(analysis.method, 'quick');
    assert.ok(analysis.notice && analysis.candidates.length > 0);
    assert.deepEqual((await (await get(`${base}/recordings/rec_test/shorts`)).json()).analysis.candidates, analysis.candidates);
  } finally {
    await new Promise<void>(resolve => other.close(() => resolve()));
    await reopened.close();
  }
});
