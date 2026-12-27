// Two accounts on one computer, in the real desktop shell: sign up, switch, come
// back, remove. A stand-in licensing service on this computer and a
// disposable folder; it never opens the operator's station or the real service.
// Usage: npm run build && node desktop/scripts/check-account-spaces.mjs [screenshot folder]
// LUMEN_SMOKE_APP names a built Lumen.app to check instead of the source. A
// temporary copy of it runs, because the stand-in service has to be named inside.
// LUMEN_SMOKE_RESOURCES names another copy of the native resources, for example
// the installed app's Contents/Resources. It is only read.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { inspectableApp } from './inspectable-app.mjs';
import { prepareSourceSmokeRuntime } from './source-smoke-runtime.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const require = createRequire(path.join(root, 'backend/package.json'));
const { _electron } = require('playwright-core');
const packaged = process.env.LUMEN_SMOKE_APP && await inspectableApp(path.join(process.env.LUMEN_SMOKE_APP, 'Contents/MacOS/Lumen'));
if (packaged) assert.notEqual(path.resolve(packaged, '../../..'), path.resolve(process.env.LUMEN_SMOKE_APP), 'Only a copy may be changed');
const electronPath = packaged || createRequire(path.join(root, 'desktop/package.json'))('electron');
const pictures = process.argv[2];

