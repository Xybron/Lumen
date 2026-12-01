import { MULTIVIEW_OUTPUT_ID } from '../../../../shared/multiview-layout';
import { PROGRAM_MONITOR_OUTPUT_ID } from '../../../../shared/program-monitor.js';

const privateMonitors = new Set(['preview', MULTIVIEW_OUTPUT_ID, PROGRAM_MONITOR_OUTPUT_ID]);

/** Full audience outputs need room to encode 1080p motion and readable text.
 * This is a ceiling, not a reserved bitrate: WebRTC still adapts to the link
 * and encoder load. Private monitor feeds keep their existing smaller budget. */
export function outputVideoEncoding(outputId: string, compactProgram = false): RTCRtpEncodingParameters | undefined {
  // Keep the scene grid legible: trade preview motion for resolution, never
  // borrow the audience output's frame rate or high bitrate budget.
  if (outputId === MULTIVIEW_OUTPUT_ID) return { maxBitrate: 1_500_000, maxFramerate: 7.5, scaleResolutionDownBy: 1 };
  if (privateMonitors.has(outputId)) return undefined;
  if (outputId === 'program' && compactProgram) return { scaleResolutionDownBy: 2, maxFramerate: 30 };
  return { maxBitrate: 8_000_000, maxFramerate: 30, scaleResolutionDownBy: 1 };
}

/** Reorder supported codecs only; the peer keeps every fallback codec. */
export function outputVideoCodecPreference(outputId: string, compactProgram = false): string | undefined {
  if (outputId === MULTIVIEW_OUTPUT_ID) return 'video/VP8';
  return privateMonitors.has(outputId) || outputId === 'program' && compactProgram ? undefined : 'video/H264';
}

/** A failed startup belongs to this viewer, not every viewer of its output. */
export class OutputEncodingPolicy {
  private defaultCodecWatchers = new Set<string>();
  constructor(private platform = typeof navigator === 'undefined' ? '' : navigator.platform) {}
  configuration(watcherKey: string, outputId: string, compactProgram = false, previousStartupFailed = false) {
    let codec = outputVideoCodecPreference(outputId, compactProgram);
    const encoding = outputVideoEncoding(outputId, compactProgram);
    if (codec && previousStartupFailed) this.defaultCodecWatchers.add(watcherKey);
    if (codec && this.defaultCodecWatchers.has(watcherKey)) {
      codec = undefined;
      if (encoding) delete encoding.maxBitrate;
    }
    // The managed Mac renderer uses software H.264. Keep audience text at its
    // source resolution once that encoder is running, without changing the
    // shared Program track or the adaptation of private monitors.
    const degradationPreference = codec === 'video/VP8' && outputId === MULTIVIEW_OUTPUT_ID || codec === 'video/H264' && /Mac/i.test(this.platform) && encoding?.scaleResolutionDownBy === 1
      ? 'maintain-resolution' as const : undefined;
    return { encoding, codec, ...(degradationPreference ? { degradationPreference } : {}) };
  }
  reason(watcherKey: string) { return this.defaultCodecWatchers.has(watcherKey) ? 'preferred-codec-zero-frames' : undefined; }
  forget(watcherKey: string) { this.defaultCodecWatchers.delete(watcherKey); }
  forgetPeer(peerId: string) { for (const key of this.defaultCodecWatchers) if (key.startsWith(`${peerId}:`)) this.defaultCodecWatchers.delete(key); }
  clear() { this.defaultCodecWatchers.clear(); }
}
