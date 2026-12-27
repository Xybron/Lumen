import fs from 'node:fs/promises';
import { authoringRequest, type AuthoringOperation } from '../../shared/authoring-cloud.js';
import path from 'node:path';
import os from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { distribution, licensePlan, proFeatures, type ProFeature, type AccessStatus, type LicenseGrant, type SignedDocument } from '../../shared/distribution.js';
import { ProTimeMeter, TICK_MS, type ProTimeProbes } from './pro-time.js';
import { readSigned, releasePolicy, verifyLicense } from './distribution-policy.js';
import { insertUser, openSession, readSession, parseCookie, resetPassword, restrictSessionsTo, SESSION_COOKIE, SESSION_TTL_MS, storePassword } from './auth.js';
import { hashPasswordAsync } from './pw.js';
import { workspaceSettings } from './workspace-settings.js';
import type { StationWorkspace } from '../../shared/workspace.js';
import { getDb } from './db.js';
import { ProductionError } from './production-store.js';
import { internetFetch } from './internet-fetch.js';
import { computerId } from './computer-id.js';
import type { RemoteReady } from '../../shared/remote-control.js';

const credentials = z.object({ email: z.string().trim().email().max(254).transform(v => v.toLowerCase()), password: z.string().min(8).max(256) });
const signedSchema = z.object({ payload: z.string().max(16000), signature: z.string().max(200) });
const savedSchema = z.object({
  deviceId: z.string().uuid(), secret: z.string().regex(/^[a-f0-9]{64}$/), ownerId: z.string().uuid().optional(), email: z.string().email().optional(),
  releasePending: z.boolean().optional(), released: z.boolean().optional(),
  localUserId: z.string().optional(), lease: signedSchema.optional(), release: signedSchema.optional(), complete: z.boolean(), lastSeen: z.number().finite().nonnegative(),
});
type Saved = z.infer<typeof savedSchema>;
const RECOVERY_COOKIE = 'lumen_recovery';
const RECOVERY_TTL_MS = 10 * 60 * 1000;
export class AccessError extends ProductionError { constructor(message: string, status = 400, readonly code?: string) { super(status, message); } }
class RecoveryPasswordError extends AccessError {}

/** Keeps the church's and the owner's details the same here and in their account (identity-sync.ts). */
interface IdentityFollower { sync(limit?: number): Promise<void>; unsent(): ReadonlySet<string> }

