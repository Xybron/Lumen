import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import os from 'node:os';
import { spawn, type ChildProcess } from 'node:child_process';
import { z } from 'zod';
import { atomicWriteJson } from './atomic.js';
import { DATA_DIR } from './paths.js';
import { listeningModel } from '../../shared/listening-models.js';
import { speechServerPath } from './speech-server.js';
import { runClipMedia, type MediaProcess } from './clip-media.js';
import type { ClipTranscript, ClipTranscriptStatus, ClipTranscriptWord } from '../../shared/clips.js';

export const TRANSCRIPT_CHUNK_MS = 5 * 60 * 1000;
export const TRANSCRIPT_OVERLAP_MS = 2000;
const INPUT_FORMATS = 'mov,matroska,webm,mp3,wav,ogg,flac,aac';
const recordingId = z.string().regex(/^[a-z]+_[\w-]{1,100}$/);

/** Where the station's speech worker and models live; the same lookup as live listening. */
export function whisperPaths(dataDir = DATA_DIR) {
  const executable = process.env.LUMEN_WHISPER_SERVER ?? path.join(dataDir, 'ai/whisper.cpp-1.9.5/build/bin', process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server');
  return { executable, modelDir: path.join(dataDir, 'ai/models'), settingsFile: path.join(dataDir, 'ai/listening-settings.json'), customModel: process.env.LUMEN_WHISPER_MODEL };
}
async function exists(file: string) { return fs.access(file).then(() => true, () => false); }

/**
 * Clip transcription is unhurried post-production, so it uses the most accurate
 * installed model, whatever real-time model live listening uses. On a Ghanaian
 * sermon Turbo heard "thanking God for his faithfulness" where Base heard
 * "tanking go for his feetfulness".
 */
export const CLIP_MODEL_PREFERENCE = ['large-v3-turbo-q5_0', 'medium.en', 'medium', 'small.en', 'small', 'base.en'] as const;
/** whisper.cpp alignment-head presets for DTW word timing (`--dtw`). */
const DTW_PRESETS: Record<(typeof CLIP_MODEL_PREFERENCE)[number], string> = { 'large-v3-turbo-q5_0': 'large.v3.turbo', 'medium.en': 'medium.en', medium: 'medium', 'small.en': 'small.en', small: 'small', 'base.en': 'base.en' };
export interface ClipSpeechModel { file: string; dtw: string | null; turbo: boolean; english: boolean }
/** The most accurate installed model; a station-configured model always wins. Null when none is installed. */
export async function clipSpeechModel(dataDir = DATA_DIR): Promise<ClipSpeechModel | null> {
  const paths = whisperPaths(dataDir);
  if (paths.customModel) return await exists(paths.customModel) ? { file: paths.customModel, dtw: null, turbo: false, english: path.basename(paths.customModel).includes('.en.') } : null;
  for (const id of CLIP_MODEL_PREFERENCE) {
    const model = listeningModel(id)!, file = path.join(paths.modelDir, model.filename);
    if (await exists(file)) return { file, dtw: DTW_PRESETS[id], turbo: id === 'large-v3-turbo-q5_0', english: !model.multilingual };
  }
  return null;
}
/** Position in the preference list (0 is best), or -1 for a custom or unknown model file. */
export function clipModelRank(filename: string | undefined) {
  return CLIP_MODEL_PREFERENCE.findIndex(id => listeningModel(id)!.filename === filename);
}
/**
 * Raised whenever clip transcription settings improve, so stations redo older
 * transcripts in the background. 2: DTW word times, and no previous-text
 * prompt with temperature fallback, which ended Turbo's repetition loops
 * ("How do you handle it?" filled two minutes of the Dec 16 sermon).
 */
export const CLIP_TRANSCRIPT_REVISION = 2;
/** Whether the best installed model, with current settings, would improve a transcript. */
export function clipTranscriptImprovable(made: { model?: string; revision?: number }, bestModel: string) {
  const current = clipModelRank(made.model), best = clipModelRank(bestModel);
  if (current < 0 || best < 0) return false;
  return best < current || (best === current && (made.revision ?? 1) < CLIP_TRANSCRIPT_REVISION);
}

/**
 * DTW token times mark a token about 100 ms after its sound begins (measured
 * against pauses in a real sermon), so starts are moved slightly earlier.
 */
export const DTW_LEAD_MS = 80;
const CLIP_SPOKEN_LANGUAGE = 'en';
const WORD_MIN_MS = 200, WORD_MAX_MS = 1000, WORD_MS_PER_LETTER = 70, WORD_BASE_MS = 90;

interface WhisperToken { word?: unknown; start?: unknown; end?: unknown; t_dtw?: unknown }
/**
 * Whisper reports sub-word tokens (" I", "'m"). A token beginning with a space
 * starts a new word; others join the previous word. Bracketed or parenthesised
 * annotations ([BLANK_AUDIO], (music)) are dropped, including multi-token ones.
 *
 * With `dtw`, a word starts at its first token's DTW time, which follows the
 * audio far more closely than Whisper's own token times (those often give
 * several words the same instant). DTW gives no end, so a word lasts an
 * estimate from its letters, never past the next word's start.
 */
export function mergeWhisperWords(response: unknown, offsetMs: number, options: { dtw?: boolean } = {}): ClipTranscriptWord[] {
  const segments = (response as { segments?: { words?: WhisperToken[]; text?: unknown; start?: unknown; end?: unknown }[] })?.segments;
  if (!Array.isArray(segments)) return [];
  const words: (ClipTranscriptWord & { lastMs: number })[] = [];
  let current: (ClipTranscriptWord & { lastMs: number }) | null = null, depth = 0, skipping = false;
  const finish = () => {
    if (current && !skipping) {
      const text = current.text.trim();
      if (text && /[\p{L}\p{N}]/u.test(text)) words.push({ ...current, text, endMs: Math.max(current.startMs, current.endMs) });
    }
    current = null; skipping = false;
  };
  for (const segment of segments) {
    const tokens = Array.isArray(segment.words) ? segment.words : [];
    for (const token of tokens) {
      if (typeof token.word !== 'string' || typeof token.start !== 'number' || typeof token.end !== 'number' || !Number.isFinite(token.start) || !Number.isFinite(token.end)) continue;
      const raw = token.word, aligned = options.dtw && typeof token.t_dtw === 'number' && Number.isFinite(token.t_dtw) && token.t_dtw >= 0;
      // DTW times are in centiseconds of the submitted audio.
      const start = aligned ? Math.max(0, Math.round(offsetMs + (token.t_dtw as number) * 10 - DTW_LEAD_MS)) : Math.round(offsetMs + token.start * 1000);
      const end = aligned ? start : Math.round(offsetMs + token.end * 1000);
      if (/^\s*\[_/.test(raw) || /^\s*<\|/.test(raw)) continue;
      const opens = (raw.match(/[[(]/g) ?? []).length, closes = (raw.match(/[\])]/g) ?? []).length;
      const startsWord = /^\s/.test(raw) || !current;
      if (startsWord) { finish(); current = { text: raw, startMs: start, endMs: end, lastMs: start }; skipping = depth > 0 || opens > 0; }
      else { current!.text += raw; current!.endMs = end; current!.lastMs = Math.max(current!.lastMs, start); if (depth > 0 || opens > 0) skipping = true; }
      depth = Math.max(0, depth + opens - closes);
    }
    finish();
  }
  finish();
  if (options.dtw) {
    // Rarely a DTW time steps back; keep starts in spoken order.
    for (let index = 1; index < words.length; index++) words[index]!.startMs = Math.max(words[index]!.startMs, words[index - 1]!.startMs);
    for (const [index, word] of words.entries()) {
      const letters = word.text.replace(/[^\p{L}\p{N}]/gu, '').length;
      const estimate = Math.min(WORD_MAX_MS, Math.max(WORD_MIN_MS, WORD_BASE_MS + letters * WORD_MS_PER_LETTER));
      const next = words[index + 1]?.startMs ?? Number.POSITIVE_INFINITY;
      word.endMs = Math.max(word.startMs, Math.min(next, Math.max(word.startMs + estimate, word.lastMs + 120)));
    }
  }
  return words.map(({ lastMs: _lastMs, ...word }) => word);
}

/** Chunk windows with a little context either side; words are kept by their start inside [keepFrom, keepTo). */
export function transcriptChunks(durationMs: number, chunkMs = TRANSCRIPT_CHUNK_MS, overlapMs = TRANSCRIPT_OVERLAP_MS) {
  const chunks: { startMs: number; endMs: number; keepFrom: number; keepTo: number }[] = [];
  for (let keepFrom = 0; keepFrom < durationMs; keepFrom += chunkMs) {
    const keepTo = Math.min(durationMs, keepFrom + chunkMs);
    chunks.push({ startMs: Math.max(0, keepFrom - overlapMs), endMs: Math.min(durationMs, keepTo + overlapMs), keepFrom, keepTo });
  }
  return chunks;
}

async function freePort() {
  return new Promise<number>((resolve, reject) => { const server = net.createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const port = (server.address() as net.AddressInfo).port; server.close(() => resolve(port)); }); });
}

