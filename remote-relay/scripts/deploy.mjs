import { spawn } from 'node:child_process';
import { Resolver } from 'node:dns/promises';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REMOTE_ORIGIN } from '../../shared/remote-control.js';
import { fromBase64Url } from '../../shared/remote-link.js';
import { passKeys } from '../src/pass.js';
import { headersFor, isMain } from './build.mjs';

// Puts the relay online, after checking what could go wrong without anyone noticing.
//   node scripts/deploy.mjs staging|production            checks, then deploys
//   node scripts/deploy.mjs staging|production --check    checks what this computer knows by itself, and stops

const root = fileURLToPath(new URL('../', import.meta.url));
/** The only sign-in and the only account this may use. The sign-in without a name can belong to any account. */
export const PROFILE = 'lumen-live', ACCOUNT = 'de0e0617f18ffa2869f600e427269ca7';
const NAMES = { staging: 'lumen-remote-relay-staging', production: 'lumen-remote-relay' };
/** Everything else that starts like this can sign in as someone else or send the deploy somewhere else. */
const WRANGLERS = /^(?:CLOUDFLARE|CF|WRANGLER)_/, HARMLESS = new Set(['CLOUDFLARE_AUTH_USE_KEYRING', 'WRANGLER_SEND_METRICS', 'WRANGLER_SEND_ERROR_REPORTS', 'WRANGLER_HIDE_BANNER', 'WRANGLER_LOG', 'WRANGLER_LOG_PATH']);

/** What went wrong, in words for the person who has to fix it. */
export class Refused extends Error {}
/** @returns {never} */
const stop = message => { throw new Refused(message); };

