import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import sharp from 'sharp';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { startIdentityCloud } from './helpers/identity-cloud.mjs';

// Two computers of one church, each a real station in a program of its own. Only Lumen's cloud is played.
const until = async <T>(read: () => Promise<T>, done: (value: T) => unknown, what: string) => { let value!: T; for (let i = 0; i < 300; i++) { value = await read(); if (done(value)) return value; await new Promise(next => setTimeout(next, 50)); } assert.fail(`${what}: ${JSON.stringify(value).slice(0, 300)}`); };
const port = async () => { const probe = net.createServer().listen(0, '127.0.0.1'); await once(probe, 'listening'); const { port } = probe.address() as AddressInfo; probe.close(); await once(probe, 'close'); return port; };

async function computer(t: TestContext, cloud: Awaited<ReturnType<typeof startIdentityCloud>>) {
  const folder = await testTempDir('lumen-identity-'), at = await port(), base = `http://127.0.0.1:${at}/api/`;
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(LUMEN_|ASSEMBLYAI_|OPENAI_|SUPABASE_|VPS_|NODE_OPTIONS$)/i.test(key)));
  let child: ReturnType<typeof spawn>, cookie = '', count = 0;
  const start = async () => {
    let logs = '';
    child = spawn(process.execPath, ['--import', 'tsx', 'test/helpers/identity-station.mjs'], { cwd: path.join(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: { ...environment, PORT: String(at), HOST: '127.0.0.1', LUMEN_DISTRIBUTION: '1', LUMEN_DATA_DIR: folder, LUMEN_TEST_CLOUD: cloud.url, LUMEN_TEST_KEY: cloud.publicKey } });
    for (const stream of [child.stdout!, child.stderr!]) stream.on('data', data => { logs += data; });
    await Promise.race([once(child, 'message'), once(child, 'exit').then(() => assert.fail(`The station stopped: ${logs}`))]);
  };
  const stop = async () => { if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); } };
  const api = async (route: string, method = 'GET', body?: unknown, status = 200) => {
    const raw = Buffer.isBuffer(body), response = await fetch(base + route, { method, headers: { Cookie: cookie, ...(body === undefined ? {} : { 'Content-Type': raw ? 'image/png' : 'application/json' }) }, body: body === undefined ? undefined : raw ? new Uint8Array(body) : JSON.stringify(body) });
    const session = response.headers.getSetCookie().find(value => value.startsWith('lumen_session=')); if (session) cookie = session.split(';')[0];
    if (response.status !== status) assert.fail(`${method} ${route}: ${response.status} ${await response.text()}`);
    return response.headers.get('content-type')?.includes('json') ? response.json() : Buffer.from(await response.arrayBuffer());
  };
  await start(); t.after(stop);
  return { api, start, stop,
    internet: async (online: boolean) => { child.send({ id: ++count, online }); await once(child, 'message'); if (cookie) await until(() => api('connectivity/check', 'POST'), state => state.state === (online ? 'online' : 'offline'), 'the internet'); },
    signIn: () => api('access/signin', 'POST', { email: cloud.email, password: cloud.password }),
    brand: () => api('workspace/brand'), settings: () => api('settings/workspace'), me: () => api('auth/me'),
    async change(change: object) { const { workspace } = await api('settings/workspace'); return api('settings/workspace', 'PATCH', { revision: workspace.revision, name: workspace.name, location: workspace.location, ...change }); } };
}

