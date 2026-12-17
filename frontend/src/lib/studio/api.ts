import type { ChannelProgramRequest, ProductionState, StudioCommand, StudioRecording, StudioStatus } from '../../../../shared/production';
import type { BroadcastIncident } from '../../../../shared/broadcast';

type VideoEncodingDiagnostic = { state?: string; reason?: string; retryReason?: string };
export interface RendererDiagnostics {
  timing?: { fps: number; pauses: number; longestPauseMs: number; lastPauseAt: number | null;
    longestDrawMs?: number; slowDraws?: number; lastSlowDrawAt?: number | null };
  renderedOutputs?: string[];
  broadcast?: { id: string | null; queuedBytes: number; capture: Record<string, unknown> | null };
  recording?: Record<string, unknown>;
  closedPeers?: Array<{ key: string; closedAt: number; state: string; videoEncoding?: VideoEncodingDiagnostic }>;
  peers: Array<{ key: string; state: string; stats: Array<{
    type: string; kind?: string; framesPerSecond?: number; freezeCount?: number; [field: string]: unknown;
  }>; codecs?: Array<{ id?: string; mimeType?: string }>; videoMaxBitrate?: number; videoDegradationPreference?: string;
    videoEncoding?: VideoEncodingDiagnostic }>;
}
export async function studioRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/studio${path}`, { credentials: 'include', ...init,
    headers: { ...(typeof init?.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...init?.headers },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(data.error || `${response.status} ${response.statusText}`);
  }
  return response.json();
}
export const studioApi = {
  get: () => studioRequest<ProductionState>(''),
  status: () => studioRequest<StudioStatus>('/status'),
  diagnostics: (signal?: AbortSignal) => studioRequest<{ renderer: RendererDiagnostics | null;
    broadcast?: { maxInputWaitMs: number; lastFailure: BroadcastIncident | null } | null }>('/diagnostics', { signal }),
  save: (state: ProductionState) => studioRequest<ProductionState>('', { method: 'PUT', body: JSON.stringify(state) }),
  command: (revision: number, command: StudioCommand) => studioRequest<ProductionState>('/command', { method: 'POST', body: JSON.stringify({ revision, command }) }),
  takeChannel: (channelId: string, request: ChannelProgramRequest) => studioRequest<ProductionState>(`/channels/${encodeURIComponent(channelId)}/program`, { method: 'POST', body: JSON.stringify(request) }),
  start: () => studioRequest<StudioStatus>('/engine/start', { method: 'POST' }),
  stop: () => studioRequest<StudioStatus>('/engine/stop', { method: 'POST' }),
  recordings: () => studioRequest<StudioRecording[]>('/recordings'),
  recordingStorage: () => studioRequest<{ recordingsDirectory: string; backupDirectory: string; stationDirectory: string }>('/recordings/storage'),
  record: (name: string) => studioRequest<StudioRecording>('/recordings', { method: 'POST', body: JSON.stringify({ name }) }),
  stopRecording: (id: string) => studioRequest(`/recordings/${id}/stop`, { method: 'POST' }),
  recover: (id: string) => studioRequest(`/recordings/${id}/recover`, { method: 'POST' }),
};
