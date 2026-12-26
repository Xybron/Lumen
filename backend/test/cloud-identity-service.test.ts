import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { BODY_LIMIT, createIdentityHandler, StepError } from '../../supabase/functions/lumen-identity/handler.ts';

const proof = { deviceId: randomUUID(), secret: 'a'.repeat(64) }, hash = createHash('sha256').update(proof.secret).digest('hex'), owner = randomUUID();
const migration = fs.readFileSync(new URL('../../supabase/migrations/20261226190000_lumen_identity.sql', import.meta.url), 'utf8');
type Dependencies = Parameters<typeof createIdentityHandler>[0];
const answer = { available: true, workspaceId: randomUUID(), church: { name: 'Grace Chapel', location: '' }, person: {} };
/** The service with what it asked of the database. */
function service(deps: Partial<Dependencies> = {}) {
  const asked: unknown[][] = [];
  const handler = createIdentityHandler({ account: async token => token === 'good' ? owner : undefined, installed: async () => true, sync: async (...args) => { asked.push(args); return answer; }, ...deps });
  return { asked, post: (body: unknown, init: RequestInit = {}, action = 'sync') => handler(new Request(`https://service.example/functions/v1/lumen-identity/${action}`, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...init })) };
}
const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#4488cc' } });
const png = (await solid(20, 10).png().toBuffer()).toString('base64'), webp = (await solid(320, 320).webp().toBuffer()).toString('base64');

test('a computer proves itself with its activation, and the database only sees a fingerprint of the secret', async () => {
  const { asked, post } = service(), workspaceId = randomUUID(), have = { logo: 'b'.repeat(64) };
  const response = await post({ ...proof, workspaceId, have, church: { name: { value: 'Grace Chapel', age: 12.5 }, location: { value: '', age: 0 }, logo: { value: png, age: null } }, person: { name: { value: 'Ama', age: 3 }, photo: { value: webp, age: 4 } } });
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { workspaceId: answer.workspaceId, church: answer.church, person: {} });
  assert.deepEqual(asked, [[{ deviceId: proof.deviceId, secretHash: hash }, { workspaceId, have,
    church: { name: { value: 'Grace Chapel', age: 12.5 }, location: { value: '', age: 0 }, logo: { value: png, age: null } }, person: { name: { value: 'Ama', age: 3 }, photo: { value: webp, age: 4 } } }]]);
  assert.equal((await post({ ...proof, church: { logo: { value: null, age: 0 } } })).status, 200, 'null removes a picture');
});

test('someone who just signed in proves it with their account, confirmed and still valid', async () => {
  const { asked, post } = service(), as = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await post({}, as('good'))).status, 200);
  assert.deepEqual(asked, [[{ owner }, { have: {}, church: {}, person: {} }]]);
  assert.equal((await post({}, as('ended'))).status, 401);
  assert.equal((await post({ ...proof }, as('ended'))).status, 401, 'an account that isn’t good is not made up for');
  assert.equal(asked.length, 1);
});

