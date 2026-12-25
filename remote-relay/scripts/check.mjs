import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Types, syntax, and what wrangler makes of each environment. Nothing is deployed and nobody is asked.

const root = fileURLToPath(new URL('../', import.meta.url)), folder = await mkdtemp(path.join(tmpdir(), 'lumen-relay-check-'));
/** One command of its own, all at the same time. @param {string} name @param {string[]} args */
const run = (name, args) => new Promise(resolve => {
  let output = '';
  const child = spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', WRANGLER_LOG_PATH: path.join(folder, 'logs') } });
  child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
  child.on('error', error => resolve({ name, ok: false, output: error.message })); child.on('close', code => resolve({ name, ok: code === 0, output }));
});
try {
  const files = (await Promise.all(['src', 'scripts', 'test'].map(async where => (await readdir(path.join(root, where), { recursive: true })).filter(name => /\.m?js$/.test(name)).map(name => path.join(where, name))))).flat();
  // An empty folder stands in for the page, which is only built before a deploy.
  const bundle = environment => run(`bundle for ${environment || 'this computer'}`, ['node_modules/wrangler/bin/wrangler.js', 'deploy', '--dry-run', '--config', 'wrangler.jsonc', '--env', environment, '--strict', '--autoconfig=false', '--assets', folder, '--outdir', path.join(folder, `out-${environment}`)]);
  const results = await Promise.all([run('types', ['node_modules/typescript/bin/tsc', '--noEmit']), ...files.map(name => run(name, ['--check', name])), ...['', 'staging', 'production'].map(bundle)]);
  for (const { name, ok, output } of results) if (!ok) console.error(`✘ ${name}\n${output}`);
  const wrong = results.filter(({ ok }) => !ok).length;
  console.log(wrong ? `${wrong} of ${results.length} checks failed.` : `All ${results.length} checks passed.`);
  process.exitCode = wrong ? 1 : 0;
} finally { await rm(folder, { recursive: true, force: true }); }
