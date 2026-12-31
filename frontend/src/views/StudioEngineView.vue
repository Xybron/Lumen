<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { StudioCompositor } from '@/lib/studio/compositor';
import { StudioSignal, StudioPeer } from '@/lib/studio/signal';
import { RemotePeers } from '@/lib/studio/remote-peer';
import { EncodedRate } from '@/lib/studio/encoded-rate';
import { studioRequest } from '@/lib/studio/api';
import type { ProductionState, StudioSignalMessage, StudioRecording } from '../../../shared/production';
import { StudioBroadcastRecorder } from '@/lib/studio/broadcast-recorder';
import { ProgramBroadcastCapture } from '@/lib/studio/broadcast-capture';
import { prepareProgramMedia } from '@/lib/studio/program-readiness';
import { OutputEncodingPolicy } from '@/lib/studio/output-encoding';
import { sceneFonts } from '@/lib/studio/scene-fonts';
import { fontsReady } from '@/lib/fonts';
import { peerOperations } from '@/lib/studio/peer-operation-diagnostics';
import { createRendererHeartbeat } from '@/lib/studio/renderer-heartbeat';

const message = ref('Starting production renderer…');
let compositor: StudioCompositor | null = null;
let signal: StudioSignal | null = null;
const peers = new Map<string, StudioPeer>();
let phones: RemotePeers | null = null;
const closedPeers: Array<{ peerId: string; key: string; closedAt: number; state: RTCPeerConnectionState;
  videoEncoding: StudioPeer['videoEncodingDiagnostic'] }> = [];
const outputEncodingPolicy = new OutputEncodingPolicy();
const inputOwners = new Map<string, StudioPeer>();
let recorder: MediaRecorder | null = null;
let currentRecording: StudioRecording | null = null;
let recordingDiagnostic: (() => object) | null = null;
/** The pictures that really get into the recording and into the stream. */
let recorded: EncodedRate | null = null, streamed: EncodedRate | null = null;
const startupController = new AbortController();
const heartbeat = createRendererHeartbeat({
  send: async abort => {
    const status = compositor!.status();
    // Keep liveness on the authenticated signaling connection, away from the
    // HTTP pool used by media reads and recording uploads. HTTP is a bounded
    // fallback while that connection opens or reconnects.
    if (signal?.sendHeartbeat(status)) return;
    await studioRequest('/engine/heartbeat', { method: 'POST', body: JSON.stringify(status), signal: abort });
  },
  onError: error => console.warn('Renderer heartbeat:', error),
  signal: startupController.signal,
});
const broadcast = new ProgramBroadcastCapture({
  createRecorder: (stream, profile) => { streamed = new EncodedRate(); return new StudioBroadcastRecorder(stream, profile); },
  onDelivered: data => streamed?.add(data),
  upload: (id, sequence, data, abort) => studioRequest(`/engine/broadcast/${id}/chunks/${sequence}`, {
    method: 'PUT', headers: { 'Content-Type': data.type === 'video/x-matroska' ? data.type : 'application/octet-stream' }, body: data, signal: abort,
  }),
  onFailure: (id, error) => studioRequest(`/engine/broadcast/${id}/error`, {
    method: 'POST', body: JSON.stringify({ error }), signal: AbortSignal.timeout(8000),
  }),
});

/** The share of Program's pictures that the recording and the stream get, the lower of both. */
function keptPictures() {
  const fps = compositor!.timing.fps, shares = [
    recorder?.state === 'recording' && recorded?.rate != null ? recorded.rate / fps : null,
    broadcast.activeId && streamed?.rate != null ? streamed.rate / Math.min(fps, compositor!.broadcastFrameRate ?? 30) : null,
  ].filter(share => share !== null);
  return fps && shares.length ? Math.min(...shares) : null;
}

// Windows and phones that show the same output share one capture of it.
function releaseOutput(outputId: string) {
  if (!phones?.uses(outputId) && ![...peers.values()].some(p => p.key === `out:${outputId}`)) compositor?.releaseOutput(outputId);
}