/** Wrangler from this package. Its input stays closed unless it deploys, so it can't open a sign-in or ask anything. */
const wrangler = (args, { show = false } = {}) => new Promise(resolve => {
  const child = spawn(process.execPath, [path.join(root, 'node_modules/wrangler/bin/wrangler.js'), ...args], {
    cwd: root, stdio: show ? 'inherit' : ['ignore', 'pipe', 'ignore'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
  });
  let output = '';
  child.stdout?.on('data', data => { output += data; });
  child.on('error', () => resolve({ code: 1, output })); child.on('close', code => resolve({ code: code ?? 1, output }));
});
/** The settings as wrangler would deploy them, with everything an environment inherits. */
export async function readConfig(target) {
  const { unstable_readConfig } = await import('wrangler');
  return unstable_readConfig({ config: path.join(root, 'wrangler.jsonc'), env: target });
}
const readText = name => readFile(path.join(root, name), 'utf8').catch(() => null);
const exists = name => access(path.join(root, name)).then(() => true, () => false);
/** Every address and alias a name has. Empty when it has none; an error when nobody could say. */
export async function lookup(host, { servers, timeout = 5000 } = {}) {
  const resolver = new Resolver({ timeout, tries: 2 });
  if (servers) resolver.setServers(servers);
  const answers = await Promise.all([resolver.resolve4(host), resolver.resolve6(host), resolver.resolveCname(host)].map(answer => answer.catch(error => {
    if (['ENOTFOUND', 'ENODATA'].includes(error.code)) return []; throw error;
  })));
  return answers.flat();
}

/** @param {string[]} args Everything else is real unless a test says otherwise. */
export async function deploy(args, options = {}) {
  const real = { env: process.env, run: wrangler, readConfig, readText, exists, lookup, fetch: globalThis.fetch, wait: ms => new Promise(done => setTimeout(done, ms)), log: console.log };
  const { env, run, fetch, wait, log, ...tools } = { ...real, ...options };
  const [target, mode] = args, only = mode === '--check';
  if (!Object.hasOwn(NAMES, target) || args.length !== (only ? 2 : 1)) stop('Say where to: staging or production, and nothing else. More words could change what was checked here.');

  // Without the two dashes npm takes such a word for itself, and what was meant as a check would be a deploy.
  if (Object.keys(env).some(name => /^npm_config_(?:check|dry_run)$/i.test(name))) stop(`npm kept a word for itself. With two dashes it gets here: npm run deploy:${target} -- --check`);

  // ── What this computer knows by itself ──
  const loud = Object.keys(env).find(name => WRANGLERS.test(name) && env[name] && !HARMLESS.has(name));
  if (loud) stop(`${loud} is set. It can change who signs in, or where this goes. Unset it first.`);
  for (const name of ['.env', '.env.local', `.env.${target}`, `.env.${target}.local`]) if (await tools.exists(name)) stop(`Wrangler would read ${name} and could sign in with what is in it. Move it away first.`);
  const config = await tools.readConfig(target), host = checkConfig(target, config), origin = await checkPage(target, host, tools);
  const { output } = await run(['auth', 'list']);
  if (!output.split('\n').some(line => line.split('│')[1]?.trim() === PROFILE)) stop(`Wrangler has no sign-in called ${PROFILE}. The owner makes it once: npx wrangler auth create ${PROFILE}`);
  if (only) { log(`Everything this computer can check is ready for ${target}. Nothing was deployed.`); return { origin, deployed: false }; }

  // ── What only the internet knows ──
  const here = ['--config', 'wrangler.jsonc', '--env', target, '--profile', PROFILE];
  if ((await run(['kv', 'namespace', 'list', ...here])).code !== 0) stop(`The sign-in ${PROFILE} doesn’t reach the account in wrangler.jsonc. Check the internet connection, or sign in again: npx wrangler auth create ${PROFILE}`);
  if (config.vars.TURN === 'on') {
    const { code, output: names } = await run(['secret', 'list', ...here]);
    if (code !== 0 || !['TURN_KEY_ID', 'TURN_KEY_API_TOKEN'].every(name => names.includes(`"${name}"`))) stop('TURN is on, but its two secrets aren’t there. Deploy once with TURN off, add them with wrangler secret put, then turn it on.');
  }
  // Without a terminal, wrangler takes over a name that already belongs to something, and says nothing.
  if (target === 'production' && await taken(host, tools.lookup) && !await ours(origin, fetch)) stop(`${host} already belongs to something that isn’t this relay. Look at it in the Cloudflare dashboard first.`);
  if ((await run(['deploy', ...here, '--strict', '--autoconfig=false'], { show: true })).code !== 0) stop('Wrangler stopped. It says why above.');

  // A new name needs a moment for its certificate.
  for (let tries = 0; tries < 24; tries++) { if (await ours(origin, fetch)) { log(`The relay answers at ${origin}.`); return { origin, deployed: true, answers: true }; } await wait(5000); }
  log(`It is deployed, but ${origin}/v1/health doesn’t answer yet. A new name can take some minutes.`);
  return { origin, deployed: true, answers: false };
}

/** Returns production's hostname. @param {string} target @param {any} config */
function checkConfig(target, config) {
  const { vars, routes = [] } = config, keys = passKeys(vars?.PASS_KEYS);
  if (config.name !== NAMES[target] || config.account_id !== ACCOUNT) stop('wrangler.jsonc names another Worker or another account than the one that was approved.');
  let host = '';
  if (target === 'production') {
    host = routes[0]?.pattern ?? '';
    // Both names are the website. A custom domain would take them over.
    if (/^www\./.test(host) || host.split('.').length < 3) stop(`${host || 'The address'} is the website’s. The relay needs a name of its own.`);
    if (routes.length !== 1 || routes[0].custom_domain !== true || config.workers_dev !== false || `https://${host}` !== REMOTE_ORIGIN) stop(`Production has exactly one address, ${REMOTE_ORIGIN}, as a custom domain.`);
  } else if (routes.length || config.route || config.workers_dev !== true) stop('Staging has no address of its own. It stays on workers.dev.');
  if (!keys.length) stop('PASS_KEYS is empty, so no station could connect. Copy the public keys from Lumen’s cloud into wrangler.jsonc. README.md says how.');
  if (!keys.every(key => /^[A-Za-z0-9_-]{43}$/.test(key) && fromBase64Url(key).length === 32)) stop('PASS_KEYS has something in it that isn’t a public key: 43 letters and digits each, with commas between them.');
  if (!['on', 'off'].includes(vars.TURN) || ![vars.TURN_DAILY, vars.TURN_TOTAL].every(value => /^\d{1,7}$/.test(value))) stop('TURN has to be "on" or "off", and TURN_DAILY and TURN_TOTAL numbers.');
  if (config.observability?.logs?.invocation_logs !== false) stop('Logs of every call are on. They would keep the address of every phone. Set invocation_logs to false.');
  return host;
}

/** Returns the address the page in dist was built for, which has to be the one it is going to. */
async function checkPage(target, host, { readText: text, exists: there }) {
  const headers = await text('dist/_headers'), built = `https://${/ wss:\/\/([a-z0-9.-]+) /.exec(headers ?? '')?.[1] ?? ''}`;
  const example = target === 'production' ? `https://${host}` : `https://${NAMES.staging}.<your subdomain>.workers.dev`;
  if (headers === null || !await there('dist/index.html')) stop(`There is no phone page in dist. Build it first: npm run build -- ${example}`);
  const right = target === 'production' ? built === example : new RegExp(`^https://${NAMES.staging}\\.[a-z0-9-]+\\.workers\\.dev$`).test(built);
  if (!right || headers !== headersFor(built)) stop(`The page in dist was built for another address, or by an older script. Build it again: npm run build -- ${example}`);
  return built;
}
const taken = async (host, ask) => { try { return (await ask(host)).length > 0; } catch { return stop(`Couldn’t find out whether ${host} is free. Check the internet connection and try again.`); } };
async function ours(origin, fetch) {
  try {
    const answer = await fetch(`${origin}/v1/health`, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    return answer.status === 200 && (await answer.json())?.service === 'lumen-remote-relay';
  } catch { return false; }
}

if (isMain(import.meta.url)) {
  try { await deploy(process.argv.slice(2)); }
  catch (error) { console.error(error instanceof Refused ? error.message : error); process.exitCode = 1; }
}