test('anything else is refused before the database is asked', async () => {
  const { asked, post } = service(), change = (value: unknown, age: unknown = 0) => ({ value, age });
  for (const [status, body] of [
    [401, {}], [401, { deviceId: proof.deviceId }], [401, { ...proof, secret: 'A'.repeat(64) }], [401, { ...proof, deviceId: 'mine' }],
    [400, 'not json'], [400, 'null'], [400, '[]'], [400, { ...proof, plan: 'pro' }], [400, { ...proof, workspaceId: 'x' }], [400, { ...proof, have: { logo: 'x' } }], [400, { ...proof, have: { name: 'b'.repeat(64) } }],
    ...[change(''), change('  '), change('x'.repeat(81)), change('two\nlines'), change(' Grace'), change('Grace\u202e'), change(null), change(7), change('Grace', -1), change('Grace', '5'), { value: 'Grace' }, { ...change('Grace'), by: 'me' }, 'Grace', null]
      .map(name => [400, { ...proof, church: { name } }] as const),
    [400, { ...proof, church: { location: change('x'.repeat(121)) } }], [400, { ...proof, church: { plan: change('pro') } }], [400, { ...proof, person: { name: change('x'.repeat(61)) } }],
    // A picture is what its first bytes say, not what it is sent as.
    ...[webp, png.slice(0, -1), `${png.slice(0, 40)}\n${png.slice(41)}`, `iVBORw0KGgo${'A'.repeat(600_001)}`, `data:image/png;base64,${png}`, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')]
      .map(logo => [400, { ...proof, church: { logo: change(logo) } }] as const),
    [400, { ...proof, person: { photo: change(png) } }],
    [413, 'x'.repeat(BODY_LIMIT + 1)],
  ] as const) assert.equal((await post(body)).status, status, JSON.stringify(body).slice(0, 120));
  assert.equal((await post({ ...proof }, {}, 'people')).status, 404);
  assert.equal((await createIdentityHandler({ account: assert.fail, installed: assert.fail, sync: assert.fail })(new Request('https://service.example/functions/v1/lumen-identity/sync'))).status, 405);
  assert.equal(asked.length, 0);
});

test('pictures from an unknown computer never reach the database', async () => {
  const known: unknown[][] = [], { asked, post } = service({ installed: async (...args) => { known.push(args); return false; } }), picture = (value: string | null) => ({ value, age: 0 });
  for (const sent of [{ church: { logo: picture(png) } }, { person: { photo: picture(webp) } }]) {
    const response = await post({ ...proof, ...sent }); assert.equal(response.status, 403); assert.match((await response.json()).error, /Sign in to continue/);
  }
  assert.deepEqual([known, asked], [[[proof.deviceId, hash], [proof.deviceId, hash]], []]);
  // Words are small: the database checks the proof itself, in one step.
  assert.equal((await post({ ...proof, church: { name: { value: 'Grace', age: 0 }, logo: picture(null) } })).status, 200);
  assert.equal((await post({ church: { logo: picture(png) } }, { headers: { Authorization: 'Bearer good' } })).status, 200, 'an account is checked already');
  assert.equal(known.length, 2);
});

test('a refusal arrives in its own words, and a failure says nothing about anyone', async t => {
  const refused = await service({ sync: async () => ({ status: 429, error: 'Too many changes in a short time.' }) }).post(proof);
  assert.equal(refused.status, 429); assert.deepEqual(await refused.json(), { error: 'Too many changes in a short time.' });
  const lines: string[] = []; t.mock.method(console, 'error', (...parts: unknown[]) => { lines.push(parts.join(' ')); });
  for (const error of [new StepError('sync unavailable 57014'), new Error('duplicate key: Ama Mensah')]) {
    const failed = await service({ sync: async () => { throw error; } }).post(proof);
    assert.equal(failed.status, 503); assert.doesNotMatch(await failed.text(), /Ama|57014/);
  }
  assert.deepEqual(lines, ['lumen-identity: sync failed: sync unavailable 57014', 'lumen-identity: sync failed: Error']);
});

test('the migration keeps every new table and function away from client roles', () => {
  const tables = [...migration.matchAll(/create table if not exists (public\.\w+)/g)].map(match => match[1]), functions = [...migration.matchAll(/create or replace function (public\.\w+)[\s\S]*?as \$\$/g)];
  assert.equal(tables.length, 4); assert.equal(functions.length, 4);
  const revoked = migration.match(/revoke all on (public\.lumen_identity_settings[^;]*) from public, anon, authenticated;/)![1];
  for (const table of tables) { assert.ok(migration.includes(`alter table ${table} enable row level security;`), table); assert.ok(revoked.includes(table), table); }
  for (const [definition, name] of functions) { assert.match(definition, /set search_path = ''/, name); assert.doesNotMatch(definition, /security definer/, name); assert.ok(migration.slice(migration.lastIndexOf('do $$ declare f text')).includes(`'${name}(`), name); }
  assert.doesNotMatch(migration, /drop |alter table public\.lumen_(?:workspaces|installations)/, 'what is there already stays as it is');
});
