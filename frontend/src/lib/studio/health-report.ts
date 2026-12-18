// A compact, shareable summary of Program health for remote troubleshooting.
// It holds measurements only: no stream keys, links, addresses or credentials.
import type { RendererDiagnostics } from './api';
import type { InputHealthSample, InputHealthWarning } from './input-health';

type Stat = RendererDiagnostics['peers'][number]['stats'][number];
type Peer = RendererDiagnostics['peers'][number];

export interface HealthReportInput {
  renderer: RendererDiagnostics | null;
  lastStreamFailure: unknown;
  sources: Array<{ id: string; name: string; kind: string }>;
  outputs: Array<{ id: string; name: string; mode: string; blanked?: boolean }>;
  destinations: Array<{ id: string; state: string; retries: number }>;
  local: Record<string, InputHealthSample>;
  warnings: Record<string, InputHealthWarning>;
  now?: Date;
  platform?: string;
  userAgent?: string;
}

const num = (value: unknown, digits = 1) => typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 10 ** digits) / 10 ** digits : undefined;
const text = (value: unknown) => typeof value === 'string' && value ? value : undefined;
const when = (value: unknown) => typeof value === 'number' && value > 0 ? new Date(value).toISOString() : undefined;

function video(peer: Peer | undefined, type: 'inbound-rtp' | 'outbound-rtp'): Stat | undefined {
  return peer?.stats.find(stat => stat.type === type && stat.kind === 'video');
}
function codec(peer: Peer | undefined, stat: Stat | undefined) {
  const id = text(stat?.codecId);
  return text(peer?.codecs?.find(item => item.id === id)?.mimeType);
}
function compact<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as Partial<T>;
}

function received(peer: Peer | undefined) {
  const stat = video(peer, 'inbound-rtp');
  if (!peer) return undefined;
  return compact({ connection: peer.state, fps: num(stat?.framesPerSecond), width: stat?.frameWidth, height: stat?.frameHeight,
    codec: codec(peer, stat), decoder: text(stat?.decoderImplementation), freezes: stat?.freezeCount, framesDropped: stat?.framesDropped });
}

function sent(peer: Peer) {
  const stat = video(peer, 'outbound-rtp');
  const frames = typeof stat?.framesEncoded === 'number' ? stat.framesEncoded : undefined;
  const encodeSeconds = typeof stat?.totalEncodeTime === 'number' ? stat.totalEncodeTime : undefined;
  return compact({ connection: peer.state, fps: num(stat?.framesPerSecond), width: stat?.frameWidth, height: stat?.frameHeight,
    codec: codec(peer, stat), encoder: text(stat?.encoderImplementation), gpuEncoder: stat?.powerEfficientEncoder,
    limitedBy: text(stat?.qualityLimitationReason), encodeMsPerFrame: frames && encodeSeconds !== undefined ? num(encodeSeconds * 1000 / frames) : undefined,
    maxBitrate: peer.videoMaxBitrate, degradation: text(peer.videoDegradationPreference), codecFallback: text(peer.videoEncoding?.retryReason) });
}

export function buildHealthReport(input: HealthReportInput) {
  const { renderer } = input;
  const peers = renderer?.peers ?? [];
  const timing = renderer?.timing;
  const cameras = input.sources.filter(source => source.kind === 'camera').map(source => compact({
    name: source.name,
    warning: input.warnings[source.id]?.message,
    thisComputer: input.local[source.id] && compact({ ...input.local[source.id] }),
    engineReceived: received(peers.find(peer => peer.key === `in:${source.id}`)),
  }));
  // Microphones this window measures; presentation music is never sampled.
  const microphones = input.sources.filter(source => source.kind === 'microphone' && input.local[source.id]).map(source => compact({
    name: source.name,
    warning: input.warnings[source.id]?.message,
    thisComputer: compact({ ...input.local[source.id] }),
  }));
  const outputName = (id: string) => input.outputs.find(output => output.id === id)?.name ?? id;
  const screens = peers.filter(peer => peer.key.startsWith('out:')).map(peer => ({ screen: outputName(peer.key.slice(4)), ...sent(peer) }));
  return {
    report: 'Lumen Program health',
    generatedAt: (input.now ?? new Date()).toISOString(),
    computer: compact({ platform: input.platform, browser: input.userAgent }),
    program: timing && compact({ fps: timing.fps, pausesOver100ms: timing.pauses, longestPauseMs: timing.longestPauseMs,
      lastPauseAt: when(timing.lastPauseAt), longestDrawMs: timing.longestDrawMs, slowDraws: timing.slowDraws, lastSlowDrawAt: when(timing.lastSlowDrawAt) }),
    engineReachable: !!renderer,
    cameras,
    microphones,
    screens,
    pinnedScreens: input.outputs.map(output => compact({ name: output.name, mode: output.mode, blanked: output.blanked })),
    renderedOutputs: renderer?.renderedOutputs,
    stream: compact({ capture: renderer?.broadcast?.capture ?? undefined, queuedBytes: renderer?.broadcast?.queuedBytes,
      destinations: input.destinations, lastFailure: input.lastStreamFailure ?? undefined }),
    recording: renderer?.recording,
    replacedConnections: (renderer?.closedPeers ?? []).slice(-6).map(peer => compact({ key: peer.key, at: when(peer.closedAt), state: peer.state,
      encoder: text(peer.videoEncoding?.state), reason: text(peer.videoEncoding?.reason ?? peer.videoEncoding?.retryReason) })),
  };
}
