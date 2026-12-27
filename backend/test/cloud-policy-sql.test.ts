import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const directory = path.join(root, 'supabase/migrations');
const limits = fs.readdirSync(directory).find(name => name.endsWith('_lumen_abuse_limits.sql'))!;
// The team rehearsal migrations need a fuller Auth schema and are tested separately.
const chain = fs.readdirSync(directory).filter(name => name >= '20261020133159' && !/team|invite/.test(name)).sort();

test('the limits migration keeps every new table and function away from client roles', () => {
  const sql = fs.readFileSync(path.join(directory, limits), 'utf8');
  for (const [, name] of sql.matchAll(/create table (public\.\w+)/g)) {
    assert.ok(sql.includes(`alter table ${name} enable row level security;`), name);
    assert.match(sql, new RegExp(`revoke all on [^;]*${name.replace('.', '\\.')}[^;]* from public, anon, authenticated;`), name);
  }
  for (const [definition, name] of sql.matchAll(/create (?:or replace )?function ((?:public|lumen_ops)\.\w+)[\s\S]*?as \$\$/g)) {
    assert.match(definition, /set search_path = ''/, name);
    // A replaced function keeps its grants; a new one starts open.
    if (!definition.includes('or replace')) assert.match(sql.slice(sql.lastIndexOf('do $$ declare f text')), new RegExp(name.replace('.', '\\.') + '\\('), `${name} is revoked`);
  }
});

// Explicit opt-in, like the Docker schema test: LUMEN_TEST_POSTGRES is the
// folder holding initdb, postgres and psql (for example /opt/homebrew/bin).
// Starts its own server on a private socket, without any network port.
const bin = process.env.LUMEN_TEST_POSTGRES;
test('cloud rules on a real Postgres: every policy check, and an upgrade during a service', { skip: !bin, timeout: 120_000 }, async () => {
  const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'lumen-pg-')), data = path.join(home, 'data'); // Socket paths must stay short.
  const env = { ...process.env, LC_ALL: 'C' };
  const psql = (database: string, args: string[]) => {
    const result = spawnSync(path.join(bin!, 'psql'), ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', home, '-U', 'postgres', '-d', database, ...args], { env, encoding: 'utf8', timeout: 60_000 });
    assert.equal(result.status, 0, `${args.join(' ')}\n${result.stderr.slice(-2000)}`);
    return result.stdout.trim();
  };
  const run = (database: string, sql: string) => psql(database, ['-At', '-c', sql]);
  const create = (database: string, migrations: string[]) => {
    psql('postgres', ['-c', `create database ${database}`]);
    psql(database, ['-f', path.join(root, 'backend/test/operator-alerts-fixture.sql')]);
    for (const name of migrations) psql(database, ['-1', '-f', path.join(directory, name)]);
  };
  const made = spawnSync(path.join(bin!, 'initdb'), ['-D', data, '-U', 'postgres', '-A', 'trust', '--locale=C', '--encoding=UTF8'], { env, encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const server = spawn(path.join(bin!, 'postgres'), ['-D', data, '-k', home, '-c', 'listen_addresses=', '-c', 'fsync=off'], { env, stdio: 'ignore' });
  const stopped = new Promise(resolve => server.once('exit', resolve));
  try {
    for (let i = 0; spawnSync(path.join(bin!, 'psql'), ['-X', '-h', home, '-U', 'postgres', '-c', 'select 1'], { env }).status !== 0; i++) {
      assert.ok(i < 100 && server.exitCode === null, 'Postgres did not start'); await new Promise(resolve => setTimeout(resolve, 100));
    }
    create('rules', chain);
    for (const file of ['supabase/tests/abuse-limits.sql', ...['pro-time', 'cloud-listening', 'cloud-authoring', 'license-plans', 'concierge-upgrades', 'remote-links', 'identity', 'trial-clocks'].map(name => `backend/test/${name}-policy.sql`), 'backend/test/operator-alerts.sql']) psql('rules', ['-f', path.join(root, file)]);

    // Upgrading while church A is live, after church B's counters were inflated.
    create('upgrade', chain.filter(name => name < limits));
    // The trial clocks must also fit a project that does not have the limits yet.
    create('without_limits', chain.filter(name => name !== limits));
    psql('without_limits', ['-f', path.join(root, 'backend/test/trial-clocks-policy.sql')]);
    // The limits put their own reading back when they come second (as on production, 27 December 2026).
    // The block that docs/DISTRIBUTION.md names mends it.
    psql('without_limits', ['-1', '-f', path.join(directory, limits)]);
    const clocks = fs.readFileSync(path.join(directory, chain.find(name => name.endsWith('_lumen_trial_clocks.sql'))!), 'utf8');
    const mend = clocks.slice(clocks.indexOf('do $$', clocks.indexOf('-- The checks read one line of lumen_pro_time')));
    run('without_limits', mend.slice(0, mend.indexOf('end $$;') + 7));
    psql('without_limits', ['-f', path.join(root, 'backend/test/trial-clocks-policy.sql')]);
    const a = '20000000-0000-4000-8000-00000000000a', b = '20000000-0000-4000-8000-00000000000b', proof = "repeat('a',64)";
    run('upgrade', `insert into auth.users values ('00000000-0000-4000-8000-00000000000a','a@example.test',now()),('00000000-0000-4000-8000-00000000000b','b@example.test',now());
      insert into lumen_workspaces(id,owner_id,name) select ('10000000-0000-4000-8000-00000000000'||x)::uuid,('00000000-0000-4000-8000-00000000000'||x)::uuid,'Church '||x from unnest(array['a','b']) x;
      insert into lumen_installations(id,workspace_id,secret_hash,label,created_at) select ('20000000-0000-4000-8000-00000000000'||x)::uuid,('10000000-0000-4000-8000-00000000000'||x)::uuid,${proof},'Mac',now()-interval '1 day' from unnest(array['a','b']) x;
      select lumen_listening_access('${a}',${proof},true);
      update lumen_listening_limits set last_started_at=now()-interval '1 hour',hour_started_at=now()-interval '1 hour',day_started_at=now()-interval '1 hour';
      insert into lumen_usage_reports(installation_id,reported_at) values('${a}',now()-interval '1 hour');
      select lumen_report_usage('${b}',${proof},0,1000000000);`);
    psql('upgrade', ['-1', '-f', path.join(directory, limits)]);
    run('upgrade', `select lumen_report_usage('${a}',${proof},3600,3600)`);
    assert.equal(run('upgrade', `select cloud_listen_seconds from lumen_usage_months where workspace_id='10000000-0000-4000-8000-00000000000a'`), '3600', 'use from a token issued before the upgrade still counts');
    run('upgrade', 'update lumen_pro_time_settings set free_monthly_budget_usd=0');
    assert.equal(run('upgrade', `select lumen_listening_access('${a}',${proof},true,true)->>'available'`), 'true', 'the service running during the upgrade can reconnect');
    assert.equal(run('upgrade', `select lumen_listening_access('${b}',${proof},true,true)->>'status'`), '429');
    // What the functions deployed before the upgrade call.
    assert.equal(run('upgrade', `set role service_role; select lumen_authoring_refund(p_device:='${a}',p_hash:=${proof},p_cost:=1)`), '');
  } finally {
    server.kill('SIGINT'); await stopped;
    await fsp.rm(home, { recursive: true, force: true });
  }
});
