import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ACCOUNT, PROFILE, Refused, deploy, lookup, readConfig } from '../scripts/deploy.mjs';
import { headersFor } from '../scripts/build.mjs';
import { passKeys } from '../src/pass.js';
import { createCloud, root } from './helpers.js';

// The guard in front of a deploy. Nothing in here deploys, signs in or looks anything up: all of that is injected.

const { publicKey } = await createCloud(), HOST = 'remote.lumenlive.app', STAGING = 'https://lumen-remote-relay-staging.some-name.workers.dev';
const real = { staging: await readConfig('staging'), production: await readConfig('production') };
const LIST = name => `┌─────────┬───────────────────┐\n│ Profile │ Bound Directories │\n├─────────┼───────────────────┤\n│ ${name} │ /Users/someone/${PROFILE} │\n└─────────┴───────────────────┘\n`;

/** Everything is right, except for what a test changes. */
async function attempt(args, { config = value => value, files = {}, runs = {}, dns = [], health = null, env = {} } = {}) {
  const [target] = args, did = { runs: [], lookups: [], fetches: [], log: [], waits: 0 }, all = { 'dist/index.html': '<!doctype html>', 'dist/_headers': headersFor(target === 'production' ? `https://${HOST}` : STAGING), ...files };
  const answers = { 'auth list': { code: 0, output: LIST(PROFILE) }, 'kv namespace': { code: 0, output: '[]' }, 'secret list': { code: 0, output: '[{"name":"TURN_KEY_ID"},{"name":"TURN_KEY_API_TOKEN"}]' }, 'deploy --config': { code: 0, output: '' }, ...runs };
  let deployed = false;
  try {
    did.result = await deploy(args, {
      env, readText: async name => all[name] ?? null, exists: async name => all[name] !== undefined && all[name] !== null,
      readConfig: async name => { const copy = structuredClone(real[name]); copy.vars.PASS_KEYS = publicKey; return config(copy) ?? copy; },
      run: async (command, options = {}) => { did.runs.push({ command, show: !!options.show }); const key = command.slice(0, 2).join(' '); if (key.startsWith('deploy')) deployed = true; return answers[key]; },
      lookup: async host => { did.lookups.push(host); if (dns instanceof Error) throw dns; return dns; },
      fetch: async url => { did.fetches.push(url); const answer = typeof health === 'function' ? health({ deployed, tries: did.fetches.length }) : health; if (!answer) throw new TypeError('fetch failed'); return answer; },
      wait: async () => { did.waits++; }, log: line => did.log.push(line),
    });
  } catch (error) { if (!(error instanceof Refused)) throw error; did.refused = error.message; }
  did.deployed = deployed;
  return did;
}
const healthy = () => Response.json({ service: 'lumen-remote-relay', messages: 1 }), afterwards = ({ deployed }) => deployed ? healthy() : null;
async function refuses(args, change, words) {
  const did = await attempt(args, { health: afterwards, ...change });
  assert.match(did.refused ?? 'nothing was refused', words); assert.equal(did.deployed, false);
  return did;
}

test('a deploy with everything right goes to the approved account, once', async () => {
  const staging = await attempt(['staging'], { health: afterwards }), production = await attempt(['production'], { health: afterwards });
  for (const [did, target, origin] of [[staging, 'staging', STAGING], [production, 'production', `https://${HOST}`]]) {
    assert.deepEqual([did.refused, did.result], [undefined, { origin, deployed: true, answers: true }]);
    assert.deepEqual(did.runs.at(-1), { command: ['deploy', '--config', 'wrangler.jsonc', '--env', target, '--profile', 'lumen-live', '--strict', '--autoconfig=false'], show: true });
    assert.equal(did.runs.filter(({ command }) => command[0] === 'deploy').length, 1);
    // Everything that signs in names the profile, or it would be the sign-in of whoever used wrangler last.
    assert.ok(did.runs.filter(({ command }) => command[0] !== 'auth').every(({ command }) => command[command.indexOf('--profile') + 1] === PROFILE && command[command.indexOf('--env') + 1] === target));
  }
  assert.deepEqual([staging.lookups, production.lookups], [[], [HOST]]);
});

