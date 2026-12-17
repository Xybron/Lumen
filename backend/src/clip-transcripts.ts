import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import os from 'node:os';
import { spawn, type ChildProcess } from 'node:child_process';
import { z } from 'zod';
import { atomicWriteJson } from './atomic.js';
import { DATA_DIR } from './paths.js';
import { listeningModel } from '../../shared/listening-models.js';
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
/** The listening model the operator chose, else Base English; null when none is installed. */
export async function whisperModel(dataDir = DATA_DIR): Promise<string | null> {
  const paths = whisperPaths(dataDir);
  if (paths.customModel) return await exists(paths.customModel) ? paths.customModel : null;
  const candidates: string[] = [];
  try { const chosen = listeningModel(JSON.parse(await fs.readFile(paths.settingsFile, 'utf8')).modelId); if (chosen) candidates.push(chosen.filename); } catch { /* First run: Base. */ }
  candidates.push(listeningModel('base.en')?.filename ?? 'ggml-base.en.bin', 'ggml-base.en.bin');
  for (const name of candidates) { const file = path.join(paths.modelDir, name); if (await exists(file)) return file; }
  return null;
}

interface WhisperToken { word?: unknown; start?: unknown; end?: unknown }
/**
 * Whisper reports sub-word tokens (" I", "'m"). A token beginning with a space
 * starts a new word; others join the previous word. Bracketed or parenthesised
 * annotations ([BLANK_AUDIO], (music)) are dropped, including multi-token ones.
 */
