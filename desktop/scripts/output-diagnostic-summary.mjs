// Explicit performance fields only: no station names, URLs, sessions or media.
export function outputDiagnosticSummary(diagnostic) {
  const renderer = diagnostic?.renderer, health = diagnostic?.rendererHealth;
  const recording = renderer?.recording;
  return {
    status: { state: diagnostic?.status?.state, fps: diagnostic?.status?.fps,
      recording: { status: diagnostic?.status?.recording?.status, bytes: diagnostic?.status?.recording?.bytes } },
    sampling: diagnostic?.rendererDiagnostics?.state,
    health: health && { phase: health.phase, engineConnected: health.engineConnected, browserConnected: health.browserConnected,
      heartbeat: health.heartbeat, events: health.events?.map(({ kind, phase, heartbeatAgeMs }) => ({ kind, phase, heartbeatAgeMs })) },
    renderer: renderer && { timing: renderer.timing, heartbeatTiming: renderer.heartbeatTiming,
      audioState: renderer.audioState, audioTime: renderer.audioTime, mediaStartup: renderer.mediaStartup,
      recording: recording && { state: recording.state, encoderState: recording.encoderState, mimeType: recording.mimeType,
        ageMs: recording.ageMs, producedChunks: recording.producedChunks, producedBytes: recording.producedBytes,
        emptyChunks: recording.emptyChunks, savedChunks: recording.savedChunks, queuedBytes: recording.queuedBytes,
        uploadAttempts: recording.uploadAttempts, lastChunkAgeMs: recording.lastChunkAgeMs,
        uploadPendingMs: recording.uploadPendingMs, failed: recording.failed, tracks: recording.tracks } },
  };
}