test('--check asks nobody and deploys nothing', async () => {
  for (const target of ['staging', 'production']) {
    const did = await attempt([target, '--check']);
    assert.deepEqual([did.refused, did.result.deployed, did.deployed], [undefined, false, false]);
    assert.deepEqual([did.runs.map(({ command }) => command), did.lookups, did.fetches], [[['auth', 'list']], [], []]);
  }
  await refuses(['production', '--check'], { runs: { 'auth list': { code: 0, output: 'No profiles found. Run `wrangler login` to get started.\n' } } }, /no sign-in called lumen-live/);
});

test('it takes no other words, no other sign-in and no other target', async () => {
  for (const args of [[], ['prod'], ['local'], ['toString'], ['--check'], ['staging', 'production'], ['production', '--force'], ['production', '--check', '--force'], ['production', '--var', 'TURN:on']]) await refuses(args, {}, /staging or production, and nothing else/);
  for (const name of ['CLOUDFLARE_API_TOKEN', 'CF_API_TOKEN', 'CLOUDFLARE_API_KEY', 'CLOUDFLARE_EMAIL', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_ENV', 'CLOUDFLARE_API_BASE_URL', 'WRANGLER_API_ENVIRONMENT', 'WRANGLER_CI_OVERRIDE_NAME']) {
    const { refused } = await refuses(['staging'], { env: { PATH: '/bin', [name]: 'secret-value' } }, new RegExp(`^${name} is set`)); assert.ok(!refused.includes('secret-value'));
  }
  const did = await attempt(['staging', '--check'], { env: { PATH: '/bin', CLOUDFLARE_API_TOKEN: '', CLOUDFLARE_AUTH_USE_KEYRING: 'true', WRANGLER_SEND_METRICS: 'false' } }); assert.equal(did.refused, undefined);
  for (const name of ['.env', '.env.local', '.env.staging', '.env.staging.local']) await refuses(['staging'], { files: { [name]: 'X=1' } }, /Move it away/);
  // `npm run deploy:production --check`, without the two dashes in between.
  for (const name of ['npm_config_check', 'npm_config_dry_run']) await refuses(['production'], { env: { [name]: 'true' } }, /With two dashes it gets here: npm run deploy:production -- --check/);
  // The name has to be the profile's, not part of a folder's.
  await refuses(['staging'], { runs: { 'auth list': { code: 0, output: LIST('default') } } }, /no sign-in called lumen-live/);
  await refuses(['staging'], { runs: { 'auth list': { code: 0, output: LIST('lumen-live-old') } } }, /no sign-in called lumen-live/);
  const lost = await refuses(['staging'], { runs: { 'kv namespace': { code: 1, output: '' } } }, /doesn’t reach the account/); assert.deepEqual(lost.runs.at(-1).command.slice(0, 3), ['kv', 'namespace', 'list']);
});

test('both scripts really run, also through a link to their folder', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'lumen-relay-link-')); await symlink(path.join(root, 'scripts'), path.join(folder, 'scripts'));
  try {
    for (const [name, words] of [['deploy', /staging or production/], ['build', /which address the page is for/]]) for (const from of [root, folder]) {
      const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(from, 'scripts', `${name}.mjs`)], { encoding: 'utf8' });
      assert.deepEqual([status, stdout], [1, '']); assert.match(stderr, words);
    }
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('it refuses settings that nobody approved', async () => {
  const change = (what, value) => ({ config: config => { const path = what.split('.'), last = path.pop(); path.reduce((at, key) => at[key], config)[last] = value; } });
  for (const target of ['staging', 'production']) {
    await refuses([target], change('account_id', 'f'.repeat(32)), /another account/); await refuses([target], change('account_id', undefined), /another account/); await refuses([target], change('name', 'lumen'), /another Worker/);
    for (const keys of ['', ' , ', undefined]) await refuses([target], change('vars.PASS_KEYS', keys), /PASS_KEYS is empty/);
    for (const keys of ['REPLACE_ME', `${publicKey},x`, `${publicKey}=`, `${publicKey} ${publicKey}`, 'A'.repeat(42), 'A'.repeat(44)]) await refuses([target], change('vars.PASS_KEYS', keys), /isn’t a public key/);
    await refuses([target], change('vars.TURN', 'yes'), /TURN has to be/); await refuses([target], change('vars.TURN_TOTAL', 'many'), /TURN has to be/); await refuses([target], change('vars.TURN_DAILY', undefined), /TURN has to be/);
    await refuses([target], change('observability.logs.invocation_logs', true), /Logs of every call/); await refuses([target], change('observability', undefined), /Logs of every call/);
    assert.equal((await attempt([target, '--check'], change('vars.PASS_KEYS', ` ${publicKey}, ${publicKey} `))).refused, undefined);
  }
  for (const host of ['lumenlive.app', 'www.lumenlive.app', '']) await refuses(['production'], change('routes', [{ pattern: host, custom_domain: true }]), /website’s/);
  for (const routes of [[{ pattern: 'other.lumenlive.app', custom_domain: true }], [{ pattern: HOST }], [{ pattern: `${HOST}/*`, zone_name: 'lumenlive.app' }], [{ pattern: HOST, custom_domain: true }, { pattern: 'lumenlive.app', custom_domain: true }], ['remote.lumenlive.app/*']]) await refuses(['production'], change('routes', routes), /exactly one address|website’s/);
  await refuses(['production'], change('workers_dev', true), /exactly one address/); await refuses(['staging'], change('workers_dev', false), /stays on workers\.dev/);
  await refuses(['staging'], change('routes', [{ pattern: HOST, custom_domain: true }]), /stays on workers\.dev/);
});