function closePeer(key: string, preserveOutput = false) {
  const peer = peers.get(key);
  if (!peer) return;
  peers.delete(key);
  peer.pc.ontrack = null; peer.pc.onconnectionstatechange = null;
  const sourceId = peer.key.startsWith('in:') ? peer.key.slice(3) : null;
  if (sourceId && inputOwners.get(sourceId) === peer) {
    inputOwners.delete(sourceId); compositor?.bank.setStream(sourceId, null);
  }
  // Replacement must retain the original failed encoder's last observed state.
  closedPeers.push({ peerId: peer.peerId, key: peer.key, closedAt: Date.now(), state: peer.pc.connectionState,
    videoEncoding: peer.videoEncodingDiagnostic });
  if (closedPeers.length > 12) closedPeers.shift();
  peer.close();
  if (!preserveOutput && peer.key.startsWith('out:')) releaseOutput(peer.key.slice(4));
}

async function offerOutput(peerId: string, outputKey: string, outputId: string, compactProgram = false) {
  if (!compositor || !signal) return;
  const key = `${peerId}:${outputKey}`;
  const previous = peers.get(key);
  const policy = outputEncodingPolicy.configuration(key, outputId, compactProgram, previous?.preferredVideoStartupFailed);
  // Replacing an encoder must keep the shared compositor canvas and tracks.
  closePeer(key, true);
  const peer = new StudioPeer(signal, peerId, outputKey); peers.set(key, peer);
  peer.onPreferredVideoStartupFailed = () => {
    if (peers.get(key) !== peer) return;
    void offerOutput(peerId, outputKey, outputId, compactProgram).catch(error => console.error('Output codec recovery:', error));
  };
  try { await peer.offer(compositor.stream(outputId), policy.encoding, policy.codec, policy.degradationPreference); }
  catch (error) { if (peers.get(key) === peer) closePeer(key); throw error; }
}

/** Scenes with a new font wait until it is here, so the audience never sees them in another one first.
 * Messages after them wait too: they may count on what those scenes changed. */
let fontTurn: Promise<unknown> | null = null;
function receiveInOrder(m: StudioSignalMessage) {
  const fonts = m.state ? fontsReady(sceneFonts(m.state)) : null;
  if (!fontTurn && !fonts) return receive(m);
  const turn = fontTurn = Promise.all([fontTurn, fonts]);
  return turn.then(() => { if (fontTurn === turn) fontTurn = null; return receive(m); });
}
async function receive(m: StudioSignalMessage) {
  if (!compositor || !signal) return;
  if (m.state) compositor.update(m.state);
  if (m.t === 'connected') {
    (window as unknown as { __lumenRendererReady: boolean }).__lumenRendererReady = true;
  }
  const key = `${m.peerId}:${m.key}`;
  if (m.t === 'watch' && m.peerId && m.key && m.outputId) {
    await offerOutput(m.peerId, m.key, m.outputId, m.compactProgram);
  } else if (m.t === 'publish' && m.peerId && m.key && m.sourceId) {
    closePeer(key);
    const peer = new StudioPeer(signal, m.peerId, m.key); peers.set(key, peer);
    const sourceId = m.sourceId, stream = new MediaStream();
    inputOwners.set(sourceId, peer);
    const current = () => peers.get(key) === peer && inputOwners.get(sourceId) === peer;
    peer.pc.ontrack = e => {
      if (!current()) return;
      // Retain a single stream for the lifetime of this peer, including senders
      // that omit stream IDs. Audio and video must not replace each other.
      if (!stream.getTracks().includes(e.track)) stream.addTrack(e.track);
      compositor?.bank.setStream(sourceId, stream);
    };
    peer.pc.onconnectionstatechange = () => {
      if (!current()) return;
      if (['failed', 'closed', 'disconnected'].includes(peer.pc.connectionState)) compositor?.bank.setStream(sourceId, null);
      else if (peer.pc.connectionState === 'connected' && stream.getTracks().length) compositor?.bank.setStream(sourceId, stream);
    };
  } else if (m.t === 'signal') await peers.get(key)?.receive(m);
  else if (m.t === 'unwatch' || m.t === 'unpublish') { outputEncodingPolicy.forget(key); closePeer(key); }
  else if (m.t === 'peer-left') {
    if (m.peerId) outputEncodingPolicy.forgetPeer(m.peerId);
    for (const [id, peer] of peers) { if (peer.peerId === m.peerId) closePeer(id); }
  }
  else if (m.t === 'record-start' && m.recording) startRecording(m.recording);
  else if (m.t === 'record-stop' && m.recording?.id === currentRecording?.id && recorder?.state !== 'inactive') recorder?.stop();
  else if (m.t === 'broadcast-start' && m.broadcast) {
    const profile = m.broadcast.profile;
    broadcast.start(m.broadcast.id, () => compositor!.broadcastStream(profile), profile);
  }
  else if (m.t === 'broadcast-stop') broadcast.stop(m.broadcast?.id);
}