test('the church’s logo and name, and the owner’s photo, are there on the next computer they sign in on', { timeout: 120_000 }, async t => {
  const cloud = await startIdentityCloud(); t.after(() => cloud.close());
  const first = await computer(t, cloud), second = await computer(t, cloud);
  const picture = (color: string, width: number, height: number) => sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
  const logo = `data:image/png;base64,${(await picture('#2255aa', 120, 60)).toString('base64')}`;

  await first.signIn(); await first.api('access/workspace', 'POST', { name: 'Grace Community Church', location: 'Accra' }); await first.api('access/activate', 'POST', {}); await first.api('access/enter', 'POST', {});
  assert.equal((await first.change({ logo })).sync, 'saving');
  const { user: drawn } = await first.me(); assert.equal(drawn.avatar.photo, null);
  await first.api('settings/account/photo', 'PUT', await picture('#bb7733', 700, 500)); await first.api('settings/account', 'PATCH', { displayName: 'Ama Mensah' });
  await until(first.settings, value => value.sync === 'account', 'the account has everything');

  // The other computer knows nobody until someone signs in. Then it shows whose it will be, while the first is still in use.
  assert.deepEqual(await second.brand(), { name: '', location: '', logo: null, tile: null });
  await second.signIn(); const status = await second.api('access/status'); assert.ok(status.otherComputer); assert.equal(status.admitted, false);
  const brand = await second.brand(); assert.equal(brand.name, 'Grace Community Church'); assert.equal(brand.location, 'Accra'); assert.match(brand.logo, /^\/api\/workspace\/logo\//);
  assert.deepEqual(await second.api(brand.logo.slice(5)), await first.api((await first.brand()).logo.slice(5)));

  // No internet on the first one. It goes on with the change, and sends it by itself later, also after a restart.
  await first.internet(false); await first.change({ name: 'Grace Community Church Tema' });
  assert.equal((await first.brand()).name, 'Grace Community Church Tema'); await until(first.settings, value => value.sync === 'waiting', 'it waits');
  assert.equal(cloud.state.workspace.name, 'Grace Community Church');
  await first.stop(); await first.start();
  await until(first.settings, value => value.sync === 'account', 'it is sent'); assert.equal(cloud.state.workspace.name, 'Grace Community Church Tema');

  // The very last change still makes it onto the next computer.
  await first.api('settings/account', 'PATCH', { displayName: 'Ama M.' }); await first.api('access/release', 'POST', {});
  assert.equal(cloud.identity.person.name, 'Ama M.'); assert.equal((await first.brand()).name, 'Grace Community Church Tema', 'signing in there again looks like home');
  await second.api('access/activate', 'POST', {}); await second.api('access/enter', 'POST', {});
  const { user } = await until(second.me, value => value.user.displayName === 'Ama M.', 'the name arrives');
  assert.equal(user.avatar.seed, drawn.avatar.seed, 'a drawn picture would be the same here'); assert.equal((await second.brand()).name, 'Grace Community Church Tema');
  const { format, width, height } = await sharp(await second.api(user.avatar.photo.slice(5))).metadata(); assert.deepEqual([format, width, height], ['webp', 320, 320]);
  assert.equal((await second.settings()).sync, 'account');
});

test('before the service exists, everything works on the computer and nothing is lost', { timeout: 120_000 }, async t => {
  const cloud = await startIdentityCloud(); t.after(() => cloud.close()); cloud.state.deployed = false;
  const only = await computer(t, cloud);
  await only.signIn(); await only.api('access/workspace', 'POST', { name: 'Grace', location: 'Accra' }); await only.api('access/activate', 'POST', {}); await only.api('access/enter', 'POST', {});
  await only.change({ name: 'Grace Community Church' }); await until(only.settings, value => value.sync === 'waiting', 'it waits');
  await only.api('access/release', 'POST', {}); await only.signIn(); await only.api('access/activate', 'POST', {}); await only.api('access/enter', 'POST', {});
  assert.equal((await only.brand()).name, 'Grace Community Church', 'the license’s older name doesn’t replace it');
  cloud.state.deployed = true; await only.change({ location: 'Tema' });
  await until(only.settings, value => value.sync === 'account', 'it is sent'); assert.deepEqual([cloud.state.workspace.name, cloud.state.workspace.location], ['Grace Community Church', 'Tema']);
});