// The service: accounts, one license each, and the trial clock of a computer.
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const signed = value => { const payload = Buffer.from(JSON.stringify(value)).toString('base64url'); return { payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64url') }; };
const accounts = new Map(), active = new Map(), clocks = new Map(), released = [];
const allowance = 86400;
const service = http.createServer(async (req, res) => {
  let text = ''; for await (const part of req) text += part;
  const body = text ? JSON.parse(text) : {}, url = new URL(req.url, 'http://service'), action = url.pathname.split('/').pop();
  const json = (value, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
  const account = [...accounts.values()].find(entry => entry.id === req.headers.authorization?.slice(7));
  const user = entry => ({ id: entry.id, email: entry.email, email_confirmed_at: '2026-01-01T00:00:00Z' });
  const lease = (entry, deviceId, computer) => signed({ kind: 'license', issuer: 'lumen-lab', version: 1, plan: 'free', proExpiresAt: null, workspaceId: entry.workspace.id, ownerId: entry.id, deviceId, name: entry.workspace.name, location: '',
    issuedAt: Math.floor(Date.now() / 1000), expiresAt: Math.floor(Date.now() / 1000) + 86400 * 30,
    proTime: { allowanceSeconds: allowance, usedSeconds: clocks.get(computer) ?? 0, graceSeconds: 10800, graceUntil: null, aiQuickSeconds: 60, aiLongSeconds: 300, cloudPaused: false, resetsAt: Math.floor(Date.now() / 1000) + 86400 } });
  if (action === 'releases') return json(signed({ kind: 'release', issuer: 'lumen-lab', platform: process.platform, arch: process.arch, channel: 'stable', checkedAt: Math.floor(Date.now() / 1000), release: null }));
  if (action === 'signup') { accounts.set(body.email, { id: randomUUID(), email: body.email, password: body.password, workspace: null }); return json({}); }
  if (action === 'verify') { const entry = accounts.get(body.email); return json({ access_token: entry.id, user: user(entry) }); }
  if (action === 'token') { const entry = accounts.get(body.email); return entry?.password === body.password ? json({ access_token: entry.id, user: user(entry) }) : json({ msg: 'Invalid login credentials' }, 400); }
  if (action === 'computer') return json({ allowanceSeconds: allowance, remainingSeconds: allowance - (clocks.get(body.computer) ?? 0) });
  if (action === 'workspace') { if (body.name) account.workspace ??= { id: randomUUID(), name: body.name, location: '', license_status: 'approved' }; return json({ workspace: account.workspace, otherComputer: null }); }
  if (action === 'activate') { assert.match(body.computer, /^[0-9a-f]{64}$/); active.set(body.deviceId, { account, computer: body.computer }); return json({ lease: lease(account, body.deviceId, body.computer) }); }
  if (action === 'renew') { const known = active.get(body.deviceId); return known ? json({ lease: lease(known.account, body.deviceId, known.computer) }) : json({ error: 'Unknown' }, 403); }
  if (action === 'release') { released.push(active.get(body.deviceId)?.account.email); active.delete(body.deviceId); return json({ released: true }); }
  return json({ error: 'Not here' }, 503);
});
await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));

const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-desktop-smoke-')));
const { resources } = packaged ? { resources: path.resolve(packaged, '../../Resources') } : await prepareSourceSmokeRuntime(root, process.env.LUMEN_SMOKE_RESOURCES);
const configuration = path.join(resources, 'lumen/shared/distribution.js');
let text = await fs.readFile(configuration, 'utf8');
text = text.replace(/"url": "[^"]+"/, `"url": "http://127.0.0.1:${service.address().port}"`).replace(/"publicKey": "[^"]+"/, `"publicKey": ${JSON.stringify(publicKey.export({ type: 'spki', format: 'pem' }))}`);
await fs.writeFile(configuration, text);
// Whatever happens, this copy's station can only open the disposable folder.
if (packaged) { const bootstrap = path.join(resources, 'backend.cjs'); await fs.writeFile(bootstrap, `'use strict';\nif (!(process.env.LUMEN_DATA_DIR ?? '').startsWith(${JSON.stringify(directory + path.sep)})) { console.error('This copy only opens its test folder.'); process.exit(1); }\n${await fs.readFile(bootstrap, 'utf8')}`); }
if (packaged) execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--preserve-metadata=entitlements,flags', path.resolve(packaged, '../../..')], { stdio: 'ignore' });

const env = { ...process.env, LUMEN_DESKTOP_SMOKE_DIR: directory, LUMEN_DESKTOP_RESOURCES: resources, LUMEN_SMOKE_ACCOUNTS: '1' };
let application, page;
const settings = async () => JSON.parse(await fs.readFile(path.join(directory, 'app/desktop.json'), 'utf8'));
async function launch({ relaunch = false } = {}) {
  application = await _electron.launch({ executablePath: electronPath, args: [...(packaged ? [] : [path.join(root, 'desktop')]), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--mute-audio'], env, timeout: 60000 });
  assert.equal(await application.evaluate(({ app }) => app.isPackaged), Boolean(packaged));
  await application.evaluate(({ app, shell }, really) => { if (!really) app.relaunch = () => {}; globalThis.trashed = []; shell.trashItem = async folder => { globalThis.trashed.push(folder); await process.getBuiltinModule('node:fs/promises').rename(folder, `${folder}-trashed`); }; }, relaunch);
  page = await application.firstWindow(); page.setDefaultTimeout(20000);
}
/** What the operator sees as Lumen closing and opening again. */
async function reopened(action) {
  const closed = new Promise(resolve => application.process().once('exit', resolve));
  await action();
  const problem = page.locator('.account-picker-error').waitFor({ timeout: 25000 }).then(async () => { throw new Error(await page.locator('.account-picker-error').textContent()); }, () => new Promise(() => {}));
  await Promise.race([closed, problem, new Promise((_, reject) => setTimeout(() => reject(new Error('Lumen did not close to switch accounts.')), 25000).unref())]);
  await launch();
}
const button = (name, exact = true) => page.getByRole('button', { name, exact });
const picture = async name => { if (pictures) { await page.waitForTimeout(700); await page.screenshot({ path: path.join(pictures, `${name}.png`) }); } };
async function signUp(email, church) {
  await page.getByLabel('Email address', { exact: true }).fill(email); await page.locator('#welcome-password').fill('a-long-password-1');
  await button('Create free account').click(); await page.getByLabel('Verification code').fill('12345678'); await page.locator('form button[type=submit]').click();
  await page.locator('#welcome-password').fill('a-long-password-1'); await button('Sign in to Lumen').click();
  await page.getByLabel('Church or ministry name').fill(church); await page.getByRole('button', { name: 'Create workspace' }).click();
  await page.getByRole('button', { name: 'Activate this computer' }).click(); await page.getByRole('button', { name: 'Open Studio' }).click();
  await page.getByRole('button', { name: /^Account menu for/ }).first().waitFor();
}
// Stop well before a person would give up on it, and still tidy up.
const limit = setTimeout(() => { console.error('Took too long.'); void application?.process().kill(); }, 100000); limit.unref();
const checks = [], done = text => { checks.push(text); console.log(`ok  ${text}`); };
try {
  await launch();
  await button('Create account').click(); await page.getByRole('heading', { name: 'Create your account.' }).waitFor();
  assert.equal(await page.getByTestId('welcome-trial').count(), 0, 'nothing to say about a full trial');
  await signUp('media@church.test', 'Grace Church'); done('the first account opens in the station folder Lumen always had');
  const computer = [...active.values()][0].computer; clocks.set(computer, 10 * 3600);
  await fs.writeFile(path.join(directory, 'station', 'kept.txt'), 'first'); await page.evaluate(() => localStorage.setItem('only-first', 'yes'));

  await page.getByRole('button', { name: /^Account menu for/ }).first().click(); await picture('menu');
  await page.getByRole('menuitem', { name: 'Switch account' }).click(); await button('Switch account').click();
  await page.getByRole('heading', { name: 'Choose an account' }).waitFor(); await page.getByText('Grace Church').first().waitFor(); await picture('picker-signed-out');
  await reopened(() => button('Use another account').click()); done('switching closes Lumen and opens it again');
  const { space } = await settings(); assert.match(space, /^[0-9a-f-]{36}$/);
  await button('Create account').click(); await page.getByTestId('welcome-trial').waitFor();
  assert.match(await page.getByTestId('welcome-trial').textContent(), /14 h of free Pro time left/); await picture('sign-up-trial'); done('sign-up says what is left of the free Pro time');
  assert.equal(await page.evaluate(() => localStorage.getItem('only-first')), null);
  await signUp('youth@church.test', 'Youth Church');
  await fs.access(path.join(directory, 'stations', space, 'lumen.db')); assert.equal(await fs.readFile(path.join(directory, 'station', 'kept.txt'), 'utf8'), 'first'); done('the second account has its own folder and storage');
  const status = await page.evaluate(async () => (await fetch('/api/access/status')).json()); assert.equal(status.proTime.remainingSeconds, 14 * 3600); assert.equal(status.workspace.name, 'Youth Church');

  await page.getByRole('button', { name: /^Account menu for/ }).first().click(); await page.getByRole('menuitem', { name: 'Switch account' }).click(); await button('Switch account').click();
  await page.getByRole('heading', { name: 'Choose an account' }).waitFor(); await reopened(() => page.getByRole('button', { name: /Grace Church/ }).click());
  const email = page.getByLabel('Email address', { exact: true }); await email.waitFor(); assert.equal(await email.inputValue(), 'media@church.test');
  assert.equal(await page.evaluate(() => localStorage.getItem('only-first')), 'yes'); await picture('back-password'); done('coming back asks for the password, and everything is there');
  await page.locator('#welcome-password').fill('a-long-password-1'); await button('Sign in to Lumen').click(); await page.getByRole('button', { name: 'Open Studio' }).or(page.getByRole('button', { name: /^Account menu for/ })).first().waitFor();

  await application.close(); await launch(); // The ordinary way in, with two accounts here.
  await page.waitForFunction(() => document.querySelector('.account-picker, .account-trigger'));
  if (!await page.locator('.account-picker').count()) { await page.locator('.account-trigger').first().click(); await page.getByRole('menuitem', { name: 'Switch account' }).click(); await button('Switch account').click(); }
  await picture('picker'); await page.getByRole('button', { name: 'Remove youth@church.test from this computer' }).click();
  await page.getByRole('heading', { name: 'Remove this account from this computer?' }).waitFor(); await picture('remove'); await button('Move to Trash').click();
  await page.getByRole('button', { name: /Youth Church/ }).waitFor({ state: 'detached' });
  assert.deepEqual(await application.evaluate(() => globalThis.trashed), [path.join(directory, 'stations', space)]); assert.deepEqual(released, ['youth@church.test']); done('removing one goes to the Trash and frees its license');

  // Signed up again after the account was deleted: same email, same station.
  await application.close(); accounts.clear(); active.clear(); await launch();
  await page.waitForFunction(() => document.querySelector('.welcome-account-switch, .account-trigger'));
  await page.waitForFunction(async () => !(await (await fetch('/api/access/status')).json()).checking);
  await page.reload(); await button('Create account').click(); await picture('has-account');
  await button('Create it again with the same email').click(); await page.locator('#welcome-password').fill('a-new-password-2'); await button('Create free account').click();
  await page.getByLabel('Verification code').fill('12345678'); await page.locator('form button[type=submit]').click();
  await page.locator('#welcome-password').fill('a-new-password-2'); await button('Sign in to Lumen').click(); await page.getByLabel('Church or ministry name').waitFor();
  assert.equal(await fs.readFile(path.join(directory, 'station', 'kept.txt'), 'utf8'), 'first'); done('a deleted account that signs up again gets its station back');

  // Once with the real restart, which this script cannot hold on to.
  await application.close(); await launch({ relaunch: true }); const log = path.join(directory, 'app/desktop.log'), reopenedThere = async () => /Lumen ready at .*[\\/]stations[\\/]/.test((await fs.readFile(log, 'utf8')).slice(from));
  await page.waitForFunction(() => window.lumenSpaces); const from = (await fs.readFile(log, 'utf8')).length; await page.evaluate(() => window.lumenSpaces.create('signup')).catch(() => {});
  for (let i = 0; !await reopenedThere(); i++) { assert.ok(i < 150, 'Lumen did not open again'); await new Promise(resolve => setTimeout(resolve, 200)); }
  done('Lumen really opens again by itself');
  console.log(JSON.stringify({ ok: true, checks: checks.length }));
} catch (error) { if (pictures) await page?.screenshot({ path: path.join(pictures, 'failure.png') }).catch(() => {}); throw error; }
finally {
  await application?.close().catch(() => {});
  // Only processes of this run name its folder or its copied runtime.
  if (process.platform !== 'win32') for (let round = 0; round < 2; round++) {
    const own = execFileSync('ps', ['-axEo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64e6 }).split('\n').filter(line => line.includes(directory) || line.includes(path.dirname(resources))).map(line => Number(line.trim().split(' ')[0])).filter(pid => pid && pid !== process.pid);
    for (const pid of own) try { process.kill(pid, 'SIGTERM'); } catch { /* Gone. */ }
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  service.close(); service.closeAllConnections();
  await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); await fs.rm(path.dirname(resources), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