/** `stepAside` stops automatic work for something a person is waiting on; finished chunks are kept. */
export interface TranscriptWork { process: MediaProcess | null; reason: 'live' | 'cancel' | 'shutdown' | null; stepAside?: boolean }
export class TranscriptUnavailableError extends Error {}

/**
 * Transcript files and status. The caller's single media worker runs `process`
 * one job at a time. New recordings are transcribed without anyone asking, and
 * a transcript made with a less accurate model is redone in the background
 * while the existing one stays usable (`improving`).
 */
export async function createClipTranscripts(options: { dir: string; dataDir?: string; completed?: (id: string) => Promise<unknown> | void }) {
  const dir = options.dir, statusFile = path.join(dir, 'status.json');
  await fs.mkdir(dir, { recursive: true });
  const statuses = new Map<string, ClipTranscriptStatus>();
  const partial = new Map<string, { model: string; done: number; words: ClipTranscriptWord[] }>();
  // An improvement that fails is not retried until the station restarts.
  const improvementFailed = new Set<string>();
  try {
    const saved = JSON.parse(await fs.readFile(statusFile, 'utf8')) as Record<string, ClipTranscriptStatus>;
    for (const [id, value] of Object.entries(saved)) {
      if (!recordingId.safeParse(id).success || !value || typeof value !== 'object') continue;
      // Unfinished work resumes on the next idle station; it is derived, user-requested data.
      const status = ['transcribing', 'waiting-live'].includes(value.status) ? 'queued' : value.status;
      const { improving: _improving, ...rest } = value;
      statuses.set(id, { ...rest, recordingId: id, status, progress: status === 'complete' ? 1 : status === 'queued' ? 0 : value.progress, waitMessage: undefined });
    }
  } catch { /* First use or unreadable status: transcripts are recreated on request. */ }
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory() && /^work-[\w-]{6}$/.test(entry.name)) await fs.rm(path.join(dir, entry.name), { recursive: true, force: true });
  }
  let writes: Promise<unknown> = Promise.resolve();
  const persist = () => { const run = writes.then(() => atomicWriteJson(statusFile, Object.fromEntries(statuses))); writes = run.catch(() => {}); return run; };
  const file = (id: string) => path.join(dir, `${recordingId.parse(id)}.json`);
  const update = async (id: string, patch: Partial<ClipTranscriptStatus>) => {
    const next = { ...(statuses.get(id) ?? { recordingId: id, status: 'queued', progress: 0 }), ...patch, updatedAt: new Date().toISOString() } as ClipTranscriptStatus;
    if (next.status !== 'error') delete next.error;
    for (const key of Object.keys(next) as (keyof ClipTranscriptStatus)[]) if (next[key] === undefined) delete next[key];
    statuses.set(id, next); await persist(); return next;
  };

  async function read(id: string): Promise<ClipTranscript | null> {
    try { return JSON.parse(await fs.readFile(file(id), 'utf8')) as ClipTranscript; } catch { return null; }
  }
  async function request(id: string, retry = false, protectedNow = false): Promise<ClipTranscriptStatus> {
    const current = statuses.get(id);
    // Asking for automatic work makes it the team's request, which goes first and is not interrupted.
    if (current && ['queued', 'waiting-live', 'transcribing'].includes(current.status)) return current.automatic ? update(id, { automatic: undefined }) : current;
    if (current?.status === 'complete' && !retry && await exists(file(id))) return current;
    partial.delete(id);
    return update(id, { status: protectedNow ? 'waiting-live' : 'queued', progress: 0, wordCount: undefined, improving: undefined, automatic: undefined });
  }
  const waiting = (value: ClipTranscriptStatus) => value.status === 'queued' || value.status === 'waiting-live';
  /** The next transcript the team asked for. */
  function next() { return [...statuses.values()].find(value => waiting(value) && !value.automatic)?.recordingId ?? null; }
  async function hold(id: string) { const value = statuses.get(id); if (value?.status === 'queued') await update(id, { status: 'waiting-live' }); }
  /** The model and settings revision of a finished transcript. Older statuses learn them from the transcript once. */
  async function madeWith(id: string): Promise<{ model?: string; revision?: number }> {
    const value = statuses.get(id);
    if (!value || value.status !== 'complete') return {};
    if (value.model) return { model: value.model, revision: value.revision };
    const saved = await read(id);
    if (saved?.model && statuses.get(id) === value) statuses.set(id, { ...value, model: saved.model, revision: saved.revision, transcribedAt: saved.createdAt });
    return { model: saved?.model, revision: saved?.revision };
  }
  /**
   * Background speech work for an idle worker with nothing else to do: a
   * finished recording that was never transcribed, else a transcript that a
   * more accurate installed model or better settings would improve. Nothing happens until the
   * speech engine and a model are installed, so stations without them stay quiet.
   */
  async function nextBackground(recordingIds: readonly string[]): Promise<string | null> {
    if (!recordingIds.length || !await exists(whisperPaths(options.dataDir).executable)) return null;
    const best = await clipSpeechModel(options.dataDir);
    if (!best) return null;
    const resumed = recordingIds.find(id => { const value = statuses.get(id); return !!value?.automatic && waiting(value); });
    if (resumed) return resumed;
    // Newest first, so the latest service is ready soonest.
    const fresh = recordingIds.find(id => !statuses.has(id));
    if (fresh) { await update(fresh, { status: 'queued', progress: 0, automatic: true }); return fresh; }
    for (const id of recordingIds) {
      if (statuses.get(id)?.status !== 'complete' || improvementFailed.has(id)) continue;
      if (clipTranscriptImprovable(await madeWith(id), path.basename(best.file))) return id;
    }
    return null;
  }

  /**
   * One recording, chunk by chunk. Completed chunks survive a live pause within
   * this station run, so a long sermon does not restart from the beginning.
   * A recording that already has a transcript keeps it until the better one is saved.
   */
  async function process(work: TranscriptWork, id: string, source: string, durationMs: number, isProtected: () => boolean): Promise<void> {
    const stopped = () => { if (isProtected()) work.reason ??= 'live'; return !!work.reason || !!work.stepAside; };
    let server: ChildProcess | null = null, workDir: string | null = null;
    const controller = new AbortController();
    const improving = statuses.get(id)?.status === 'complete';
    try {
      if (stopped()) return;
      const paths = whisperPaths(options.dataDir), model = await clipSpeechModel(options.dataDir);
      if (!await exists(paths.executable)) throw new TranscriptUnavailableError('The station speech engine is not installed. Install Local listening in Settings, then try again.');
      if (!model) throw new TranscriptUnavailableError('No speech model is installed on this station. Install a Local listening model in Settings, then try again.');
      const modelName = path.basename(model.file);
      if (improving) {
        if (!clipTranscriptImprovable(await madeWith(id), modelName)) return;
      }
      const disk = await fs.statfs(dir);
      if (disk.bavail * disk.bsize < 512 * 1024 * 1024) throw new TranscriptUnavailableError('Not enough free space to transcribe. Free some station storage and try again.');
      await update(id, improving ? { improving: 0 } : { status: 'transcribing', waitMessage: undefined });
      workDir = await fs.mkdtemp(path.join(dir, 'work-'));
      // Only an idle station transcribes, so it may use most of the processor.
      const port = await freePort(), secret = await speechServerPath(paths.executable), threads = String(Math.max(2, Math.min(8, os.availableParallelism() - 2)));
      // Each 30-second window is decoded without the previous text as its
      // prompt, and Whisper's temperature fallback may retry a window that
      // repeats itself. With both off, Turbo looped one phrase for minutes.
      const args = ['--host', '127.0.0.1', '--port', String(port), ...secret.args, '-m', model.file, '-t', threads, '--max-context', '0'];
      // Turbo keeps acoustic markers such as [Music], as live listening found best; they never become words.
      if (!model.turbo) args.push('--suppress-nst');
      // DTW word timing is incompatible with flash attention.
      if (model.dtw) args.push('--no-flash-attn', '--dtw', model.dtw);
      if (stopped()) return;
      server = spawn(paths.executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      if (server.pid) { try { os.setPriority(server.pid, 15); } catch { /* Best effort. */ } }
      let log = '';
      server.stderr?.on('data', data => { log = (log + data).slice(-3000); });
      const exited = new Promise<void>(resolve => server!.once('exit', () => resolve()));
      const handle = server;
      // The worker stops whichever child is current; whisper is stopped with it.
      const stopServer = (reason: string) => { controller.abort(reason); if (handle.exitCode === null) handle.kill('SIGTERM'); };
      work.process = { process: server, result: exited.then(() => log), stop: stopServer };
      if (stopped()) return;
      const deadline = Date.now() + 90_000;
      for (;;) {
        if (stopped()) return;
        if (server.exitCode !== null) throw new Error(`The speech engine stopped while loading. ${log.slice(-300)}`);
        try { if ((await fetch(`http://127.0.0.1:${port}${secret.prefix}/health`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch { /* Loading the model. */ }
        if (Date.now() > deadline) throw new Error('The speech engine did not start in time.');
        await new Promise(resolve => setTimeout(resolve, 400));
      }
      const chunks = transcriptChunks(durationMs);
      let state = partial.get(id);
      if (!state || state.model !== modelName) { state = { model: modelName, done: 0, words: [] }; partial.set(id, state); }
      // Services here are preached in English; a sung or prayed passage in
      // another language must not switch a whole chunk away from English.
      const language = CLIP_SPOKEN_LANGUAGE;
      for (let index = state.done; index < chunks.length; index++) {
        if (stopped()) return;
        const chunk = chunks[index]!, wav = path.join(workDir, `chunk-${index}.wav`);
        const extract = runClipMedia(['-hide_banner', '-nostdin', '-y', '-threads', '1', '-protocol_whitelist', 'file,pipe', '-format_whitelist', INPUT_FORMATS,
          '-ss', (chunk.startMs / 1000).toFixed(3), '-t', ((chunk.endMs - chunk.startMs) / 1000).toFixed(3), '-i', source,
          '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-f', 'wav', wav], 120_000);
        work.process = { ...extract, stop: reason => { extract.stop(reason); stopServer(reason); } };
        if (stopped()) { extract.stop('Live production takes priority.'); return; }
        await extract.result;
        work.process = { process: handle, result: exited.then(() => log), stop: stopServer };
        if (stopped()) return;
        const form = new FormData();
        form.append('file', new Blob([await fs.readFile(wav)], { type: 'audio/wav' }), 'chunk.wav');
        form.append('response_format', 'verbose_json'); form.append('temperature', '0'); form.append('temperature_inc', '0.2');
        form.append('language', language); form.append('translate', 'false'); form.append('no_language_probabilities', 'true');
        const response = await fetch(`http://127.0.0.1:${port}${secret.prefix}/inference`, { method: 'POST', body: form, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15 * 60_000)]) });
        if (!response.ok) throw new Error(`The speech engine could not read part of this recording (${response.status}).`);
        const words = mergeWhisperWords(await response.json(), chunk.startMs, { dtw: !!model.dtw }).filter(word => word.startMs >= chunk.keepFrom && word.startMs < chunk.keepTo);
        await fs.unlink(wav).catch(() => {});
        if (stopped()) return;
        state.words.push(...words); state.done = index + 1;
        const progress = Math.min(.99, state.done / chunks.length);
        await update(id, improving ? { improving: progress } : { progress });
      }
      const transcript: ClipTranscript = { recordingId: id, language, model: modelName, revision: CLIP_TRANSCRIPT_REVISION, createdAt: new Date().toISOString(), durationMs: Math.round(durationMs), words: state.words };
      await atomicWriteJson(file(id), transcript);
      partial.delete(id);
      await update(id, { status: 'complete', progress: 1, wordCount: transcript.words.length, model: modelName, revision: CLIP_TRANSCRIPT_REVISION, transcribedAt: transcript.createdAt, improving: undefined, automatic: undefined });
      try { await options.completed?.(id); } catch (error) { console.warn('[clips] Transcript follow-up failed:', id, (error as Error).message); }
    } catch (error) {
      if (!work.reason && !work.stepAside) {
        partial.delete(id);
        console.warn('[clips] Transcript failed:', id, (error as Error).message);
        if (improving) { improvementFailed.add(id); await update(id, { improving: undefined }); }
        else {
          const message = error instanceof TranscriptUnavailableError ? error.message : 'Transcription could not finish. The recording is unchanged. Try again.';
          await update(id, { status: 'error', progress: 0, error: message });
        }
      }
    } finally {
      controller.abort();
      if (server && server.exitCode === null) {
        const child = server;
        child.kill('SIGTERM');
        const timer = setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 1500); timer.unref();
      }
      if (workDir) await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
      if (work.reason === 'live' || work.reason === 'shutdown' || work.stepAside) {
        const value = statuses.get(id);
        if (value?.improving !== undefined) await update(id, { improving: undefined }).catch(() => {});
        else if (value && value.status !== 'complete' && value.status !== 'error') await update(id, { status: work.reason === 'live' ? 'waiting-live' : 'queued' }).catch(() => {});
      }
    }
  }
  return {
    status: (id: string) => statuses.get(id) ?? null,
    all: () => Object.fromEntries(statuses),
    read, request, next, nextBackground, hold, process,
    fail: (id: string, error: string) => update(id, { status: 'error', progress: 0, error }),
  };
}
