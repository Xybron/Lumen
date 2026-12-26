// A stand-in for the lumen-identity service: its real handler, over the rules of
// supabase/migrations/*_lumen_identity.sql kept in memory. One owner, one church.
// The rules themselves are tested on a real Postgres in identity-policy.sql.
import http from 'node:http';
import { once } from 'node:events';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createIdentityHandler } from '../../../supabase/functions/lumen-identity/handler.ts';

const print = bytes => createHash('sha256').update(bytes).digest('hex');

export function identityCloud({ owner, workspace, installed = () => true, now = Date.now }) {
  const church = { logo: null }, person = { name: null, photo: null }, at = {}, requests = [];
  const take = (part, key, change, set) => {
    if (!change) return;
    const made = change.age === null ? 0 : now() - change.age, field = `${part}.${key}`;
    if (at[field] === undefined || made > at[field]) { at[field] = made; set(change.value); }
  };
  const image = (bytes, have) => bytes && (print(bytes) === have ? { hash: have } : { hash: print(bytes), data: bytes.toString('base64') });
  const bytes = value => value === null ? null : Buffer.from(value, 'base64');
  const handler = createIdentityHandler({
    account: async token => token.startsWith('account:') ? token.slice(8) : undefined,
    installed: async (id, hash) => installed(id, hash),
    sync: async (proof, sent) => {
      if ('owner' in proof ? proof.owner !== owner : !installed(proof.deviceId, proof.secretHash)) return { status: 403, error: 'This computer activation is no longer valid. Sign in to continue.' };
      requests.push({ proof, sent });
      if (!sent.workspaceId || sent.workspaceId === workspace.id) {
        take('church', 'name', sent.church.name, value => { workspace.name = value; });
        take('church', 'location', sent.church.location, value => { workspace.location = value; });
        take('church', 'logo', sent.church.logo, value => { church.logo = bytes(value); });
      }
      take('person', 'name', sent.person.name, value => { person.name = value; });
      take('person', 'photo', sent.person.photo, value => { person.photo = bytes(value); });
      return { available: true, workspaceId: workspace.id,
        church: { name: workspace.name, location: workspace.location, ...('church.logo' in at ? { logo: image(church.logo, sent.have.logo) } : {}) },
        person: { ...('person.name' in at ? { name: person.name } : {}), ...('person.photo' in at ? { photo: image(person.photo, sent.have.photo) } : {}) } };
    },
  });
  return { handler, church, person, workspace, at, requests };
}

/** Lumen's whole cloud for one account, as far as signing in on another computer needs it, at an address of its own.
 * `sync` replaces the rules in memory, for example with a real database. */
export async function startIdentityCloud({ email = 'ama@example.test', password = 'fixture-password', sync } = {}) {
  const owner = randomUUID(), keys = generateKeyPairSync('ed25519'), issuer = 'lumen-lab', tokens = new Map();
  const state = { workspace: null, active: null, deployed: true, asked: 0 };
  const signed = value => { const payload = Buffer.from(JSON.stringify(value)).toString('base64url'); return { payload, signature: sign(null, Buffer.from(payload), keys.privateKey).toString('base64url') }; };
  const now = () => Math.floor(Date.now() / 1000), isActive = (id, hash) => state.active?.id === id && state.active.hash === hash;
  let identity;
  const lease = deviceId => signed({ kind: 'license', issuer, version: 1, plan: 'pro', proExpiresAt: null, workspaceId: state.workspace.id, ownerId: owner, deviceId, name: state.workspace.name, location: state.workspace.location, issuedAt: now(), expiresAt: now() + 30 * 86400 });
  const actions = {
    'GET releases': () => signed({ kind: 'release', issuer, platform: process.platform, arch: process.arch, channel: 'stable', checkedAt: now(), release: null }),
    'POST token': body => { if (body.email !== email || body.password !== password) throw Object.assign(Error('Wrong password'), { status: 400 }); const token = randomUUID(); tokens.set(token, owner); return { access_token: token, user: { id: owner, email, email_confirmed_at: new Date().toISOString() } }; },
    'POST workspace': body => {
      if (!state.workspace && body.name) { state.workspace = { id: randomUUID(), name: body.name, location: body.location ?? '', license_status: 'approved' }; identity = identityCloud({ owner, workspace: state.workspace, installed: isActive }); }
      return { workspace: state.workspace, otherComputer: state.active && state.active.id !== body.deviceId ? state.active.label : null };
    },
    'POST activate': body => { if (state.active && state.active.id !== body.deviceId) throw Object.assign(Error('This workspace is active on another computer.'), { status: 409 }); state.active = { id: body.deviceId, hash: print(body.secret), label: body.label }; return { lease: lease(body.deviceId) }; },
    'POST renew': body => { if (!isActive(body.deviceId, print(body.secret))) throw Object.assign(Error('This computer activation is no longer valid.'), { status: 403 }); return { lease: lease(body.deviceId) }; },
    'POST release': body => { if (isActive(body.deviceId, print(body.secret))) state.active = null; return { released: true }; },
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://cloud.test'), action = url.pathname.split('/').pop(), chunks = []; for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString(), answer = (value, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    try {
      if (url.pathname.includes('/lumen-identity/')) {
        if (!state.deployed) return answer({ code: 'NOT_FOUND', message: 'Requested function was not found' }, 404);
        state.asked++;
        const token = req.headers.authorization?.slice(7), headers = token ? { Authorization: `Bearer account:${tokens.get(token)}` } : {};
        const handler = sync ? createIdentityHandler({ account: async value => value.slice(8), installed: async (id, hash) => isActive(id, hash), sync: (proof, sent) => sync(proof, sent, { owner, state }) }) : (identity ?? identityCloud({ owner, workspace: { id: null } })).handler;
        const response = await handler(new Request(url, { method: 'POST', headers, body: raw }));
        return answer(await response.json(), response.status);
      }
      const run = actions[`${req.method} ${action}`]; if (!run) return answer({ ok: true });
      return answer(run(raw ? JSON.parse(raw) : {}));
    } catch (error) { return answer({ error: error.message }, error.status ?? 500); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return { email, password, owner, state, url: `http://127.0.0.1:${server.address().port}`, publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }), get identity() { return identity; },
    async close() { server.closeAllConnections(); server.close(); await once(server, 'close'); } };
}