test('it refuses a page that is missing or was built for another address', async () => {
  for (const target of ['staging', 'production']) {
    await refuses([target], { files: { 'dist/_headers': null } }, /no phone page in dist/); await refuses([target], { files: { 'dist/index.html': null } }, /no phone page in dist/);
    for (const headers of ['', headersFor('https://remote.example.com'), headersFor(target === 'production' ? STAGING : `https://${HOST}`), headersFor(target === 'production' ? `https://${HOST}` : STAGING).replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")]) await refuses([target], { files: { 'dist/_headers': headers } }, /built for another address/);
  }
  for (const origin of ['https://lumen-remote-relay-staging.workers.dev', 'https://other.some-name.workers.dev', 'https://lumen-remote-relay-staging.some-name.workers.dev.example.com']) await refuses(['staging'], { files: { 'dist/_headers': headersFor(origin) } }, /built for another address/);
});

test('production takes its name only when it is free or already the relay’s', async () => {
  const html = () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } });
  for (const before of [() => null, html, () => Response.json({ service: 'something-else' }), () => Response.json(null), () => new Response(null, { status: 301, headers: { Location: 'https://example.com/' } }), () => Response.json({ service: 'lumen-remote-relay' }, { status: 404 })]) {
    await refuses(['production'], { dns: ['192.0.2.1'], health: ({ deployed }) => deployed ? healthy() : before() }, /already belongs to something/);
  }
  await refuses(['production'], { dns: Object.assign(new Error('no'), { code: 'ESERVFAIL' }) }, /Couldn’t find out/);
  const again = await attempt(['production'], { dns: ['192.0.2.1'], health: healthy }); assert.equal(again.result.deployed, true); assert.deepEqual(again.fetches, [`https://${HOST}/v1/health`, `https://${HOST}/v1/health`]);
});