function startRecording(recording: StudioRecording) {
  if (recorder || !compositor) return;
  currentRecording = recording;
  let sequence = 0, queuedBytes = 0, failed = '', chain = Promise.resolve();
  let savedChunks = 0, producedBytes = 0, emptyChunks = 0, lastChunkAt = 0, uploadStartedAt = 0, uploadAttempts = 0;
  const started = performance.now();
  try {
    const mimeType = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
    if (!mimeType) throw new Error('This renderer does not support WebM recording.');
    recorder = new MediaRecorder(compositor.stream('program'), { mimeType, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 192_000 });
    const active = recorder, counted = recorded = new EncodedRate();
    // Read on demand; no extra timer, frame work or media copies. Retain the
    // last attempt so an encoder stall differs from a stalled storage upload.
    recordingDiagnostic = () => ({
      encoderState: active.state, mimeType: active.mimeType, ageMs: performance.now() - started,
      producedChunks: sequence, producedBytes, emptyChunks, savedChunks, queuedBytes, uploadAttempts,
      lastChunkAgeMs: lastChunkAt ? performance.now() - lastChunkAt : null,
      uploadPendingMs: uploadStartedAt ? performance.now() - uploadStartedAt : null,
      failed: !!failed, picturesPerSecond: counted.rate,
      tracks: active.stream.getTracks().map(track => ({ kind: track.kind, enabled: track.enabled, muted: track.muted, state: track.readyState })),
    });
    active.ondataavailable = e => {
      if (!e.data.size) { emptyChunks++; return; }
      const index = sequence++;
      producedBytes += e.data.size; lastChunkAt = performance.now(); counted.add(e.data);
      queuedBytes += e.data.size;
      if (queuedBytes > 128 * 1024 * 1024) {
        failed = 'Recording storage is too slow. Saved chunks can be recovered.';
        if (active.state !== 'inactive') active.stop();
      }
      chain = chain.then(async () => {
        if (failed) return;
        for (let attempt = 0; ; attempt++) {
          try {
            uploadStartedAt = performance.now(); uploadAttempts++;
            await studioRequest(`/engine/recordings/${recording.id}/chunks/${index}`, {
              method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: e.data,
            });
            queuedBytes -= e.data.size; savedChunks++; break;
          } catch (error) {
            if (attempt >= 4) throw error;
            await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
          } finally { uploadStartedAt = 0; }
        }
      }).catch(error => {
        failed = `Recording upload failed: ${(error as Error).message}`;
        if (active.state !== 'inactive') active.stop();
      });
    };
    active.onerror = () => { failed = 'The video encoder failed. Recover the saved recording chunks.'; if (active.state !== 'inactive') active.stop(); };
    active.onstop = () => {
      const durationMs = performance.now() - started;
      void chain.then(async () => {
        if (failed) await studioRequest(`/engine/recordings/${recording.id}/error`, { method: 'POST', body: JSON.stringify({ error: failed.slice(0, 500) }) });
        else await studioRequest(`/engine/recordings/${recording.id}/finish`, { method: 'POST', body: JSON.stringify({ durationMs }) });
      }).catch(async error => {
        await studioRequest(`/engine/recordings/${recording.id}/error`, { method: 'POST', body: JSON.stringify({ error: String(error).slice(0, 500) }) }).catch(() => {});
      }).finally(() => { recorder = null; currentRecording = null; });
    };
    active.start(2000);
  } catch (error) {
    recorder = null; currentRecording = null;
    void studioRequest(`/engine/recordings/${recording.id}/error`, { method: 'POST', body: JSON.stringify({ error: String(error).slice(0, 500) }) });
  }
}

