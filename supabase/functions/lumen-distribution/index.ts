import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { boundedText, clean } from './request.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const encoder = new TextEncoder();
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const hash = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))), x => x.toString(16).padStart(2, '0')).join('');
let signingKey: Promise<CryptoKey> | undefined;
async function signed(payload: unknown) {
  signingKey ??= (async () => {
    const { data, error } = await db.rpc('lumen_signing_key');
    if (error || !data) {
      console.error('lumen-distribution: signing key unavailable', error?.code ?? 'missing');
      throw new Error('Licensing is not configured. Contact Lumen.');
    }
    return crypto.subtle.importKey('jwk', JSON.parse(data), { name: 'Ed25519' }, false, ['sign']);
  })();
  const encoded = b64(encoder.encode(JSON.stringify(payload)));
  try { return { payload: encoded, signature: b64(new Uint8Array(await crypto.subtle.sign('Ed25519', await signingKey, encoder.encode(encoded)))) }; }
  catch (e) { signingKey = undefined; throw e; }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const computerHash = /^[a-f0-9]{64}$/;
// Free Pro time also counts on the computer. A license never waits for that:
// if it fails, the next renewal names the computer again.
async function linkComputer(body: any) {
  if (typeof body.computer !== 'string' || !computerHash.test(body.computer)) return;
  const { error } = await db.rpc('lumen_link_computer', { p_device: body.deviceId, p_hash: await hash(body.secret), p_computer: body.computer });
  if (error) console.error('lumen-distribution: computer not linked', error.code ?? 'unknown');
}
function fail(message: string, status = 400): never { throw Object.assign(new Error(message), { status }); }
async function grant(w: any, deviceId: string) {
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.min(now + 30 * 86400, w.valid_until ? Math.floor(Date.parse(w.valid_until) / 1000) : Infinity);
  if (w.license_status !== 'approved' || exp <= now) fail('Your license is not active. Contact Lumen.', 403);
  const proExpiresAt = w.pro_expires_at ? Math.floor(Date.parse(w.pro_expires_at) / 1000) : null;
  const plan = w.plan === 'pro' && (proExpiresAt === null || proExpiresAt > now) ? 'pro' : 'free';
  // Free workspaces carry their Pro time; Pro workspaces their Cloud listening
  // fair use. Without it the app cannot meter Pro, so keep the previous lease.
  const { data: usage, error } = await db.rpc('lumen_pro_time_state', { p_workspace: w.id });
  if (error || !usage) fail('Licensing is temporarily unavailable.', 503);
  // Plan expiry is independent of the installation's offline allowance. An
  // expired paid plan must still renew a Free license for core production.
  return signed({ kind: 'license', issuer: 'lumen-lab', version: 1, workspaceId: w.id, ownerId: w.owner_id, deviceId, name: w.name, location: w.location, issuedAt: now, expiresAt: exp, plan, proExpiresAt,
    ...(plan === 'pro' ? { fairUse: 'cloudListenLimitSeconds' in usage ? usage : null } : { proTime: 'allowanceSeconds' in usage ? usage : null }) });
}
Deno.serve(async req => {
  try {
    const url = new URL(req.url), action = url.pathname.split('/').pop();
    if (action === 'releases' && req.method === 'GET') {
      const platform = url.searchParams.get('platform'), arch = url.searchParams.get('arch'), channel = url.searchParams.get('channel') || 'stable';
      if (!['darwin','win32'].includes(platform!) || !['arm64','x64'].includes(arch!) || !['stable','beta'].includes(channel)) fail('Unsupported release target.');
      const { data, error } = await db.from('lumen_releases').select('*').eq('platform', platform).eq('arch', arch).eq('channel', channel).maybeSingle();
      if (error) fail('Release information is temporarily unavailable.', 503);
      return new Response(JSON.stringify(await signed({ kind: 'release', issuer: 'lumen-lab', platform, arch, channel, checkedAt: Math.floor(Date.now()/1000), release: data })), { headers });
    }
    if (req.method !== 'POST') fail('Method not allowed.', 405);
    if (Number(req.headers.get('content-length') || 0) > 4096) fail('Request is too large.', 413);
    const raw = await boundedText(req.body, 4096);
    if (raw === null) fail('Request is too large.', 413);
    const body = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail('Invalid request.');
    if (action === 'activate' || action === 'renew') {
      if (!/^\d+\.\d+\.\d+$/.test(body.appVersion) || !['darwin','win32'].includes(body.platform) || !['arm64','x64'].includes(body.arch)) fail('Update Lumen before activating this computer.', 426);
      const { data: release, error: releaseError } = await db.from('lumen_releases').select('minimum_version').eq('platform',body.platform).eq('arch',body.arch).eq('channel','stable').maybeSingle();
      if (releaseError) fail('Release information is temporarily unavailable.',503);
      if (release) {
        const current = body.appVersion.split('.').map(Number), minimum = release.minimum_version.split('.').map(Number);
        let comparison = 0;
        for (let i=0;i<3;i++) { if(current[i]!==minimum[i]) { comparison=current[i]<minimum[i]?-1:1; break; } }
        if(comparison<0) fail('A required update is available. Download and install the latest Lumen to renew activation.',426);
      }
    }
    if (action === 'computer') {
      // Asked before signing up, so there is no account yet. The hash can't be guessed.
      if (typeof body.computer !== 'string' || !computerHash.test(body.computer)) fail('Invalid computer.');
      const { data, error } = await db.rpc('lumen_computer_time', { p_computer: body.computer });
      if (error || !data) fail('Pro time is temporarily unavailable.', 503);
      return new Response(JSON.stringify(data), { headers });
    }
    if (action === 'release') {
      // Installation proof authorizes only this computer, even on an old version.
      if (!uuid.test(body.deviceId) || !/^[a-f0-9]{64}$/.test(body.secret)) fail('Invalid activation.', 401);
      const { data, error } = await db.rpc('lumen_release', { p_device: body.deviceId, p_hash: await hash(body.secret) });
      if (error) fail('Release is temporarily unavailable.', 503);
      if (!data) fail('This activation could not be verified. Contact Lumen.', 403);
      return new Response(JSON.stringify({ released: true }), { headers });
    }
    if (action === 'upgrade-status' || action === 'upgrade-request') {
      if (!uuid.test(body.deviceId) || !/^[a-f0-9]{64}$/.test(body.secret)) fail('Invalid activation.', 401);
      const { data, error } = await db.rpc('lumen_upgrade_request', { p_device: body.deviceId, p_hash: await hash(body.secret), p_submit: action === 'upgrade-request' });
      if (error) fail('Upgrade requests are temporarily unavailable. Please try again.', 503);
      if (data?.status) fail(data.error, data.status);
      return new Response(JSON.stringify(data), { headers });
    }
    if (action === 'renew') {
      if (!uuid.test(body.deviceId) || !/^[a-f0-9]{64}$/.test(body.secret)) fail('Invalid activation.', 401);
      const { data: d, error } = await db.from('lumen_installations').select('workspace_id').eq('id', body.deviceId).eq('secret_hash', await hash(body.secret)).is('revoked_at', null).maybeSingle();
      if (error) fail('Licensing is temporarily unavailable.', 503);
      if (!d) fail('This computer activation is no longer valid. Sign in to continue.', 403);
      // Cumulative Pro time counters from the app. Only increases count, so a
      // retried renewal adds nothing. A failed report is sent again next time.
      const usage = body.usage;
      if (usage !== undefined) {
        if (!usage || typeof usage !== 'object' || !Number.isSafeInteger(usage.proSeconds) || !Number.isSafeInteger(usage.cloudListenSeconds) || usage.proSeconds < 0 || usage.cloudListenSeconds < 0) fail('Invalid usage report.');
        const { error: reportError } = await db.rpc('lumen_report_usage', { p_device: body.deviceId, p_hash: await hash(body.secret), p_pro: usage.proSeconds, p_cloud: usage.cloudListenSeconds });
        if (reportError) console.error('lumen-distribution: usage report failed', reportError.code ?? 'unknown');
      }
      await linkComputer(body);
      const { data: w, error: lookup } = await db.from('lumen_workspaces').select('*').eq('id', d.workspace_id).single();
      if (lookup) fail('Licensing is temporarily unavailable.', 503);
      const lease = await grant(w, body.deviceId);
      await db.from('lumen_installations').update({ renewed_at: new Date().toISOString() }).eq('id', body.deviceId);
      return new Response(JSON.stringify({ lease }), { headers });
    }
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) fail('Sign in to continue.', 401);
    const { data: { user }, error: authError } = await db.auth.getUser(token);
    if (authError || !user || !user.email_confirmed_at) fail('Confirm your email and sign in to continue.', 401);
    if (action === 'workspace') {
      const { data: existing, error: lookup } = await db.from('lumen_workspaces').select('*').eq('owner_id', user.id).maybeSingle();
      if (lookup) fail('Workspace information is unavailable.', 503);
      if (existing) {
        const { data: active, error } = await db.from('lumen_installations').select('id,label').eq('workspace_id', existing.id).is('revoked_at', null).maybeSingle();
        if (error) fail('Computer information is unavailable.', 503);
        return new Response(JSON.stringify({ workspace: existing, otherComputer: active && active.id !== body.deviceId ? active.label : null }), { headers });
      }
      const name = clean(body.name, 80), location = clean(body.location ?? '', 120);
      if (!name) return new Response(JSON.stringify({ workspace: null }), { headers });
      const { data, error } = await db.from('lumen_workspaces').insert({ owner_id: user.id, name, location }).select().single();
      if (error?.code === '23505') {
        const retry = await db.from('lumen_workspaces').select('*').eq('owner_id', user.id).single();
        if (retry.error) fail('Could not create your workspace.', 503);
        return new Response(JSON.stringify({ workspace: retry.data }), { headers });
      }
      if (error) fail('Could not create your workspace.', 503);
      return new Response(JSON.stringify({ workspace: data }), { headers });
    }
    if (action === 'activate') {
      if (!uuid.test(body.deviceId) || !/^[a-f0-9]{64}$/.test(body.secret) || !clean(body.label,80)) fail('Invalid computer details.');
      const { data, error } = await db.rpc('lumen_activate', { p_owner: user.id, p_device: body.deviceId, p_hash: await hash(body.secret), p_label: clean(body.label,80) });
      if (error) fail(error.code === 'P0001' ? error.message : 'Activation is temporarily unavailable.', error.code === 'P0001' ? 409 : 503);
      await linkComputer(body);
      return new Response(JSON.stringify({ lease: await grant(data, body.deviceId) }), { headers });
    }
    fail('Not found.', 404);
  } catch (e) {
    const status = e instanceof SyntaxError ? 400 : (e as any).status || 503;
    // Request bodies and secrets are never logged; our own error text says which step failed.
    if (status >= 500) console.error('lumen-distribution:', new URL(req.url).pathname.split('/').pop(), e instanceof Error ? `${e.name}: ${e.message.slice(0, 120)}` : 'Unknown');
    return new Response(JSON.stringify({ error: status === 503 ? 'The licensing service is temporarily unavailable. Please try again.' : (e as Error).message }), { status, headers });
  }
});
