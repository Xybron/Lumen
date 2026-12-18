import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import ffmpeg from 'ffmpeg-static';
import type { ClipTranscriptStatus } from '../../shared/clips.js';
import { CLIP_TRANSCRIPT_REVISION, clipSpeechModel, clipTranscriptImprovable, createClipTranscripts, mergeWhisperWords, type TranscriptWork } from '../src/clip-transcripts.js';

const execute = promisify(execFile);
const engine = fileURLToPath(new URL('./fixtures/local-listener-worker.mjs', import.meta.url));

/** A station folder whose speech engine is the protocol fixture. */
async function station(t: TestContext, name: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), name));
  const previous = { server: process.env.LUMEN_WHISPER_SERVER, model: process.env.LUMEN_WHISPER_MODEL };
  await fs.chmod(engine, 0o755);
  process.env.LUMEN_WHISPER_SERVER = engine; delete process.env.LUMEN_WHISPER_MODEL;
  t.after(async () => {
    for (const [key, value] of [['LUMEN_WHISPER_SERVER', previous.server], ['LUMEN_WHISPER_MODEL', previous.model]] as const) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await fs.rm(dir, { recursive: true, force: true });
  });
  const models = path.join(dir, 'ai/models');
  await fs.mkdir(models, { recursive: true });
  const source = path.join(dir, 'service.wav');
  await execute(ffmpeg!, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', '-ac', '1', '-ar', '16000', source]);
  return {
    dir, models, source,
    install: (filename: string) => fs.writeFile(path.join(models, filename), 'fixture weights'),
    respond: (body: unknown) => fs.writeFile(path.join(models, 'worker-response.json'), JSON.stringify(body)),
    calls: async () => (await fs.readFile(path.join(models, 'worker-calls.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, string>),
    args: async () => JSON.parse(await fs.readFile(path.join(models, 'worker-args.json'), 'utf8')) as string[],
  };
}
/** One aligned word 0.5 s into the chunk, as the engine reports it. */
const said = (text: string, delayMs = 0) => ({ delayMs, segments: [{ words: [{ word: ` ${text}`, start: .5, end: .9, t_dtw: 50 }] }] });
async function until(check: () => boolean | Promise<boolean>, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (!await check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the station.');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

test('DTW times start each word on its sound and keep spoken order', () => {
  const words = mergeWhisperWords({ segments: [{ words: [
    { word: ' Thank', start: 0, end: 0, t_dtw: 100 }, { word: 'ing', start: 0, end: 0, t_dtw: 125 },
    { word: ' God', start: 0, end: 0, t_dtw: 150 },
    // A DTW time that steps back, and a token without one, which keeps Whisper's own time.
    { word: ' for', start: .9, end: 1, t_dtw: 145 }, { word: ' his', start: 2, end: 2.2, t_dtw: -1 },
    { word: ' [', start: 2.5, end: 2.5, t_dtw: 250 }, { word: 'Music]', start: 2.5, end: 2.9, t_dtw: 260 },
    { word: ' faithfulness.', start: 3, end: 3, t_dtw: 300 },
  ] }] }, 60_000, { dtw: true });
  assert.deepEqual(words, [
    { text: 'Thanking', startMs: 60_920, endMs: 61_420 }, { text: 'God', startMs: 61_420, endMs: 61_420 },
    { text: 'for', startMs: 61_420, endMs: 61_720 }, { text: 'his', startMs: 62_000, endMs: 62_300 },
    { text: 'faithfulness.', startMs: 62_920, endMs: 63_850 },
  ]);
  // Without DTW, Whisper's own token times are used as before.
  assert.deepEqual(mergeWhisperWords({ segments: [{ words: [{ word: ' Amen', start: 1, end: 1.4, t_dtw: 90 }] }] }, 0), [{ text: 'Amen', startMs: 1000, endMs: 1400 }]);
  assert.equal(mergeWhisperWords({ segments: [{ words: [{ word: ' Oh', start: 0, end: .1, t_dtw: 2 }] }] }, 0, { dtw: true })[0]!.startMs, 0);
});

test('clips use the most accurate installed speech model', async t => {
  const { dir, models, install } = await station(t, 'lumen-clip-model-');
  assert.equal(await clipSpeechModel(dir), null);
  await install('ggml-base.en.bin');
  assert.deepEqual(await clipSpeechModel(dir), { file: path.join(models, 'ggml-base.en.bin'), dtw: 'base.en', turbo: false, english: true });
  // Live listening's faster choice does not hold clips back.
  await fs.writeFile(path.join(dir, 'ai/listening-settings.json'), JSON.stringify({ modelId: 'base.en' }));
  await install('ggml-large-v3-turbo-q5_0.bin');
  assert.deepEqual(await clipSpeechModel(dir), { file: path.join(models, 'ggml-large-v3-turbo-q5_0.bin'), dtw: 'large.v3.turbo', turbo: true, english: false });
  // A station-configured model always wins.
  process.env.LUMEN_WHISPER_MODEL = path.join(models, 'ggml-base.en.bin');
  assert.deepEqual(await clipSpeechModel(dir), { file: path.join(models, 'ggml-base.en.bin'), dtw: null, turbo: false, english: true });
});

test('older transcripts are redone when the model or the settings improve, never with a weaker model', () => {
  const base = 'ggml-base.en.bin', turbo = 'ggml-large-v3-turbo-q5_0.bin';
  assert.equal(clipTranscriptImprovable({ model: base, revision: CLIP_TRANSCRIPT_REVISION }, turbo), true);
  // The first transcripts carry no revision; Turbo's repetition loops are redone with the same model.
  assert.equal(clipTranscriptImprovable({ model: turbo }, turbo), true);
  assert.equal(clipTranscriptImprovable({ model: base, revision: 1 }, base), true);
  assert.equal(clipTranscriptImprovable({ model: turbo, revision: CLIP_TRANSCRIPT_REVISION }, turbo), false);
  assert.equal(clipTranscriptImprovable({ model: turbo }, base), false);
  // A station-configured model is never replaced automatically, nor used to replace one.
  assert.equal(clipTranscriptImprovable({ model: 'ggml-custom.bin' }, turbo), false);
  assert.equal(clipTranscriptImprovable({ model: base }, 'ggml-custom.bin'), false);
  assert.equal(clipTranscriptImprovable({}, turbo), false);
});

test('stations transcribe new recordings, step aside for editing and improve weaker transcripts', { timeout: 60_000 }, async t => {
  const speech = await station(t, 'lumen-clip-speech-');
  const completed: string[] = [];
  const transcriptsDir = path.join(speech.dir, 'transcripts');
  const transcripts = await createClipTranscripts({ dir: transcriptsDir, dataDir: speech.dir, completed: id => { completed.push(id); } });
  const work = (): TranscriptWork => ({ process: null, reason: null });
  const idle = () => false;

  // Nothing starts on a station without a speech model.
  assert.equal(await transcripts.nextBackground(['rec_new', 'rec_old']), null);
  assert.equal(transcripts.status('rec_new'), null);

  // The newest recording is transcribed without anyone asking, behind the team's own requests.
  await speech.install('ggml-base.en.bin');
  await speech.respond(said('grace'));
  assert.equal(await transcripts.nextBackground(['rec_new', 'rec_old']), 'rec_new');
  assert.equal(transcripts.status('rec_new')?.automatic, true);
  assert.equal(transcripts.next(), null);
  await transcripts.process(work(), 'rec_new', speech.source, 2000, idle);
  let status = transcripts.status('rec_new')!;
  assert.equal(status.status, 'complete'); assert.equal(status.model, 'ggml-base.en.bin'); assert.equal(status.automatic, undefined);
  assert.deepEqual((await transcripts.read('rec_new'))?.words, [{ text: 'grace', startMs: 420, endMs: 860 }]);
  assert.equal(status.revision, CLIP_TRANSCRIPT_REVISION);
  let args = await speech.args();
  assert.ok(args.includes('--suppress-nst') && args.includes('--no-flash-attn'));
  assert.equal(args[args.indexOf('--dtw') + 1], 'base.en');
  // No previous-text prompt and temperature fallback keep long sermons out of repetition loops.
  assert.equal(args[args.indexOf('--max-context') + 1], '0');
  assert.ok(!args.includes('--no-fallback'));
  assert.equal((await speech.calls()).at(-1)?.language, 'en');
  assert.equal((await speech.calls()).at(-1)?.temperature_inc, '0.2');
  assert.deepEqual(completed, ['rec_new']);

  // Someone starts editing: automatic work stops at once, keeps its finished chunk and resumes after it.
  assert.equal(await transcripts.nextBackground(['rec_new', 'rec_old']), 'rec_old');
  await speech.respond({ responses: [said('mercy'), said('peace', 5000)] });
  const before = (await speech.calls()).length, editing = work();
  const running = transcripts.process(editing, 'rec_old', speech.source, 11 * 60_000, idle);
  await until(async () => (await speech.calls()).length === before + 2);
  editing.stepAside = true; editing.process?.stop('Editing takes priority.');
  await running;
  status = transcripts.status('rec_old')!;
  assert.equal(status.status, 'queued'); assert.equal(status.automatic, true); assert.equal(status.error, undefined);
  assert.ok(Math.abs(status.progress - 1 / 3) < .01);
  assert.equal(await transcripts.nextBackground(['rec_new', 'rec_old']), 'rec_old');
  await speech.respond(said('joy'));
  await transcripts.process(work(), 'rec_old', speech.source, 11 * 60_000, idle);
  assert.equal((await speech.calls()).length, before + 4, 'only the unfinished chunks run again');
  assert.equal(transcripts.status('rec_old')?.status, 'complete');
  assert.deepEqual((await transcripts.read('rec_old'))?.words.map(word => word.text), ['mercy']);

  // Asking for an automatic transcript makes it the team's own request.
  assert.equal(await transcripts.nextBackground(['rec_asked']), 'rec_asked');
  assert.equal((await transcripts.request('rec_asked')).automatic, undefined);
  assert.equal(transcripts.next(), 'rec_asked');

  // A more accurate model redoes finished transcripts, which stay usable meanwhile.
  await speech.install('ggml-large-v3-turbo-q5_0.bin');
  await speech.respond(said('faithfulness', 300));
  const earlier = transcripts.status('rec_new')!;
  assert.equal(await transcripts.nextBackground(['rec_new']), 'rec_new');
  const improving = transcripts.process(work(), 'rec_new', speech.source, 2000, idle);
  await until(() => transcripts.status('rec_new')?.improving !== undefined);
  assert.equal(transcripts.status('rec_new')?.status, 'complete');
  assert.equal((await transcripts.read('rec_new'))?.words[0]?.text, 'grace');
  await improving;
  status = transcripts.status('rec_new')!;
  assert.equal(status.model, 'ggml-large-v3-turbo-q5_0.bin'); assert.equal(status.improving, undefined);
  assert.notEqual(status.transcribedAt, earlier.transcribedAt);
  assert.equal((await transcripts.read('rec_new'))?.words[0]?.text, 'faithfulness');
  args = await speech.args();
  assert.ok(!args.includes('--suppress-nst'), 'Turbo keeps acoustic markers, as live listening does');
  assert.equal(args[args.indexOf('--dtw') + 1], 'large.v3.turbo');
  assert.equal((await speech.calls()).at(-1)?.language, 'en');
  assert.deepEqual(completed, ['rec_new', 'rec_old', 'rec_new']);
  assert.equal(await transcripts.nextBackground(['rec_new']), null);

  // A failed improvement keeps the transcript it had and is not retried in a loop.
  assert.equal(await transcripts.nextBackground(['rec_old']), 'rec_old');
  await transcripts.process(work(), 'rec_old', path.join(speech.dir, 'missing.wav'), 11 * 60_000, idle);
  status = transcripts.status('rec_old')!;
  assert.equal(status.status, 'complete'); assert.equal(status.model, 'ggml-base.en.bin');
  assert.equal(status.improving, undefined); assert.equal(status.error, undefined);
  assert.equal(await transcripts.nextBackground(['rec_old']), null);
  assert.equal(completed.length, 3);

  // Automatic work survives a restart, and transcripts made before models were recorded are improved too.
  assert.equal(await transcripts.nextBackground(['rec_later']), 'rec_later');
  const saved = JSON.parse(await fs.readFile(path.join(transcriptsDir, 'status.json'), 'utf8')) as Record<string, ClipTranscriptStatus>;
  const { model: _model, transcribedAt: _transcribedAt, ...legacy } = saved.rec_old!;
  await fs.writeFile(path.join(transcriptsDir, 'status.json'), JSON.stringify({ ...saved, rec_old: legacy }));
  const reopened = await createClipTranscripts({ dir: transcriptsDir, dataDir: speech.dir });
  assert.equal(reopened.status('rec_later')?.status, 'queued'); assert.equal(reopened.status('rec_later')?.automatic, true);
  assert.equal(await reopened.nextBackground(['rec_new', 'rec_old']), 'rec_old');
});