onMounted(async () => {
  try {
    const state = await studioRequest<ProductionState>('/engine/bootstrap');
    await Promise.all([document.fonts.ready, fontsReady(sceneFonts(state), 3000)]);
    const prepared = await prepareProgramMedia(() => new StudioCompositor(state), { signal: startupController.signal });
    compositor = prepared.program;
    compositor.onVideoEnd = () => heartbeat.beat();
    (window as unknown as { __lumenDiagnostics: () => Promise<unknown> }).__lumenDiagnostics = async () => ({
      renderedOutputs: compositor?.renderedOutputs,
      timing: compositor && { fps: compositor.timing.fps, pauses: compositor.timing.pauses,
        longestPauseMs: compositor.timing.longestPauseMs, lastPauseAt: compositor.timing.lastPauseAt,
        longestDrawMs: compositor.timing.longestDrawMs, slowDraws: compositor.timing.slowDraws,
        lastSlowDrawAt: compositor.timing.lastSlowDrawAt },
      heartbeatTiming: heartbeat.timing,
      peerOperations: peerOperations.snapshot(),
      closedPeers: closedPeers.map(peer => ({ ...peer, videoEncoding: { ...peer.videoEncoding } })),
      phones: phones?.diagnostic,
      audioState: compositor?.audio.state, audioTime: compositor?.audio.currentTime,
      mediaStartup: { attempts: prepared.attempts, waitMs: prepared.waitMs },
      recording: { id: currentRecording?.id ?? null, state: recorder?.state ?? null, ...recordingDiagnostic?.() },
      broadcast: { id: broadcast.activeId, queuedBytes: broadcast.queuedBytes,
        capture: broadcast.settings ? { ...broadcast.settings, videoEncoder: broadcast.videoEncoder, effectiveFrameRate: compositor?.broadcastFrameRate, picturesPerSecond: streamed?.rate ?? null } : null },
      inputs: [...(compositor?.bank.inputs.values() ?? [])].map(input => ({
        id: input.source.id, kind: input.source.kind, gain: input.gain.gain.value,
        tracks: input.stream?.getTracks().map(t => ({ kind: t.kind, enabled: t.enabled, muted: t.muted, state: t.readyState })),
      })),
      peers: await Promise.all([...peers.values()].map(async peer => {
        const stats: unknown[] = [], codecs: unknown[] = [];
        let videoScale: number | undefined, videoMaxBitrate: number | undefined, videoDegradationPreference: RTCDegradationPreference | undefined;
        try {
          (await peer.pc.getStats()).forEach(s => {
            // RTP reports retain encoderImplementation/powerEfficientEncoder
            // when the browser exposes them; codecId resolves through codecs.
            if (s.type === 'inbound-rtp' || s.type === 'outbound-rtp') stats.push(s);
            else if (s.type === 'codec') codecs.push(s);
          });
          const sender = peer.pc.getSenders().find(sender => sender.track?.kind === 'video');
          if (sender) {
            const parameters = sender.getParameters(), encoding = parameters.encodings?.[0];
            videoScale = encoding?.scaleResolutionDownBy ?? 1;
            videoMaxBitrate = encoding?.maxBitrate;
            videoDegradationPreference = parameters.degradationPreference;
          }
        } catch { /* A viewer can disconnect during the sample. */ }
        return { peerId: peer.peerId, key: peer.key, state: peer.pc.connectionState, stats, codecs, videoScale, videoMaxBitrate, videoDegradationPreference,
          videoEncoding: { ...peer.videoEncodingDiagnostic, retryReason: outputEncodingPolicy.reason(`${peer.peerId}:${peer.key}`) } };
      })),
    });
    signal = new StudioSignal();
    signal.subscribe(m => { void receiveInOrder(m).catch(e => console.error('Renderer signaling:', e)); });
    signal.onDisconnected = () => { broadcast.stop(); outputEncodingPolicy.clear(); for (const id of peers.keys()) closePeer(id); };
    heartbeat.start();
    // On a socket of their own: whatever phones do, /studio/ws keeps the stream and the recording going.
    phones = new RemotePeers({ capture: id => compositor!.stream(id), release: releaseOutput, fps: () => compositor!.timing.fps, kept: keptPictures, live: () => broadcast.activeId !== null, scenes: () => compositor!.sceneCount });
    message.value = 'Lumen production renderer is running.';
  } catch { message.value = 'This renderer is managed by the station. Open Studio to start it.'; }
});
onBeforeUnmount(() => { startupController.abort(); heartbeat.stop(); broadcast.stop(); phones?.close(); signal?.close(); for (const id of peers.keys()) closePeer(id); compositor?.close(); });
</script>

<template><div class="h-screen bg-black text-white/40 grid place-items-center text-sm">{{ message }}</div></template>
