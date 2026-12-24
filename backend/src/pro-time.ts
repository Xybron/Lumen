import fs from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { ProFeature, ProTimeGrant } from '../../shared/distribution.js';

// Free plans get an allowance of Pro time that runs down only while Lumen
// Listen or Remote Control is working (counted here) or an AI job runs
// (charged by the server). The app reports cumulative counters at each license
// renewal, so a lost or repeated report never loses or double-counts time.
export const TICK_MS = 15_000;
const REMOTE_ACTIVE_MS = 60_000; // A phone that checked in this recently is in use.
const LISTEN_RECENT_MS = 10 * 60_000; // Listening that dropped this recently may start again in the grace period.
const REMOTE_RECENT_MS = 30 * 60_000; // ...and this recently is part of a running service.
const countersSchema = z.object({
  deviceId: z.string().max(100), proMs: z.number().finite().nonnegative(), cloudMs: z.number().finite().nonnegative(),
  reportedProMs: z.number().finite().nonnegative(), overtimeSince: z.number().finite().nonnegative().nullable(),
});
type Counters = z.infer<typeof countersSchema>;
export interface ProTimeProbes { listening(): boolean; cloudStreams(): number }

export class ProTimeMeter {
  private counters: Counters = { deviceId: '', proMs: 0, cloudMs: 0, reportedProMs: 0, overtimeSince: null };
  private probes: ProTimeProbes = { listening: () => false, cloudStreams: () => 0 };
  private remoteSeenAt = 0;
  private listenedAt = -Infinity;
  private lastTick: number;
  private wasActive = false;
  private writes: Promise<void> = Promise.resolve();
  constructor(private file: string, private now: () => number = Date.now) { this.lastTick = now(); }
  async load(deviceId: string) {
    try { const saved = countersSchema.parse(JSON.parse(await fs.readFile(this.file, 'utf8'))); if (saved.deviceId === deviceId) { this.counters = saved; return; } }
    catch { /* Missing or unreadable counters start again from zero for this computer. */ }
    await this.reset(deviceId);
  }
  /** A new activation has its own counters; the server keeps the workspace total. */
  reset(deviceId: string) { this.counters = { deviceId, proMs: 0, cloudMs: 0, reportedProMs: 0, overtimeSince: null }; return this.save(); }
  setProbes(probes: ProTimeProbes) { this.probes = probes; }
  remoteUsed() { this.remoteSeenAt = this.now(); }
  private remoteWithin(ms: number) { return this.now() - this.remoteSeenAt < ms; }
  active() { return this.probes.listening() || this.remoteWithin(REMOTE_ACTIVE_MS); }
  /** Cumulative seconds for the renewal report. */
  usage() { return { proSeconds: Math.floor(this.counters.proMs / 1000), cloudListenSeconds: Math.floor(this.counters.cloudMs / 1000) }; }
  /** The server has counted everything up to this report. */
  reported(proSeconds: number) { this.counters.reportedProMs = Math.max(this.counters.reportedProMs, proSeconds * 1000); return this.save(); }
  remainingSeconds(grant: ProTimeGrant) {
    const unreported = Math.max(0, this.counters.proMs - this.counters.reportedProMs) / 1000;
    return Math.floor(grant.allowanceSeconds - grant.usedSeconds - unreported);
  }
  private running(feature: ProFeature) {
    return feature === 'listen' ? this.probes.listening() || this.now() - this.listenedAt < LISTEN_RECENT_MS : feature === 'remote' ? this.remoteWithin(REMOTE_RECENT_MS) : false;
  }
  /** Grace started when time ran out while a Pro feature was running. Once it ends it is over until more time is added. */
  graceEndsAt(grant: ProTimeGrant) { return this.counters.overtimeSince === null ? null : this.counters.overtimeSince + grant.graceSeconds * 1000; }
  /** New Pro work needs time left. Work already running continues through the grace period so a service is never cut off. */
  allows(feature: ProFeature, grant: ProTimeGrant | null | undefined) {
    if (!grant) return false;
    if (this.remainingSeconds(grant) > 0) return true;
    if (this.counters.overtimeSince === null && this.running(feature)) { this.counters.overtimeSince = this.now(); void this.save(); }
    const ends = this.graceEndsAt(grant);
    return ends !== null && this.now() < ends && this.running(feature);
  }
  /** Counts elapsed time while Pro is in use. Returns true when use has just stopped (a good moment to report). */
  tick(grant: ProTimeGrant | null | undefined) {
    const now = this.now(), elapsed = Math.min(Math.max(now - this.lastTick, 0), 2 * TICK_MS), active = this.active();
    this.lastTick = now;
    if (this.probes.listening()) this.listenedAt = now;
    let changed = false;
    if (active && elapsed > 0) { this.counters.proMs += elapsed; this.counters.cloudMs += elapsed * Math.min(Math.max(this.probes.cloudStreams(), 0), 4); changed = true; }
    if (grant) {
      const out = this.remainingSeconds(grant) <= 0;
      if (out && active && this.counters.overtimeSince === null) { this.counters.overtimeSince = now; changed = true; }
      if (!out && this.counters.overtimeSince !== null) { this.counters.overtimeSince = null; changed = true; }
    }
    const stopped = this.wasActive && !active;
    this.wasActive = active;
    if (changed) void this.save().catch(() => {});
    return stopped;
  }
  private save() {
    const next = this.writes.then(async () => {
      const tmp = `${this.file}.${randomBytes(6).toString('hex')}.tmp`;
      try { await fs.writeFile(tmp, JSON.stringify(this.counters), { mode: 0o600, flag: 'wx' }); await fs.rename(tmp, this.file); }
      finally { await fs.rm(tmp, { force: true }); }
    });
    this.writes = next.catch(() => {});
    return next;
  }
}