export function mergeWhisperWords(response: unknown, offsetMs: number): ClipTranscriptWord[] {
  const segments = (response as { segments?: { words?: WhisperToken[]; text?: unknown; start?: unknown; end?: unknown }[] })?.segments;
  if (!Array.isArray(segments)) return [];
  const words: ClipTranscriptWord[] = [];
  let current: ClipTranscriptWord | null = null, depth = 0, skipping = false;
  const finish = () => {
    if (current && !skipping) {
      const text = current.text.trim();
      if (text && /[\p{L}\p{N}]/u.test(text)) words.push({ text, startMs: current.startMs, endMs: Math.max(current.startMs, current.endMs) });
    }
    current = null; skipping = false;
  };
  for (const segment of segments) {
    const tokens = Array.isArray(segment.words) ? segment.words : [];
    for (const token of tokens) {
      if (typeof token.word !== 'string' || typeof token.start !== 'number' || typeof token.end !== 'number' || !Number.isFinite(token.start) || !Number.isFinite(token.end)) continue;
      const raw = token.word, start = Math.round(offsetMs + token.start * 1000), end = Math.round(offsetMs + token.end * 1000);
      if (/^\s*\[_/.test(raw) || /^\s*<\|/.test(raw)) continue;
      const opens = (raw.match(/[[(]/g) ?? []).length, closes = (raw.match(/[\])]/g) ?? []).length;
      const startsWord = /^\s/.test(raw) || !current;
      if (startsWord) { finish(); current = { text: raw, startMs: start, endMs: end }; skipping = depth > 0 || opens > 0; }
      else { current!.text += raw; current!.endMs = end; if (depth > 0 || opens > 0) skipping = true; }
      depth = Math.max(0, depth + opens - closes);
    }
    finish();
  }
  finish();
  return words;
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

export interface TranscriptWork { process: MediaProcess | null; reason: 'live' | 'cancel' | 'shutdown' | null }
export class TranscriptUnavailableError extends Error {}

/** Transcript files and status. The caller's single media worker runs `process` one job at a time. */
export async function createClipTranscripts(options: { dir: string; dataDir?: string }) {
  const dir = options.dir, statusFile = path.join(dir, 'status.json');
  await fs.mkdir(dir, { recursive: true });
  const statuses = new Map<string, ClipTranscriptStatus>();
  const partial = new Map<string, { done: number; words: ClipTranscriptWord[] }>();
  try {
    const saved = JSON.parse(await fs.readFile(statusFile, 'utf8')) as Record<string, ClipTranscriptStatus>;
    for (const [id, value] of Object.entries(saved)) {
      if (!recordingId.safeParse(id).success || !value || typeof value !== 'object') continue;
      // Unfinished work resumes on the next idle station; it is derived, user-requested data.
      const status = ['transcribing', 'waiting-live'].includes(value.status) ? 'queued' : value.status;
      statuses.set(id, { ...value, recordingId: id, status, progress: status === 'complete' ? 1 : status === 'queued' ? 0 : value.progress, waitMessage: undefined });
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
    statuses.set(id, next); await persist(); return next;
  };

  async function read(id: string): Promise<ClipTranscript | null> {
    try { return JSON.parse(await fs.readFile(file(id), 'utf8')) as ClipTranscript; } catch { return null; }
  }
  async function request(id: string, retry = false, protectedNow = false): Promise<ClipTranscriptStatus> {
    const current = statuses.get(id);
    if (current && ['queued', 'waiting-live', 'transcribing'].includes(current.status)) return current;
    if (current?.status === 'complete' && !retry && await exists(file(id))) return current;
    partial.delete(id);
    return update(id, { status: protectedNow ? 'waiting-live' : 'queued', progress: 0, wordCount: undefined });
  }
  function next() { return [...statuses.values()].find(value => value.status === 'queued' || value.status === 'waiting-live')?.recordingId ?? null; }
  async function hold(id: string) { const value = statuses.get(id); if (value?.status === 'queued') await update(id, { status: 'waiting-live' }); }

  /**
   * One recording, chunk by chunk. Completed chunks survive a live pause within
   * this station run, so a long sermon does not restart from the beginning.
   */
  async function process(work: TranscriptWork, id: string, source: string, durationMs: number, isProtected: () => boolean): Promise<void> {
    const stopped = () => { if (isProtected()) work.reason ??= 'live'; return !!work.reason; };
    let server: ChildProcess | null = null, workDir: string | null = null;
    const controller = new AbortController();
    try {
      if (stopped()) return;
      const paths = whisperPaths(options.dataDir), model = await whisperModel(options.dataDir);
      if (!await exists(paths.executable)) throw new TranscriptUnavailableError('The station speech engine is not installed. Install Local listening in Settings, then try again.');
      if (!model) throw new TranscriptUnavailableError('No speech model is installed on this station. Install a Local listening model in Settings, then try again.');
      const disk = await fs.statfs(dir);
      if (disk.bavail * disk.bsize < 512 * 1024 * 1024) throw new TranscriptUnavailableError('Not enough free space to transcribe. Free some station storage and try again.');
      await update(id, { status: 'transcribing', waitMessage: undefined });
      workDir = await fs.mkdtemp(path.join(dir, 'work-'));
      const port = await freePort(), threads = String(Math.max(2, Math.min(4, Math.floor(os.cpus().length / 2))));
      server = spawn(paths.executable, ['--host', '127.0.0.1', '--port', String(port), '-m', model, '-t', threads, '--no-fallback', '--suppress-nst'], { stdio: ['ignore', 'ignore', 'pipe'] });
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
        try { if ((await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch { /* Loading the model. */ }
        if (Date.now() > deadline) throw new Error('The speech engine did not start in time.');
        await new Promise(resolve => setTimeout(resolve, 400));
      }
      const chunks = transcriptChunks(durationMs), state = partial.get(id) ?? { done: 0, words: [] };
      partial.set(id, state);
      const language = path.basename(model).includes('.en.') ? 'en' : 'auto';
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
        form.append('response_format', 'verbose_json'); form.append('temperature', '0'); form.append('temperature_inc', '0');
        form.append('language', language); form.append('translate', 'false'); form.append('no_language_probabilities', 'true');
        const response = await fetch(`http://127.0.0.1:${port}/inference`, { method: 'POST', body: form, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15 * 60_000)]) });
        if (!response.ok) throw new Error(`The speech engine could not read part of this recording (${response.status}).`);
        const words = mergeWhisperWords(await response.json(), chunk.startMs).filter(word => word.startMs >= chunk.keepFrom && word.startMs < chunk.keepTo);
        await fs.unlink(wav).catch(() => {});
        if (stopped()) return;
        state.words.push(...words); state.done = index + 1;
        await update(id, { progress: Math.min(.99, state.done / chunks.length) });
      }
      const transcript: ClipTranscript = { recordingId: id, language, model: path.basename(model), createdAt: new Date().toISOString(), durationMs: Math.round(durationMs), words: state.words };
      await atomicWriteJson(file(id), transcript);
      partial.delete(id);
      await update(id, { status: 'complete', progress: 1, wordCount: transcript.words.length });
    } catch (error) {
      if (!work.reason) {
        partial.delete(id);
        const message = error instanceof TranscriptUnavailableError ? error.message : 'Transcription could not finish. The recording is unchanged. Try again.';
        console.warn('[clips] Transcript failed:', id, (error as Error).message);
        await update(id, { status: 'error', progress: 0, error: message });
      }
    } finally {
      controller.abort();
      if (server && server.exitCode === null) {
        const child = server;
        child.kill('SIGTERM');
        const timer = setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 1500); timer.unref();
      }
      if (workDir) await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
      if (work.reason === 'live' || work.reason === 'shutdown') {
        const value = statuses.get(id);
        if (value && value.status !== 'complete' && value.status !== 'error') await update(id, { status: work.reason === 'live' ? 'waiting-live' : 'queued' }).catch(() => {});
      }
    }
  }
  return {
    status: (id: string) => statuses.get(id) ?? null,
    all: () => Object.fromEntries(statuses),
    read, request, next, hold, process,
    fail: (id: string, error: string) => update(id, { status: 'error', progress: 0, error }),
  };
}