export class DistributionAccess {
  readonly managed = process.env.LUMEN_DISTRIBUTION === '1';
  readonly router = Router();
  admitted = false;
  private productionAdmitted = false;
  private operations = 0;
  private timer?: NodeJS.Timeout;
  private meterTimer?: NodeJS.Timeout;
  private syncTimer?: NodeJS.Timeout;
  private readonly meter: ProTimeMeter;
  private activity: () => string | null = () => null;
  private released: (reason: 'release' | 'reset') => void | Promise<void> = () => {};
  /** released: everyone is signed out, because the computer was released or the password was reset by email. */
  setStationGuards(activity: () => string | null, released: (reason: 'release' | 'reset') => void | Promise<void>) { this.activity = activity; this.released = released; }
  private identity?: IdentityFollower;
  followIdentity(identity: IdentityFollower) { this.identity = identity; }
  get releasing() { return !!this.state?.releasePending; }
  get productionAllowed() { return !this.managed || (this.admitted && this.productionAdmitted && !this.state?.releasePending); }
  get plan() { return this.managed ? licensePlan(this.grant()) : 'pro' as const; }
  // Free plans use Pro while they have Pro time left; see pro-time.ts.
  hasFeature(feature: ProFeature) {
    if (!this.managed) return true;
    if (!this.productionAllowed) return false;
    const grant = this.grant();
    return licensePlan(grant) === 'pro' || this.meter.allows(feature, grant?.proTime);
  }
  lockedMessage(feature: ProFeature) {
    const name = ({ listen: 'Lumen Listen', remote: 'Remote Control', 'create-share': 'Create & Share', 'ai-writing': 'AI writing assistance' })[feature];
    return this.grant()?.proTime ? `Your free Pro time has been used. Upgrade to Lumen Pro to keep using ${name}. View your plan in Settings → Account & billing.`
      : `${name} requires Lumen Pro. View your plan in Settings → Account & billing.`;
  }
  assertFeature = (feature: ProFeature) => {
    if (!this.hasFeature(feature)) throw new AccessError(this.lockedMessage(feature), 402);
  };
  /** Whether phones with a link may control this station now, in words for a guest who can't fix it. */
  remoteReady(): RemoteReady {
    if (this.releasing) return { ok: false, reason: 'release', message: 'This computer is being released from its account.' };
    if (this.managed && !this.admitted) return { ok: false, reason: 'closed', message: 'Open Lumen on the computer to continue.' };
    if (!this.productionAllowed) return { ok: false, reason: 'update', message: 'Lumen on the computer needs an update.' };
    return this.hasFeature('remote') ? { ok: true } : { ok: false, reason: 'plan', message: 'The remote is paused. Open Lumen on the computer to continue.' };
  }
  /** The same question for the operator, before phones get more access. */
  assertRemote = () => { this.assertProduction(); this.assertFeature('remote'); };
  setProTimeProbes(probes: ProTimeProbes) { this.meter.setProbes(probes); }
  remoteUsed() { this.meter.remoteUsed(); }
  assertProduction = () => { if (!this.productionAllowed) throw new AccessError(this.state?.releasePending ? 'Finish releasing this computer before starting production.' : 'Install the required update before starting production.', 402); };
  private canRelease() { return !!this.state && !this.state.released && !!(this.state.complete || this.state.lease || this.state.releasePending); }
  private releaseReason() { return this.activity() || (this.operations ? 'Wait for the current operation to finish.' : null); }
  private admit() { this.admitted = true; if (this.ready()) this.productionAdmitted = true; }
  close() { clearInterval(this.timer); clearInterval(this.meterTimer); clearTimeout(this.syncTimer); this.clearRecovery(); }
  private state!: Saved;
  private issue: string | null = null;
  private updateError: string | null = null;
  private denied = false;
  private otherComputer: string | null = null;
  private pendingWorkspace: AccessStatus['workspace'] = null;
  private tokens = new Map<string, string>();
  // A verified email code is single-use. Keep its short-lived authorization
  // server-side so a rejected password can be corrected without reusing the OTP.
  private recovery?: { id: string; email: string; ownerId: string; accessToken: string; expiresAt: number };
  private recoveryTimer?: NodeJS.Timeout;
  private clearRecovery(res?: Response) {
    this.recovery = undefined; clearTimeout(this.recoveryTimer);
    res?.clearCookie(RECOVERY_COOKIE, { path: '/api/access', httpOnly: true, sameSite: 'strict' });
  }
  private checking: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private writes: Promise<void> = Promise.resolve();
  private attempts: number[] = [];
  private readonly filename: string;
  private readonly version = process.env.LUMEN_APP_VERSION || distribution.version;
  private readonly target = { ...distribution, version: this.version, platform: process.platform, arch: process.arch };
  constructor(private directory: string, private workspace: StationWorkspace) {
    this.filename = path.join(directory, 'activation.json');
    this.meter = new ProTimeMeter(path.join(directory, 'pro-time.json'));
    this.router.use('/access', (req, res, next) => {
      res.set('Cache-Control', 'no-store');
      const host = req.headers.host || '';
      if (!/^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host)) return res.status(403).json({ error: 'Open setup on the production computer.' });
      if (req.headers.origin && req.headers.origin !== `http://${host}`) return res.status(403).json({ error: 'Open setup in Lumen.' });
      next();
    });
    this.router.get('/access/status', async (req, res) => {
      try {
        if (this.managed && this.state?.complete && readSession(req)?.id === this.state.localUserId && !this.checking && (this.grant() || this.state.releasePending)) this.admit();
        res.json(this.status(req));
      } catch { res.status(503).json({ error: 'Could not read activation. Restart Lumen.' }); }
    });
    this.router.get('/access/trial', async (_req, res) => { res.json({ trial: await this.trial() }); });
    this.router.post('/access/:action', (req, res) => {
      const task = this.queue.then(() => this.action(req, res));
      this.queue = task.catch(() => {});
      void task.catch(error => res.status(error instanceof AccessError ? error.status : 400).json({ error: error instanceof z.ZodError ? 'Check the details you entered.' : error.message || 'Please try again.', ...(req.params.action === 'reset-password' ? { recoveryVerified: error instanceof RecoveryPasswordError } : {}) }));
    });
  }
  async init() {
    if (!this.managed) { this.admitted = true; return; }
    try {
      const stat = await fs.lstat(this.filename);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32000) throw new Error('Invalid activation file.');
      this.state = savedSchema.parse(JSON.parse(await fs.readFile(this.filename, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('The saved activation could not be read. Preserve the station and contact Lumen.');
      this.state = { deviceId: randomUUID(), secret: randomBytes(32).toString('hex'), complete: false, lastSeen: 0 };
      await this.save();
    }
    // The owner's account is the only one here, even when an older version left
    // others behind, such as admin / admin.
    restrictSessionsTo(this.state.localUserId ?? null);
    await this.meter.load(this.state.deviceId);
    this.timer = setInterval(() => {
      const task = this.queue.then(async () => { await this.checking; if (!this.state.releasePending) await this.check(); });
      this.queue = task.catch(() => {});
    }, 10 * 60 * 1000);
    this.timer.unref();
    // Count Pro use; report soon after it stops so the meter stays current.
    this.meterTimer = setInterval(() => { if (this.meter.tick(this.grant()?.proTime)) this.syncSoon(); }, TICK_MS);
    this.meterTimer.unref();
    this.checking = this.check().catch(() => { this.denied = true; this.issue = 'Could not save activation on this computer. Check available disk space and restart Lumen.'; }).finally(() => { this.checking = null; });
  }
  /** Renew shortly, e.g. after an AI job or when Pro use stops, so the server count and meter catch up. */
  private syncSoon() {
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => {
      const task = this.queue.then(async () => { await this.checking; if (!this.state.releasePending) await this.renew(); });
      this.queue = task.catch(() => {});
    }, 3000);
    this.syncTimer.unref();
  }
  private proTimeStatus(grant: LicenseGrant | null): AccessStatus['proTime'] {
    const t = grant?.proTime;
    if (!this.managed || !grant || licensePlan(grant) === 'pro' || !t) return null;
    const remaining = Math.max(0, this.meter.remainingSeconds(t)), ends = this.meter.graceEndsAt(t), now = Date.now(), inUse = this.meter.active();
    return { allowanceSeconds: t.allowanceSeconds, remainingSeconds: remaining, inUse, overtime: remaining <= 0 && inUse && ends !== null && now < ends,
      graceEndsAt: ends !== null && now < ends ? new Date(ends).toISOString() : null, aiQuickMinutes: Math.round(t.aiQuickSeconds / 60), aiLongMinutes: Math.round(t.aiLongSeconds / 60),
      cloudPaused: t.cloudPaused, cloudResumesAt: new Date(t.resetsAt * 1000).toISOString() };
  }
  private save() {
    const next = this.writes.then(() => this.write());
    this.writes = next.catch(() => {});
    return next;
  }
  private async write() {
    const tmp = `${this.filename}.${randomBytes(6).toString('hex')}.tmp`;
    try { await fs.writeFile(tmp, JSON.stringify(this.state), { mode: 0o600, flag: 'wx' }); await fs.rename(tmp, this.filename); }
    finally { await fs.rm(tmp, { force: true }); }
  }
  private grant(): LicenseGrant | null {
    if (!this.state?.lease || !this.state.ownerId || this.denied) return null;
    try { return verifyLicense(this.state.lease, distribution.publicKey, { issuer: distribution.issuer, deviceId: this.state.deviceId, ownerId: this.state.ownerId }, Date.now(), this.state.lastSeen); }
    catch (e) { this.issue = (e as Error).message; return null; }
  }
  private update() {
    if (!this.state?.release) return null;
    try { return releasePolicy(this.state.release, distribution.publicKey, this.target); } catch { return null; }
  }
  private ready() { return !!this.grant() && !this.state.releasePending && !this.update()?.required; }
  status(req: Request): AccessStatus {
    const grant = this.grant(), user = readSession(req), sid = parseCookie(req.headers.cookie, SESSION_COOKIE);
    return { canRelease: this.canRelease(), productionAllowed: this.productionAllowed, releasePending: !!this.state?.releasePending, released: !!this.state?.released,
      releaseBlockedReason: this.releaseReason(), otherComputer: this.otherComputer,
      managed: this.managed, checking: !!this.checking, admitted: this.admitted, ready: this.ready(), complete: this.state?.complete ?? false,
      plan: this.plan, proExpiresAt: grant?.proExpiresAt ? new Date(grant.proExpiresAt * 1000).toISOString() : null,
      features: Object.fromEntries(proFeatures.map(feature => [feature, this.hasFeature(feature)])) as AccessStatus['features'],
      proTime: this.proTimeStatus(grant),
      fairUse: grant && licensePlan(grant) === 'pro' && grant.fairUse ? { cloudListenSeconds: grant.fairUse.cloudListenSeconds, cloudListenLimitSeconds: grant.fairUse.cloudListenLimitSeconds, resetsAt: new Date(grant.fairUse.resetsAt * 1000).toISOString() } : null,
      account: this.state?.email ? { email: this.state.email, signedIn: !!user && user.id === this.state.localUserId } : null,
      workspace: this.pendingWorkspace ?? (grant ? { id: grant.workspaceId, name: grant.name, location: grant.location, license_status: 'approved' } : null),
      offlineUntil: grant ? new Date(grant.expiresAt * 1000).toISOString() : null, issue: this.issue,
      cloudSession: !!sid && this.tokens.has(sid), version: this.version, update: this.update(), updateError: this.updateError };
  }
  middleware = (req: Request, res: Response, next: NextFunction) => {
    if (this.managed && !this.admitted) return res.status(402).json({ error: 'Complete activation before opening your workspace.' });
    const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    // Express routes accept case variants and an optional trailing slash.
    const routePath = req.path.toLowerCase().replace(/\/+$/, '');
    // Gate new paid work, including stations with their own provider key. Stops,
    // heartbeats and saved creative reads/exports remain available after expiry.
    const feature: ProFeature | null = req.method === 'POST' && routePath === '/worship/cleanup' ? 'ai-writing'
      : req.method === 'POST' && /^\/notes\/.*\/recap\/(generate|social)$/.test(routePath) ? 'create-share'
      : ['POST', 'PATCH'].includes(req.method) && (/^\/(worship\/channels\/[^/]+|notes\/.*)\/listening(?:\/link)?$/.test(routePath) || routePath === '/listening/shared/input' || routePath === '/worship/listening/model') ? 'listen' : null;
    if (feature && !this.hasFeature(feature)) return res.status(402).json({ error: this.lockedMessage(feature), code: 'PRO_REQUIRED', feature });
    if (this.managed && mutation) {
      if (this.state.releasePending) return res.status(409).json({ error: 'This computer is being released. Finish the release before making changes.' });
      // Preparation, notes and file export remain available. These endpoints drive
      // outputs or start listeners that can publish; enforce at the server boundary.
      const production = /^\/(studio\/(engine\/start|command|output-delivery)|broadcast\/(start|destinations)|recordings$|streams|egress|worship\/.*(command|listening)|notes\/.*listening|timers.*(start|command|present)|mobile)/.test(routePath);
      if (production && !this.productionAllowed) return res.status(426).json({ error: 'Install the required update before starting production. Notes and media remain available.' });
      this.operations++;
      let finished = false;
      const done = () => { if (!finished) { finished = true; this.operations--; } };
      res.once('finish', done); res.once('close', done);
    }
    next();
  };
  private async remote(endpoint: string, body?: unknown, token?: string, auth = false, method?: 'PUT'): Promise<any> {
    let response: globalThis.Response;
    try { response = await internetFetch(`${distribution.url}/${auth ? 'auth/v1/' : 'functions/v1/lumen-distribution/'}${endpoint}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { apikey: distribution.publishableKey, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(6000),
    }); } catch { throw new AccessError('Could not connect. Check your internet connection and try again.', 503); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new AccessError(result.error_description || result.msg || result.message || result.error || 'The service is temporarily unavailable.', response.status, result.error_code || result.code);
    return result;
  }
  private async listeningRequest(action:'status'|'token',continuing=false) {
    if (!this.managed || !this.productionAllowed || !this.state?.complete || this.state.released)
      throw new AccessError('Activate this computer to use cloud listening.', 403);
    this.assertFeature('listen');
    let response: globalThis.Response;
    try {
      response = await internetFetch(`${distribution.url}/functions/v1/lumen-listening/${action}`, {
        method:'POST', headers:{apikey:distribution.publishableKey,'Content-Type':'application/json'},
        body:JSON.stringify({deviceId:this.state.deviceId,secret:this.state.secret,...(continuing?{continue:true}:{})}),
        signal:AbortSignal.timeout(action==='token'?15000:6000),
      });
    } catch { throw new AccessError('Cloud listening could not connect. Check your internet connection and try again.',503); }
    const result=await response.json().catch(()=>({}));
    if (!response.ok) throw new AccessError(typeof result.error==='string'?result.error:'Cloud listening is temporarily unavailable. Please try again.',response.status);
    // A release may have started while the service was authorizing this request.
    if (!this.productionAllowed || this.state.released) throw new AccessError('Activate this computer to use cloud listening.',403);
    return result;
  }
  async listeningStatus():Promise<{available:boolean;reason?:string}> {
    try {
      const result=await this.listeningRequest('status');
      return result.available===true?{available:true}:{available:false,reason:'Cloud listening is temporarily unavailable. Please try again.'};
    } catch (e) { return {available:false,reason:e instanceof AccessError?e.message:'Cloud listening is temporarily unavailable. Please try again.'}; }
  }
  /** continuing: reconnecting a session that is already running, which limits never cut off. */
  async listeningToken(continuing=false):Promise<string> {
    const result=await this.listeningRequest('token',continuing);
    if(typeof result.token!=='string'||!result.token||result.token.length>16000)
      throw new AccessError('Cloud listening could not start. Please try again.',503);
    // Keep the credential in the backend connection only. Never save it or
    // return it to the UI, logs, station exports or the installer.
    return result.token;
  }
  /** For shared remote links. It asks neither for the plan nor for someone to have opened Lumen, because
   * a phone hears from the station itself why it can't control anything, and needs the relay for that.
   * An error without a status means that the service was not reached. */
  async remoteRequest(action:'pass'|'email-code',body:Record<string,unknown>,signal:AbortSignal):Promise<unknown> {
    const allowed=()=>this.managed&&!!this.state?.complete&&!this.state.released&&!this.state.releasePending;
    if (!allowed()) throw new AccessError('Activate this computer to use remote links.',403);
    const response=await internetFetch(`${distribution.url}/functions/v1/lumen-remote/${action}`,{
      method:'POST',redirect:'error',headers:{apikey:distribution.publishableKey,'Content-Type':'application/json'},
      body:JSON.stringify({...body,deviceId:this.state.deviceId,secret:this.state.secret}),signal,
    });
    const result:any=await response.json().catch(()=>({}));
    if (!response.ok) throw new AccessError(typeof result?.error==='string'?result.error:'Remote links are temporarily unavailable. Please try again.',response.status);
    // A release may have started meanwhile. This answer must not keep its links going.
    if (!allowed()) throw new AccessError('Activate this computer to use remote links.',403);
    return result;
  }
  /** Whose details go with this computer, while it can prove so: activated, or just signed in online. */
  identityOwner() {
    const { localUserId, ownerId, lease, releasePending } = this.state ?? {};
    return this.managed && localUserId && ownerId && !releasePending && (lease || this.tokens.size) ? { userId: localUserId, accountId: ownerId, activated: !!lease } : null;
  }
  /** Keeps the church's and the owner's details online, for the next computer. */
  async identityRequest(body: object, signal: AbortSignal): Promise<unknown> {
    const { deviceId, secret, lease } = this.state, owner = this.identityOwner()?.accountId, token = lease ? undefined : [...this.tokens.values()].at(-1);
    if (!owner) throw new AccessError('Sign in online to continue.', 401);
    const response = await internetFetch(`${distribution.url}/functions/v1/lumen-identity/sync`, {
      method: 'POST', redirect: 'error', headers: { apikey: distribution.publishableKey, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(token ? body : { ...body, deviceId, secret }), signal,
    });
    const result: any = await response.json().catch(() => ({}));
    if (!response.ok) throw new AccessError(typeof result?.error === 'string' ? result.error : `The account answered with ${response.status}.`, response.status);
    // The computer may have been released meanwhile. Then this answer is for nobody.
    if (this.identityOwner()?.accountId !== owner || this.state.deviceId !== deviceId) throw new AccessError('Sign in online to continue.', 401);
    // The license carries the church's name too.
    const { church } = body as { church?: Record<string, unknown> };
    if (lease && (church?.name || church?.location)) this.syncSoon();
    return result;
  }
  async authoring(operation:AuthoringOperation,input:unknown,signal?:AbortSignal):Promise<{result:unknown;model:string}> {
    if (!this.managed || !this.productionAllowed || !this.state?.complete || this.state.released)
      throw new AccessError('Activate this computer to use intelligent authoring.',403);
    this.assertFeature(operation === 'recap' || operation === 'social' ? 'create-share' : 'ai-writing');
    // Validate locally too. No caller-controlled URLs, prompts, models or keys.
    authoringRequest(operation,input);
    let response:globalThis.Response;
    try {
      response=await internetFetch(`${distribution.url}/functions/v1/lumen-authoring/generate`,{
        method:'POST',redirect:'error',headers:{apikey:distribution.publishableKey,'Content-Type':'application/json'},
        body:JSON.stringify({deviceId:this.state.deviceId,secret:this.state.secret,operation,input}),
        signal:AbortSignal.any([AbortSignal.timeout(125000),...(signal?[signal]:[])]),
      });
    } catch { throw new AccessError(signal?.aborted?'Generation cancelled.':'Could not connect to intelligent authoring. Check your internet connection and try again.',signal?.aborted?499:503); }
    const reader=response.body?.getReader();if(!reader)throw new AccessError('The cloud service returned an empty response.',502);
    const chunks:Uint8Array[]=[];let size=0;
    try { while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>1000000)throw Error();chunks.push(value);} }
    catch {await reader.cancel().catch(()=>{});throw new AccessError('The cloud response was incomplete. Please try again.',502);}
    let result:any;try{result=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new AccessError('The cloud response could not be read. Please try again.',502);}
    if(!response.ok)throw new AccessError(typeof result.error==='string'?result.error:'Intelligent authoring is temporarily unavailable.',response.status);
    if(!this.productionAllowed||this.state.released)throw new AccessError('Activate this computer to use intelligent authoring.',403);
    if(!result.result||typeof result.model!=='string'||result.model.length>100)throw new AccessError('The cloud response was incomplete. Please try again.',502);
    this.syncSoon(); // The server charged this job's Pro time.
    return {result:result.result,model:result.model};
  }
  /** Names this computer for the free Pro time that counts on it, when it can be recognised. */
  private async computer(): Promise<{ computer?: string }> { const computer = await computerId(); return computer ? { computer } : {}; }
  /** What a new account would find here. Null when that isn't known, e.g. offline. */
  private async trial(): Promise<{ allowanceSeconds: number; remainingSeconds: number } | null> {
    const { computer } = await this.computer();
    if (!this.managed || !computer) return null;
    try { return z.object({ allowanceSeconds: z.number().nonnegative(), remainingSeconds: z.number().nonnegative() }).parse(await this.remote('computer', { computer })); }
    catch { return null; }
  }
  /** The email is right, but its account is another one than this station's: the
   * old one was deleted and signed up again. The confirmed address proves whose
   * station it is, as long as the service no longer knows the old activation. */
  private async adopt(ownerId: string) {
    const blocked = this.releaseReason();
    if (blocked) throw new AccessError(`${blocked} Then sign in again.`, 409);
    try {
      await this.remote('renew', { deviceId: this.state.deviceId, secret: this.state.secret, appVersion: this.version, platform: this.target.platform, arch: this.target.arch });
      throw new AccessError('This computer belongs to another account.', 409);
    } catch (e) { if (!(e instanceof AccessError) || ![401, 403].includes(e.status)) throw e; }
    this.state = { ...this.state, ownerId, deviceId: randomUUID(), secret: randomBytes(32).toString('hex'), lease: undefined, releasePending: false, released: false, complete: false };
    this.admitted = false; this.productionAdmitted = false; this.denied = false; this.issue = null;
    await this.meter.reset(this.state.deviceId).catch(() => {});
  }
  private async check() {
    await Promise.allSettled([this.checkRelease(), ...(this.state.releasePending ? [] : [this.renew()])]);
    if (this.grant()) { this.state.lastSeen = Math.max(this.state.lastSeen, Date.now()); await this.save(); }
  }
  private async checkRelease() {
    try {
      const doc = await this.remote(`releases?platform=${this.target.platform}&arch=${this.target.arch}&channel=${distribution.channel}`);
      releasePolicy(doc, distribution.publicKey, this.target);
      const checked = readSigned(doc, distribution.publicKey).checkedAt;
      const previous = this.state.release ? readSigned(this.state.release, distribution.publicKey).checkedAt : 0;
      if (checked >= previous) this.state.release = doc;
      this.updateError = null; await this.save();
    } catch { this.updateError = 'Updates could not be checked. Your saved offline allowance still applies.'; }
  }
  private async renew() {
    if (!this.state.lease) return;
    try {
      const usage = this.meter.usage();
      const { lease } = await this.remote('renew', { deviceId: this.state.deviceId, secret: this.state.secret, appVersion: this.version, platform: this.target.platform, arch: this.target.arch, usage, ...await this.computer() });
      verifyLicense(lease, distribution.publicKey, { issuer: distribution.issuer, deviceId: this.state.deviceId, ownerId: this.state.ownerId! });
      await this.meter.reported(usage.proSeconds).catch(() => {});
      this.state.released = false; this.otherComputer = null;
      this.state.lease = lease; this.state.lastSeen = Date.now(); this.denied = false; this.issue = null; await this.save();
    } catch (e) {
      if (e instanceof AccessError && [401,403].includes(e.status)) { this.denied = true; this.state.lease = undefined; await this.save(); }
      if (!this.grant()) this.issue = (e as Error).message;
    }
  }
  private async releaseComputer(_req: Request, res: Response) {
    const allowed = () => { const reason = this.releaseReason(); if (reason) throw new AccessError(`${reason} Your computer has not been released.`, 409); };
    allowed();
    if (!this.canRelease()) throw new AccessError('This computer is not activated.', 409);
    // The next computer should get what was changed here last. A release never depends on it.
    if (this.identity?.unsent().size) { await this.identity.sync(4000); allowed(); }
    // Persist intent BEFORE the network request. A lost response or crash must
    // never restore an offline grant that may already have been revoked remotely.
    this.state.releasePending = true;
    await this.save();
    try {
      const result = await this.remote('release', { deviceId: this.state.deviceId, secret: this.state.secret });
      if (result.released !== true) throw new Error('Release was not confirmed.');
    } catch {
      throw new AccessError('Release is awaiting confirmation. Connect to the internet and choose “Finish release”. Production stays paused until the server confirms. Your notes and media are safe.', 503);
    }
    const previous = this.state;
    this.state = { ...previous, deviceId: randomUUID(), secret: randomBytes(32).toString('hex'),
      lease: undefined, releasePending: false, released: true, complete: false };
    try { await this.save(); } catch (error) { this.state = previous; throw error; }
    await this.meter.reset(this.state.deviceId).catch(() => {});
    getDb().prepare('DELETE FROM sessions WHERE user_id = ?').run(this.state.localUserId);
    this.clearRecovery(res); this.tokens.clear(); this.admitted = false; this.productionAdmitted = false; this.denied = false; this.issue = null;
    // The computer is released either way. What the last owner shared must not outlive it.
    try { await this.released('release'); } catch (error) { console.error('[access] After the release:', (error as Error).message); }
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'strict', path: '/' });
    return res.json({ released: true });
  }
  private async action(req: Request, res: Response) {
    if (!this.managed) throw new AccessError('This development station does not use online activation.');
    await this.checking;
    const action = String(req.params.action);
    if (action === 'cancel-recovery') { this.clearRecovery(res); return res.json({ ok: true }); }
    if (['signup', 'signin', 'resend-signup', 'confirm-signup', 'recover', 'reset-password'].includes(action)) {
      this.attempts = this.attempts.filter(t => t > Date.now() - 60000);
      if (this.attempts.length >= 6) throw new AccessError('Please wait a minute before trying again.', 429);
      this.attempts.push(Date.now());
      const { email } = credentials.pick({ email: true }).parse(req.body);
      if (this.state.email && this.state.email !== email) throw new AccessError('This space belongs to another account. Choose “Use another account” to sign in with this one.', 409);
      if (action === 'recover') {
        this.clearRecovery(res);
        await this.remote('recover', { email }, undefined, true);
        return res.json({ ok: true });
      }
      if (action === 'reset-password' || action === 'confirm-signup') {
        // Validate the new password before consuming the one-time code.
        const password = action === 'reset-password' ? credentials.shape.password.parse(req.body.password) : undefined;
        if (action === 'reset-password' && this.releaseReason()) throw new AccessError('Stop production and wait for active operations to finish before resetting your password.', 409);
        const cookie = parseCookie(req.headers.cookie, RECOVERY_COOKIE);
        let recovery = action === 'reset-password' && this.recovery && this.recovery.id === cookie && this.recovery.email === email && this.recovery.expiresAt > Date.now() ? this.recovery : undefined;
        if (!recovery) {
          const { token } = z.object({ token: z.string().trim().regex(/^\d{8}$/) }).parse(req.body);
          let auth;
          try { auth = await this.remote('verify', { email, token, type: action === 'reset-password' ? 'recovery' : 'email' }, undefined, true); }
          catch (e) {
            if (e instanceof AccessError && (e.code === 'otp_expired' || e.status === 403))
              throw new AccessError('This code is invalid, has already been used, or has expired. Request a new code and use the latest email.', 403);
            throw e;
          }
          if (!auth.access_token || !auth.user?.id || !auth.user.email_confirmed_at || auth.user.email?.toLowerCase() !== email)
            throw new AccessError('The email could not be verified. Request a new code and try again.', 401);
          if (action === 'confirm-signup') return res.json({ ok: true });
          this.clearRecovery();
          recovery = this.recovery = { id: randomBytes(32).toString('hex'), email, ownerId: auth.user.id, accessToken: auth.access_token, expiresAt: Date.now() + RECOVERY_TTL_MS };
          this.recoveryTimer = setTimeout(() => this.clearRecovery(), RECOVERY_TTL_MS); this.recoveryTimer.unref();
          res.cookie(RECOVERY_COOKIE, recovery.id, { path: '/api/access', httpOnly: true, sameSite: 'strict', maxAge: RECOVERY_TTL_MS });
        }
        // Another account under this address changes only its own password here.
        // Signing in decides whether this station goes with it.
        if (password !== undefined) {
          try { await this.remote('user', { password }, recovery.accessToken, true, 'PUT'); }
          catch (e) {
            if (e instanceof AccessError && [401,403].includes(e.status)) {
              this.clearRecovery(res); throw new AccessError('Your recovery session has ended. Request a new code to continue.', e.status);
            }
            const message = e instanceof AccessError && e.code === 'same_password'
              ? 'Choose a different password from the one you currently use.' : (e as Error).message;
            throw new RecoveryPasswordError(`${message} Your code is verified; you can try again here.`, e instanceof AccessError ? e.status : 503);
          }
          // Keep offline credentials in sync without changing station ownership,
          // content or its license. Recovery never admits a production session.
          if (this.state.localUserId && this.state.ownerId === recovery.ownerId) {
            await resetPassword(this.state.localUserId, password);
          }
          this.clearRecovery(res); this.tokens.clear(); this.admitted = false; this.productionAdmitted = false; void this.released('reset');
          res.clearCookie(SESSION_COOKIE, { path: '/' });
        }
        // Supabase credentials remain backend-only; sign in normally afterwards.
        return res.json({ ok: true });
      }
      if (action === 'resend-signup') {
        // Only resend signup confirmation, never a caller-selected email action.
        await this.remote('resend', { type: 'signup', email }, undefined, true);
        return res.json({ verifyEmail: true });
      }
      const { password } = credentials.parse(req.body);
      if (action === 'signup') {
        await this.remote('signup', { email, password }, undefined, true);
        return res.json({ verifyEmail: true });
      }
      const auth = await this.remote('token?grant_type=password', { email, password }, undefined, true);
      if (!auth.user?.email_confirmed_at || !auth.access_token) throw new AccessError('Confirm your email before signing in.', 401);
      if (this.state.ownerId && this.state.ownerId !== auth.user.id) await this.adopt(auth.user.id);
      const { workspace, otherComputer } = await this.remote('workspace', { deviceId: this.state.deviceId }, auth.access_token);
      this.otherComputer = otherComputer || null;
      let local = getDb().prepare('SELECT id FROM users WHERE username = ?').get(email) as { id: string } | undefined;
      const record = await hashPasswordAsync(password);
      if (!local) local = insertUser(email, email.split('@')[0], record, true) ?? undefined;
      if (!local) throw new AccessError('Could not create the local account.', 500);
      storePassword(local.id, record);
      restrictSessionsTo(local.id);
      const session = openSession(local.id);
      this.state.ownerId = auth.user.id; this.state.email = email; this.state.localUserId = local.id;
      this.pendingWorkspace = workspace; this.tokens.clear(); this.tokens.set(session.sessionId, auth.access_token);
      this.clearRecovery(res);
      await this.save();
      // The next screen already shows the church's logo, unless that takes too long.
      await this.identity?.sync(2500);
      res.cookie(SESSION_COOKIE, session.sessionId, { httpOnly: true, sameSite: 'strict', maxAge: SESSION_TTL_MS, path: '/' });
      return res.json({ ok: true });
    }
    const user = readSession(req), sid = parseCookie(req.headers.cookie, SESSION_COOKIE);
    if (!user || user.id !== this.state.localUserId) throw new AccessError('Sign in to continue.', 401);
    if (action === 'release') return this.releaseComputer(req, res);
    if (this.state.releasePending && action !== 'check') throw new AccessError('Finish releasing this computer before activating it again.', 409);
    if (action === 'check') { await this.check(); return res.json(this.status(req)); }
    if (action === 'upgrade-status' || action === 'upgrade-request') {
      if (!this.grant() || !this.state.complete) throw new AccessError('Activate this computer before requesting an upgrade.', 402);
      if (action === 'upgrade-request' && req.body?.confirmed !== true) throw new AccessError('Confirm your Pro upgrade request first.');
      const result = await this.remote(action, { deviceId: this.state.deviceId, secret: this.state.secret });
      return res.json(result);
    }
    if (action === 'enter') {
      if (!this.ready()) throw new AccessError(this.update()?.required ? 'Install the required update before starting a session.' : this.issue || 'Activate this computer to continue.', 402);
      this.state.complete = true; this.state.lastSeen = Math.max(Date.now(), this.state.lastSeen); await this.save(); this.admit();
      return res.json(this.status(req));
    }
    const token = sid ? this.tokens.get(sid) : undefined;
    if (!token) throw new AccessError('Sign in online again to continue.', 401);
    if (action === 'workspace') {
      const details = z.object({ name: z.string().trim().min(1).max(80), location: z.string().trim().max(120).default('') }).parse(req.body);
      const result = await this.remote('workspace', details, token); this.pendingWorkspace = result.workspace;
      return res.json(this.status(req));
    }
    if (action === 'activate') {
      const { workspace, otherComputer } = await this.remote('workspace', { deviceId: this.state.deviceId }, token); this.pendingWorkspace = workspace; this.otherComputer = otherComputer || null;
      if (!workspace || workspace.license_status !== 'approved') throw new AccessError('Your request is saved. Lumen will need to approve your workspace before you can activate this computer.', 409);
      const { lease } = await this.remote('activate', { deviceId: this.state.deviceId, secret: this.state.secret, appVersion: this.version, platform: this.target.platform, arch: this.target.arch, label: os.hostname().slice(0,80) || 'Production computer', ...await this.computer() }, token);
      const grant = verifyLicense(lease, distribution.publicKey, { issuer: distribution.issuer, deviceId: this.state.deviceId, ownerId: this.state.ownerId! });
      this.state.released = false; this.otherComputer = null;
      this.state.lease = lease; this.state.lastSeen = Date.now(); this.denied = false; this.issue = null;
      await workspaceSettings(this.directory, this.workspace).adopt(current => {
        // What was changed here and couldn't be sent yet is newer than the license.
        const unsent = this.identity?.unsent();
        return { name: unsent?.has('name') ? current.name : grant.name, location: unsent?.has('location') ? current.location : grant.location };
      });
      await this.save(); void this.identity?.sync(); return res.json(this.status(req));
    }
    throw new AccessError('Unknown setup action.', 404);
  }
}
