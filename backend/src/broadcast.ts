import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import ffmpeg from 'ffmpeg-static';
import type { BroadcastConfigInput, BroadcastDestinationId, BroadcastIncident, BroadcastPreflight, BroadcastSession, BroadcastSinkStatus, BroadcastSnapshot } from '../../shared/broadcast.js';
import { BROADCAST_CHUNK_LIMIT, BROADCAST_INPUT_LIMIT, broadcastEncoderArguments, broadcastRtmpBridgeArguments, broadcastFailureMessage, broadcastFailureCanRetry, selectBroadcastEncoder, disableBroadcastHardware, spawnBroadcastProcess, timeout, writeBroadcastSink, type StreamEncoder, type BroadcastFailureCode, type BroadcastProcess, type BroadcastSpawn } from './broadcast-process.js';
import { openBroadcastRtmpsTransport, type BroadcastRtmpsTransport, type BroadcastTlsConnect } from './broadcast-rtmps.js';
import { normalizeInstagramStreamUrl } from './broadcast-destinations.js';
import { BroadcastInputError, writeBroadcastInput } from './broadcast-input.js';
import { createBroadcastHealth } from './broadcast-health.js';

export class BroadcastError extends Error { constructor(public status: number, message: string) { super(message); } }
const destinationId = z.enum(['youtube', 'facebook', 'instagram']);
const destinationNames = { youtube: 'YouTube', facebook: 'Facebook', instagram: 'Instagram' };
const keySchema = z.string().trim().min(1).max(2048).regex(/^[\x21-\x7e]+$/);
const streamUrlSchema = z.string().trim().max(2048).transform((value, ctx) => {
  if (!value) return undefined;
  try { return normalizeInstagramStreamUrl(value); }
  catch { ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter the Stream URL from Instagram Live Producer.' }); return z.NEVER; }
});
const inputSchema = z.object({
  profile: z.enum(['720p', '1080p']).optional(), recordOnStart: z.boolean().optional(),
  destinations: z.array(z.object({ id: destinationId, enabled: z.boolean(), streamUrl: streamUrlSchema.optional(), streamKey: keySchema.optional(), clearKey: z.boolean().optional() }).strict()).max(3).optional(),
}).strict().superRefine((value, ctx) => {
  const ids = value.destinations?.map(d => d.id) ?? [];
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Choose each destination only once.' });
  if (value.destinations?.some(d => d.clearKey && d.streamKey)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Save or clear a key, not both.' });
  if (value.destinations?.some(d => d.id !== 'instagram' && d.streamUrl !== undefined)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Only Instagram accepts a Stream URL.' });
});
/** Lumen Watch was taken out in 1.1.22. Earlier versions refuse a file without this entry, and the version an update
 * replaced can stay on the computer as the way back, so it is still written, always off. */
const watchEntry = z.object({ enabled: z.boolean() }).strict().optional().transform(() => ({ enabled: false as const }));
const configSchema = z.object({ version: z.literal(2), profile: z.enum(['720p', '1080p']), recordOnStart: z.boolean(),
  destinations: z.array(z.object({ id: destinationId, enabled: z.boolean(), key: keySchema.optional(), streamUrl: streamUrlSchema.optional() }).strict()).length(3),
  watch: watchEntry,
}).strict().refine(value => new Set(value.destinations.map(d => d.id)).size === 3 && value.destinations.every(d => d.id === 'instagram' || d.streamUrl === undefined));
const legacyConfigSchema = z.object({ version: z.literal(1), profile: z.enum(['720p', '1080p']), recordOnStart: z.boolean(),
  destinations: z.array(z.object({ id: z.enum(['youtube', 'facebook']), enabled: z.boolean(), key: keySchema.optional() }).strict()).length(2),
  watch: watchEntry,
}).strict().refine(value => new Set(value.destinations.map(d => d.id)).size === 2);
type PrivateConfig = z.infer<typeof configSchema>;
function readConfig(text: string): PrivateConfig {
  const value = JSON.parse(text);
  if (value?.version !== 1) return configSchema.parse(value);
  const legacy = legacyConfigSchema.parse(value);
  return configSchema.parse({ ...legacy, version: 2, destinations: [...legacy.destinations, { id: 'instagram', enabled: false }] });
}
const ENDPOINTS = { youtube: 'rtmps://a.rtmps.youtube.com:443/live2/', facebook: 'rtmps://live-api-s.facebook.com:443/rtmp/' } as const;
export function broadcastDestinationUrl(id: BroadcastDestinationId, key: string, streamUrl?: string): string {
  const parsed = keySchema.safeParse(key);
  // A key is opaque publisher data, not a URL. It can contain the platform's
  // query suffix, but never replace the fixed RTMPS authority or protocol.
  if (!parsed.success || /^(?:[a-z]+:|\/\/)/i.test(parsed.data) || /[#\\]/.test(parsed.data)) throw new BroadcastError(422, 'Enter a platform stream key, not a server URL.');
  let endpoint: string;
  try { endpoint = id === 'instagram' ? normalizeInstagramStreamUrl(streamUrl ?? '') : ENDPOINTS[id]; }
  catch { throw new BroadcastError(422, 'Enter the secure Stream URL from Instagram Live Producer, without the stream key.'); }
  const target = endpoint + parsed.data;
  if (!new URL(target).pathname.startsWith(new URL(endpoint).pathname)) throw new BroadcastError(422, 'Enter a valid platform stream key.');
  return target;
}
const destinationConfigured = (destination: PrivateConfig['destinations'][number]) => !!destination.key && (destination.id !== 'instagram' || !!destination.streamUrl);
const isRunning = (run: Run) => !run.stopping && ['starting', 'live'].includes(run.session.state);
interface Sink {
  status: BroadcastSinkStatus;
  process: BroadcastProcess | null;
  retry: ReturnType<typeof setTimeout> | null;
  stopped: boolean;
  starting: boolean;
  backpressureAt: number;
  failures: number;
  healthyAt: number;
  transport: BroadcastRtmpsTransport | null;
}
interface Run {
  session: BroadcastSession;
  config: PrivateConfig;
  encoder: BroadcastProcess | null;
  encoderKind: StreamEncoder | null;
  sinks: Map<string, Sink>;
  nextChunk: number;
  queuedBytes: number;
  maxInputWaitMs: number;
  ingest: Promise<unknown>;
  stopping: boolean;
  stopTask: Promise<void> | null;
  encoded: boolean;
  inputAt: number;
  outputAt: number;
  startedAt: number;
}
export async function createBroadcast(options: {
  dir: string;
  onStatus?: (snapshot: BroadcastSnapshot) => void;
  onFatal?: (sessionId: string) => void;
  /** Dependency injection for isolated child-process tests, never HTTP input. */
  spawn?: BroadcastSpawn;
  connectTls?: BroadcastTlsConnect;
}) {
  const directory = path.resolve(options.dir), configPath = path.join(directory, 'broadcast-private.json');
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await fs.chmod(directory, 0o700);
  const health = await createBroadcastHealth(directory);
  let config: PrivateConfig = { version: 2, profile: '720p', recordOnStart: false,
    destinations: [{ id: 'youtube', enabled: false }, { id: 'facebook', enabled: false }, { id: 'instagram', enabled: false }], watch: { enabled: false } };
  try { config = readConfig(await fs.readFile(configPath, 'utf8')); await fs.chmod(configPath, 0o600); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new BroadcastError(503, 'Go Live settings could not be read. The existing private settings file has been preserved.'); }
  // A stream no longer writes files. Earlier versions kept a folder for each session: only those UUID-named ones,
  // and a settings file whose saving was cut off, are cleared at startup.
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && /^broadcast_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(entry.name)) await fs.rm(path.join(directory, entry.name), { recursive: true, force: true });
    if (entry.isFile() && /^broadcast-private\.json\.[0-9a-f-]{36}\.tmp$/.test(entry.name)) await fs.unlink(path.join(directory, entry.name));
  }
  let current: Run | null = null, last: BroadcastSession | null = null, closed = false, lock: Promise<unknown> = Promise.resolve(), notifiedAt = 0;
  const serial = <T>(work: () => Promise<T>): Promise<T> => { const next = lock.then(work); lock = next.catch(() => {}); return next; };
  function preflight(): BroadcastPreflight {
    const selected = config.destinations.filter(d => d.enabled);
    const checks: BroadcastPreflight['checks'] = [
      { id: 'encoder', ok: !!ffmpeg, message: ffmpeg ? 'Local H.264/AAC encoder is available.' : 'The local encoder is unavailable.' },
      { id: 'destinations', ok: selected.length > 0, message: selected.length ? 'Stream destinations selected.' : 'Enable at least one destination.' },
      ...selected.map(d => ({ id: d.id, ok: destinationConfigured(d), message: destinationConfigured(d) ? `${destinationNames[d.id]} streaming setup is configured.` : d.id === 'instagram' && !d.streamUrl ? 'Add the Instagram Stream URL and stream key from Live Producer.' : `Add the ${destinationNames[d.id]} stream key.` })),
    ];
    return { ready: !closed && checks.every(c => c.ok), checks, estimatedUploadKbps: Math.ceil((config.profile === '1080p' ? 4660 : 2660) * selected.length * 1.15) };
  }
  function snapshot(): BroadcastSnapshot {
    return { config: { profile: config.profile, recordOnStart: config.recordOnStart,
      destinations: config.destinations.map(d => ({ id: d.id, enabled: d.enabled, configured: destinationConfigured(d), ...(d.id === 'instagram' ? { streamUrl: d.streamUrl ?? '', hasKey: !!d.key } : {}) })) },
      session: structuredClone(current?.session ?? last), preflight: preflight() };
  }
  function sessionStatus() {
    const session = current?.session ?? last;
    return session ? { id: session.id, state: session.state } : undefined;
  }
  function notify(force = false) {
    if (!force && Date.now() - notifiedAt < 500) return;
    notifiedAt = Date.now(); try { options.onStatus?.(snapshot()); } catch { /* UI callback cannot stop the media service. */ }
  }
  async function saveConfig(next: PrivateConfig) {
    const temporary = `${configPath}.${randomUUID()}.tmp`;
    try {
      const file = await fs.open(temporary, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify(next)); await file.sync(); } finally { await file.close(); }
      await fs.rename(temporary, configPath);
    } catch { throw new BroadcastError(507, 'Go Live settings could not be saved. Check station storage and try again.'); }
    finally { await fs.unlink(temporary).catch(() => {}); }
  }
  async function configure(input: BroadcastConfigInput) {
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success) throw new BroadcastError(422, parsed.error.issues.some(issue => issue.path.includes('streamUrl'))
      ? 'Enter the secure Stream URL from Instagram Live Producer, without the stream key.'
      : 'Choose supported Go Live settings and valid stream keys.');
    return serial(async () => {
      if (closed) throw new BroadcastError(503, 'Streaming service is shutting down.');
      if (current) throw new BroadcastError(409, 'Stop streaming before changing this setup.');
      const next = structuredClone(config), value = parsed.data;
      if (value.profile) next.profile = value.profile;
      if (value.recordOnStart !== undefined) next.recordOnStart = value.recordOnStart;
      for (const patch of value.destinations ?? []) {
        const target = next.destinations.find(d => d.id === patch.id)!;
        target.enabled = patch.enabled;
        if (Object.hasOwn(patch, 'streamUrl')) target.streamUrl = patch.streamUrl;
        if (patch.streamKey !== undefined) {
          // A key can be saved before the URL, but must still be a valid opaque key.
          broadcastDestinationUrl(patch.id, patch.streamKey, target.streamUrl ?? (patch.id === 'instagram' ? 'rtmps://live-upload.instagram.com:443/rtmp/' : undefined));
          target.key = patch.streamKey;
        }
        if (patch.clearKey) delete target.key;
      }
      await saveConfig(next); config = next; notify(true); return snapshot();
    });
  }
  function updateLive(run: Run) {
    if (!isRunning(run)) return;
    const live = run.encoded && [...run.sinks.values()].some(sink => sink.status.state === 'live');
    run.session.state = live ? 'live' : 'starting'; notify();
  }
  async function stopRun(run: Run, failure?: string) {
    if (run.stopTask) return run.stopTask;
    run.stopping = true; run.session.state = failure ? 'error' : 'stopping'; if (failure) run.session.error = failure;
    for (const sink of run.sinks.values()) { if (sink.retry) clearTimeout(sink.retry); sink.retry = null; }
    notify(true);
    run.stopTask = (async () => {
      // Finish the encoder first so all sinks can consume its buffered tail.
      const encoder = run.encoder;
      if (encoder) {
        encoder.input.end();
        await timeout(encoder.done, 2500).catch(() => encoder.terminate());
      }
      await Promise.all([...run.sinks.values()].map(async sink => {
        sink.stopped = true;
        const child = sink.process; if (!child) { await sink.transport?.close(); sink.transport = null; return; }
        child.input.end(); await timeout(child.done, 2000).catch(() => child.terminate()); sink.process = null;
        await sink.transport?.close(); sink.transport = null;
      }));
      for (const sink of run.sinks.values()) if (!['disabled', 'unconfigured'].includes(sink.status.state)) sink.status.state = failure ? 'error' : 'stopped';
      run.session.state = failure ? 'error' : 'stopped'; run.session.stoppedAt = new Date().toISOString(); last = structuredClone(run.session);
      if (current === run) current = null;
      notify(true);
    })();
    return run.stopTask;
  }
  function fatal(run: Run, message: string, reason: BroadcastIncident['reason'] = 'encoder-exit') {
    if (!isRunning(run)) return;
    const now = Date.now();
    health.record({ at: new Date(now).toISOString(), reason, encoder: run.encoderKind, encoderFailure: run.encoder?.failure() ?? 'unknown',
      profile: run.session.profile, destinations: run.config.destinations.filter(d => d.enabled).length,
      queuedBytes: run.queuedBytes, pendingInputBytes: run.encoder?.input.writableLength ?? 0, maxInputWaitMs: run.maxInputWaitMs,
      inputAgeMs: run.inputAt ? Math.max(0, now - run.inputAt) : null, outputAgeMs: run.outputAt ? Math.max(0, now - run.outputAt) : null });
    try { options.onFatal?.(run.session.id); } catch { /* Best-effort renderer notification. */ }
    void stopRun(run, message);
  }
  function stopIfNoDestination(run: Run) {
    const selected = [...run.sinks.values()].filter(sink => sink.status.state !== 'disabled');
    if (selected.length && selected.every(sink => sink.stopped && ['error', 'stopped'].includes(sink.status.state)) && selected.some(sink => sink.status.state === 'error')) {
      fatal(run, 'No selected destination remains connected. Stream encoding stopped to save resources; local recording and Studio are unchanged. Check the destination errors, then start again.', 'destinations-failed');
    }
  }
  function retrySink(run: Run, sink: Sink, code: BroadcastFailureCode = 'unknown') {
    if (!isRunning(run) || sink.stopped || sink.retry) return;
    sink.healthyAt = 0; sink.failures++;
    if (!broadcastFailureCanRetry(code, sink.failures)) {
      sink.stopped = true; sink.status.state = 'error'; sink.status.error = `${broadcastFailureMessage(code)} Automatic retries paused.`;
      updateLive(run); notify(true); stopIfNoDestination(run); return;
    }
    sink.status.state = 'retrying'; sink.status.retries++; sink.status.error = `${broadcastFailureMessage(code)} Retrying independently.`;
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(5, sink.status.retries - 1));
    sink.retry = setTimeout(() => { sink.retry = null; launchSink(run, sink); }, delay); sink.retry.unref(); updateLive(run); notify(true);
  }
  function healthySink(sink: Sink) {
    if (!sink.healthyAt) sink.healthyAt = Date.now();
    // A first accepted frame is not a stable connection: repeated short-lived
    // publishes must eventually pause rather than resetting the retry budget.
    if (Date.now() - sink.healthyAt >= 30_000) sink.failures = 0;
  }
  function loseSink(run: Run, sink: Sink, child: BroadcastProcess, code = child.failure()) {
    if (sink.process !== child) return;
    const transport = sink.transport; sink.transport = null;
    const transportCode = transport?.failure();
    const failure = transportCode && transportCode !== 'unknown' ? transportCode : code;
    void transport?.close(); sink.process = null; void child.terminate(); retrySink(run, sink, failure);
  }
  async function launchSink(run: Run, sink: Sink) {
    if (!isRunning(run) || sink.stopped || sink.process || sink.starting) return;
    sink.starting = true; sink.status.state = 'connecting'; sink.status.error = undefined; sink.backpressureAt = 0; sink.healthyAt = 0;
    try {
      const destination = run.config.destinations.find(d => d.id === sink.status.id)!;
      const transport = await openBroadcastRtmpsTransport(broadcastDestinationUrl(destination.id, destination.key!, destination.streamUrl), {
        connectTls: options.connectTls, onFailure: code => {
          const child = sink.process;
          if (sink.transport === transport && child) loseSink(run, sink, child, code);
        },
      });
      if (!isRunning(run) || sink.stopped) { await transport.close(); return; }
      sink.transport = transport;
      const child = spawnBroadcastProcess(broadcastRtmpBridgeArguments(transport.url, transport.tcUrl), value => {
        if (sink.process !== child || sink.stopped || !isRunning(run)) return;
        if (Number(value.out_time_us) > 0 || Number(value.out_time_ms) > 0) { healthySink(sink); sink.status.state = 'live'; sink.status.error = undefined; updateLive(run); }
      }, options.spawn);
      sink.process = child; child.output.resume();
      void child.done.then(() => loseSink(run, sink, child));
    } catch { await sink.transport?.close(); sink.transport = null; retrySink(run, sink); }
    finally { sink.starting = false; }
    notify(true);
  }
  async function start() {
    return serial(async () => {
      if (closed) throw new BroadcastError(503, 'Streaming service is shutting down.');
      if (current) throw new BroadcastError(409, 'A stream is already in progress.');
      const checks = preflight(); if (!checks.ready) throw new BroadcastError(409, checks.checks.find(c => !c.ok)?.message ?? 'Complete Go Live setup first.');
      const disk = await fs.statfs(directory); if (disk.bavail * disk.bsize < 256 * 1024 * 1024) throw new BroadcastError(507, 'Free some station storage before going live.');
      const id = `broadcast_${randomUUID()}`, startedAt = Date.now();
      const destinations: BroadcastSinkStatus[] = config.destinations.map(d => ({ id: d.id, state: d.enabled ? 'connecting' : 'disabled', retries: 0, bytes: 0 }));
      const session: BroadcastSession = { id, profile: config.profile, state: 'starting', startedAt: new Date(startedAt).toISOString(), chunks: 0, bytes: 0, destinations };
      let run: Run;
      try {
        run = { session, config: structuredClone(config), encoder: null, encoderKind: null, sinks: new Map(), nextChunk: 0, queuedBytes: 0, maxInputWaitMs: 0, ingest: Promise.resolve(),
          stopping: false, stopTask: null, encoded: false, inputAt: 0, outputAt: 0, startedAt };
        current = run;
        for (const status of destinations) {
          const sink: Sink = { status, process: null, retry: null, stopped: status.state === 'disabled', starting: false, backpressureAt: 0, failures: 0, healthyAt: 0, transport: null }; run.sinks.set(status.id, sink);
          if (!sink.stopped) launchSink(run, sink);
        }
        notify(true); return structuredClone(session);
      } catch { throw new BroadcastError(503, 'The local stream encoder could not start.'); }
    });
  }
  // Choose the pipeline from the first authenticated media chunk. A renderer
  // can use the compatibility path if its hardware encoder fails to start.
  async function openEncoder(run: Run, workerEncoded: boolean) {
    const kind = workerEncoded ? 'worker-h264' : await selectBroadcastEncoder(run.session.profile);
    if (!isRunning(run)) throw new BroadcastError(409, 'This streaming session has stopped.');
    const encoder = spawnBroadcastProcess(broadcastEncoderArguments(run.session.profile, kind), value => {
      if (!isRunning(run)) return;
      if (Number(value.frame) > 0) run.encoded = true;
      updateLive(run);
    }, options.spawn);
    run.encoder = encoder;
    run.encoderKind = kind;
    const usesNativeEncoder = kind === 'mediafoundation' || kind === 'videotoolbox';
    encoder.output.on('data', (bytes: Buffer) => {
      if (current !== run) return;
      run.outputAt = Date.now();
      for (const sink of run.sinks.values()) {
        const child = sink.process; if (!child || sink.stopped) continue;
        const accepted = writeBroadcastSink(child.input, bytes, error => {
          // A large write can cross the high-water mark every time, even if
          // it drains between frames. Retry only after sustained lack of progress.
          if (!error && sink.process === child && sink.backpressureAt) {
            sink.backpressureAt = child.input.writableNeedDrain ? Date.now() : 0;
          }
        });
        if (!accepted) { loseSink(run, sink, child, 'backpressure'); continue; }
        sink.status.bytes += bytes.length;
        if (child.input.writableNeedDrain) sink.backpressureAt ||= Date.now(); else sink.backpressureAt = 0;
      }
    });
    void encoder.done.then(() => {
      if (!isRunning(run)) return;
      if (usesNativeEncoder) disableBroadcastHardware(run.session.profile);
      fatal(run, usesNativeEncoder ? 'The hardware encoder became unavailable. Restart only the stream to use compatible software; local recording and Studio are unchanged.' : 'The stream encoder stopped. Local recording and Studio remain independent.');
    });
    return encoder;
  }
  async function chunk(id: string, sequence: number, bytes: Buffer, workerEncoded = false) {
    const run = current;
    if (!run || id !== run.session.id || !isRunning(run)) throw new BroadcastError(409, 'This streaming session is not accepting media.');
    if (!Number.isInteger(sequence) || sequence < 0 || sequence > 2_147_483_647) throw new BroadcastError(422, 'Invalid stream chunk sequence.');
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > BROADCAST_CHUNK_LIMIT) throw new BroadcastError(413, 'Choose a stream chunk between 1 byte and 8 MiB.');
    if (sequence < run.nextChunk) return { nextSequence: run.nextChunk };
    if (run.queuedBytes + bytes.length > BROADCAST_INPUT_LIMIT) { fatal(run, 'The stream input queue is full. Local recording continues independently.', 'input-backlog'); throw new BroadcastError(429, 'The stream input queue is full.'); }
    run.queuedBytes += bytes.length;
    const operation = run.ingest.then(async () => {
      if (!isRunning(run)) throw new BroadcastError(409, 'This streaming session has stopped.');
      if (sequence < run.nextChunk) return { nextSequence: run.nextChunk };
      if (sequence !== run.nextChunk) throw new BroadcastError(409, `Expected stream chunk ${run.nextChunk}.`);
      if (run.encoder && (run.encoderKind === 'worker-h264') !== workerEncoded) throw new BroadcastError(409, 'Stream format changed mid-session.');
      const writingAt = Date.now();
      try {
        const encoder = run.encoder ?? await openEncoder(run, workerEncoded);
        await writeBroadcastInput(encoder.input, bytes, { limit: BROADCAST_INPUT_LIMIT, progress: () => run.outputAt });
        run.maxInputWaitMs = Math.max(run.maxInputWaitMs, Date.now() - writingAt);
      } catch (error) {
        run.maxInputWaitMs = Math.max(run.maxInputWaitMs, Date.now() - writingAt);
        const hardwareFailed = run.encoderKind === 'videotoolbox' || run.encoderKind === 'mediafoundation';
        if (hardwareFailed && isRunning(run)) disableBroadcastHardware(run.session.profile);
        const reason = error instanceof BroadcastInputError ? error.reason : 'encoder-exit';
        const message = reason === 'input-stalled' ? 'The local stream encoder stopped draining media. Close competing streaming or encoding apps and retry. Local recording continues independently.'
          : reason === 'input-backlog' ? 'The local stream input queue filled up. Local recording continues independently.'
            : hardwareFailed ? 'The hardware encoder stopped accepting media. Restart only the stream to use compatible software; local recording is unchanged.'
              : 'The local stream encoder stopped accepting media. Check Program health for the failure details. Local recording continues independently.';
        fatal(run, message, reason);
        throw new BroadcastError(503, 'Stream media could not be accepted.');
      }
      run.nextChunk++; run.session.chunks++; run.session.bytes += bytes.length; run.inputAt = Date.now(); run.session.lastChunkAt = new Date(run.inputAt).toISOString(); notify();
      return { nextSequence: run.nextChunk };
    });
    run.ingest = operation.catch(() => {});
    try { return await operation; } finally { run.queuedBytes -= bytes.length; }
  }
  async function stop() { return serial(async () => { const run = current; if (run) await stopRun(run); return snapshot(); }); }
  async function error(id: string, _message?: string) { const run = current; if (run?.session.id === id) { fatal(run, 'The Program media connection was interrupted. Studio and local recording are unchanged.', 'source-stalled'); await run.stopTask; } return snapshot(); }
  function getSink(id: string) {
    const run = current, sink = run?.sinks.get(id);
    if (!run || !isRunning(run) || !sink) throw new BroadcastError(409, 'No active stream destination was found.');
    return { run, sink };
  }
  async function stopDestination(id: string) {
    return serial(async () => {
    const { run, sink } = getSink(id); sink.stopped = true; if (sink.retry) clearTimeout(sink.retry); sink.retry = null;
    const child = sink.process; sink.process = null; sink.status.state = 'stopped'; if (child) await child.terminate();
    await sink.transport?.close(); sink.transport = null;
    updateLive(run); notify(true); return snapshot();
    });
  }
  async function retryDestination(id: string) {
    return serial(async () => {
    const { run, sink } = getSink(id);
    if (!run.config.destinations.some(d => d.id === id && d.enabled && d.key)) throw new BroadcastError(409, 'This destination was not enabled for this stream.');
    const child = sink.process; sink.process = null; if (child) await child.terminate(); if (sink.retry) clearTimeout(sink.retry); sink.retry = null;
    await sink.transport?.close(); sink.transport = null;
    sink.stopped = false; sink.status.error = undefined; sink.failures = 0;
    launchSink(run, sink); notify(true); return snapshot();
    });
  }
  const watchdog = setInterval(() => {
    const run = current; if (!run || !isRunning(run)) return;
    if (Date.now() - (run.inputAt || run.startedAt) > 20_000) { fatal(run, 'No Program media arrived within 20 seconds. Local recording remains independent.', 'source-stalled'); return; }
    if (run.inputAt && Date.now() - (run.outputAt || run.startedAt) > 20_000) { fatal(run, 'The encoder stopped producing frames. Local recording remains independent.', 'input-stalled'); return; }
    for (const sink of run.sinks.values()) if (sink.process && sink.backpressureAt && Date.now() - sink.backpressureAt > 8000) loseSink(run, sink, sink.process, 'backpressure');
  }, 500); watchdog.unref();
  async function close() { closed = true; clearInterval(watchdog); await stop(); await lock; await health.flush(); }
  return { snapshot, sessionStatus, preflight, configure, start, chunk, error, stop, retryDestination, stopDestination, close,
    diagnostics: () => ({ encoder: current?.encoderKind ?? null, queuedBytes: current?.queuedBytes ?? 0,
      pendingInputBytes: current?.encoder?.input.writableLength ?? 0, maxInputWaitMs: current?.maxInputWaitMs ?? 0, lastFailure: health.latest() }) };
}