test('a name counts as free only when a DNS server says so', async () => {
  let reply; // Answers one kind of question, or gives a code, or says nothing.
  const server = createSocket('udp4'); await new Promise(done => server.bind(0, '127.0.0.1', done));
  server.on('message', (query, { port }) => {
    let end = 12; while (query[end]) end += query[end] + 1; end += 5;
    if (reply === null) return;
    const type = query.readUInt16BE(end - 4), data = reply[type], head = Buffer.alloc(12); query.copy(head, 0, 0, 2); head.writeUInt16BE(0x8180 | (reply.code ?? 0), 2); head.writeUInt16BE(1, 4); head.writeUInt16BE(data ? 1 : 0, 6);
    server.send(Buffer.concat([head, query.subarray(12, end), ...data ? [Buffer.from([0xc0, 12, 0, type, 0, 1, 0, 0, 0, 60, 0, data.length, ...data])] : []]), port, '127.0.0.1');
  });
  const ask = answer => { reply = answer; return lookup(HOST, { servers: [`127.0.0.1:${server.address().port}`], timeout: answer ? 5000 : 100 }); };
  try {
    assert.deepEqual(await ask({ code: 3 }), []); assert.deepEqual(await ask({}), []);
    assert.deepEqual(await ask({ 1: [192, 0, 2, 1] }), ['192.0.2.1']); assert.deepEqual(await ask({ 28: [0x20, 1, 0xd, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1] }), ['2001:db8::1']);
    assert.deepEqual(await ask({ 5: [1, 97, 1, 98, 0] }), ['a.b']);
    for (const answer of [{ code: 2 }, { code: 5 }, null]) await assert.rejects(ask(answer));
  } finally { server.close(); }
});

test('TURN needs its secrets first', async () => {
  const on = config => { config.vars.TURN = 'on'; };
  for (const output of ['[]', '[{"name":"TURN_KEY_ID"}]']) await refuses(['staging'], { config: on, runs: { 'secret list': { code: 0, output } } }, /two secrets/);
  await refuses(['staging'], { config: on, runs: { 'secret list': { code: 1, output: '' } } }, /two secrets/);
  assert.equal((await attempt(['staging'], { config: on, health: afterwards })).result.answers, true);
  assert.ok((await attempt(['staging'], { health: afterwards })).runs.every(({ command }) => command[0] !== 'secret'));
});

test('it says what happened afterwards', async () => {
  const slow = await attempt(['production'], { health: ({ deployed, tries }) => deployed && tries > 3 ? healthy() : null }); assert.deepEqual([slow.result.answers, slow.waits], [true, 3]);
  const never = await attempt(['production']); assert.deepEqual(never.result, { origin: `https://${HOST}`, deployed: true, answers: false }); assert.match(never.log.at(-1), /doesn’t answer yet/);
  const failed = await attempt(['staging'], { runs: { 'deploy --config': { code: 1, output: '' } } }); assert.match(failed.refused, /Wrangler stopped/); assert.deepEqual(failed.fetches, []);
});

test('the settings in the repository: only the live relay has a key, and its TURN stays small until someone hears about its use', async () => {
  for (const target of ['staging', 'production']) {
    assert.equal(real[target].account_id, ACCOUNT);
    assert.deepEqual(Object.keys(real[target].vars).sort(), ['PASS_KEYS', 'TURN', 'TURN_DAILY', 'TURN_TOTAL']);
    assert.deepEqual(Object.keys(real[target].exports), ['Station', 'TurnBudget']);
  }
  assert.equal(real.staging.vars.PASS_KEYS, ''); assert.equal(real.staging.vars.TURN, 'off');
  assert.equal(passKeys(real.production.vars.PASS_KEYS).length, 1);
  // Raise this only together with an alert on how much TURN is used. README.md says why, under Costs.
  assert.ok(Number(real.production.vars.TURN_TOTAL) <= 48);
  assert.deepEqual(real.production.durable_objects.code_update_strategy, { mode: 'deferred', max_delay: 14400 });
});
