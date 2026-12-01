export type RendererHealthEventKind =
  | 'start-requested' | 'stage' | 'running' | 'startup-failed'
  | 'engine-disconnected' | 'browser-disconnected' | 'watchdog-timeout'
  | 'stop-requested' | 'stopped' | 'station-closing'
  | 'first-heartbeat' | 'heartbeat-gap' | 'heartbeat-resumed';

export interface RendererHealthEvent {
  kind: RendererHealthEventKind;
  at: string;
  generation: number;
  phase: string;
  heartbeatAgeMs: number | null;
  detail?: string;
}

/** Observations only. A late heartbeat must never silently revive an interrupted
 * recording or stream, or change the engine's existing lifecycle decisions. */
export class RendererHealthDiagnostics {
  private generation = 0;
  private events: RendererHealthEvent[] = [];
  private phase = 'offline';
  private startedAt: number | null = null;
  private lastTransitionAt: number | null = null;
  private lastHeartbeatAt: number | null = null;
  private lastHeartbeatFps: number | null = null;
  private heartbeatCount = 0;
  private longestHeartbeatGapMs = 0;
  private waitingAfterTimeout = false;

  constructor(private now: () => number = Date.now) {}

  get generationId() { return this.generation; }

  begin() {
    this.generation++;
    this.startedAt = this.now();
    this.lastHeartbeatAt = null;
    this.lastHeartbeatFps = null;
    this.heartbeatCount = 0;
    this.longestHeartbeatGapMs = 0;
    this.waitingAfterTimeout = false;
    this.transition('start-requested', 'preparing');
  }

  transition(kind: Exclude<RendererHealthEventKind, 'first-heartbeat' | 'heartbeat-gap' | 'heartbeat-resumed'>, phase: string, detail?: string) {
    const now = this.now();
    this.phase = phase;
    this.lastTransitionAt = now;
    if (kind === 'watchdog-timeout') this.waitingAfterTimeout = true;
    this.append(kind, now, detail);
  }

  heartbeat(fps: number) {
    const now = this.now();
    const gap = this.age(now);
    if (gap !== null) this.longestHeartbeatGapMs = Math.max(this.longestHeartbeatGapMs, gap);
    // Record the preceding gap before advancing the timestamp. Routine meter
    // reports remain a counter, not four new timeline entries every second.
    if (this.waitingAfterTimeout) {
      this.append('heartbeat-resumed', now);
      this.waitingAfterTimeout = false;
    } else if (this.lastHeartbeatAt === null) this.append('first-heartbeat', now);
    else if (gap !== null && gap >= 1500) this.append('heartbeat-gap', now);
    this.lastHeartbeatAt = now;
    this.lastHeartbeatFps = fps;
    this.heartbeatCount++;
  }

  snapshot() {
    const now = this.now();
    return {
      generation: this.generation,
      sampledAt: new Date(now).toISOString(),
      startedAt: this.startedAt === null ? null : new Date(this.startedAt).toISOString(),
      launchAgeMs: this.startedAt === null ? null : Math.max(0, now - this.startedAt),
      phase: this.phase,
      lastTransitionAt: this.lastTransitionAt === null ? null : new Date(this.lastTransitionAt).toISOString(),
      heartbeat: {
        count: this.heartbeatCount,
        lastAt: this.lastHeartbeatAt === null ? null : new Date(this.lastHeartbeatAt).toISOString(),
        ageMs: this.age(now),
        lastFps: this.lastHeartbeatFps,
        longestGapMs: this.longestHeartbeatGapMs,
        waitingAfterTimeout: this.waitingAfterTimeout,
      },
      events: this.events.map(event => ({ ...event })),
    };
  }

  private age(now: number) {
    return this.lastHeartbeatAt === null ? null : Math.max(0, now - this.lastHeartbeatAt);
  }
  private append(kind: RendererHealthEventKind, now: number, detail?: string) {
    this.events.push({ kind, at: new Date(now).toISOString(), generation: this.generation,
      phase: this.phase, heartbeatAgeMs: this.age(now), ...(detail ? { detail: detail.slice(0, 500) } : {}) });
    if (this.events.length > 24) this.events.splice(0, this.events.length - 24);
  }
}
