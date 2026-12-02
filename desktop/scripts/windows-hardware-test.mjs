import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';

export async function fileSha256(filename) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

export async function verifyHardwareCandidate(folder) {
  const candidate = JSON.parse(await fs.readFile(path.join(folder, 'windows-candidate.json'), 'utf8'));
  assert.equal(candidate.platform, 'win32'); assert.equal(candidate.arch, 'x64');
  assert.equal(candidate.status, 'private-hardware-test-only');
  assert.equal(candidate.publicDistributionAllowed, false);
  assert.ok(['passed', 'functional-passed-output-failed'].includes(candidate.installedSmoke));
  assert.match(candidate.version, /^\d+\.\d+\.\d+$/);
  assert.match(candidate.sourceCommit, /^[a-f0-9]{40}$/);
  assert.match(candidate.sha256, /^[a-f0-9]{64}$/);
  const installer = path.join(folder, `Lumen-${candidate.version}-win-x64-setup.exe`);
  assert.equal((await fs.stat(installer)).size, candidate.sizeBytes, 'Installer size differs from the private build');
  assert.equal(await fileSha256(installer), candidate.sha256, 'Installer checksum differs from the private build');
  return candidate;
}

export async function verifyInstalledApp(folder, resources, candidate) {
  const expected = JSON.parse(await fs.readFile(path.join(folder, 'windows-installed-checksums.json'), 'utf8'));
  assert.equal(expected.installerSha256, candidate.sha256, 'Installed-file evidence belongs to a different installer');
  assert.equal(expected.sourceCommit, candidate.sourceCommit, 'Installed-file evidence belongs to a different revision');
  assert.match(expected.appArchiveSha256, /^[a-f0-9]{64}$/);
  const actual = await fileSha256(path.join(resources, 'app.asar'));
  assert.equal(actual, expected.appArchiveSha256, 'The installed app differs from this test build. Install the supplied EXE first.');
  return actual;
}

async function main() {
  assert.equal(process.platform, 'win32', 'Run this check on your Windows PC');
  assert.equal(process.arch, 'x64', 'This test installer requires 64-bit Windows');
  const folder = path.dirname(fileURLToPath(import.meta.url));
  const executable = path.resolve(process.argv[2] || '');
  assert.equal(path.basename(executable).toLowerCase(), 'lumen.exe', 'Choose the installed Lumen.exe');
  await fs.access(executable);
  const resources = path.join(path.dirname(executable), 'resources');
  const manifest = JSON.parse(await fs.readFile(path.join(resources, 'runtime-manifest.json'), 'utf8'));
  assert.equal(manifest.platform, 'win32'); assert.equal(manifest.arch, 'x64');
  const node = path.resolve(resources, manifest.nodeRelativePath);
  assert.ok(node.startsWith(resources + path.sep), 'Bundled Node must remain inside the installation');
  assert.equal(await fs.realpath(process.execPath), await fs.realpath(node), 'Use Start-Lumen-Test.cmd to run with bundled Node');
  console.log('Verifying the private installer checksum…');
  const candidate = await verifyHardwareCandidate(folder);
  const installedAppArchiveSha256 = await verifyInstalledApp(folder, resources, candidate);
  const accountsFile = path.join(folder, 'windows-test-accounts.json');
  const accounts = JSON.parse(await fs.readFile(accountsFile, 'utf8'));
  assert.ok(Array.isArray(accounts) && accounts.length === 2 && accounts.every(account =>
    typeof account.email === 'string' && account.email.endsWith('@example.invalid') && typeof account.password === 'string'),
  'Use the two temporary test accounts supplied for this check');
  const results = path.join(folder, 'results', new Date().toISOString().replace(/[:.]/g, '-'));
  await fs.mkdir(results, { recursive: true });
  const summaryFile = path.join(results, 'windows-smoke-summary.json');
  console.log('Checking two fresh temporary stations. Your usual Lumen station stays separate.');
  console.log('Leave the automated windows alone until the check finishes. No external stream is started.');
  const log = createWriteStream(path.join(results, 'local-test.log'), { mode: 0o600 });
  const child = spawn(node, [path.join(folder, 'checks', 'smoke.mjs'), '--app', executable], {
    env: { ...process.env, LUMEN_SMOKE_ACCOUNTS_FILE: accountsFile, LUMEN_SMOKE_RESULT_FILE: summaryFile,
      LUMEN_DESKTOP_OUTPUT_PROFILE: 'continuity', LUMEN_DESKTOP_OUTPUT_SECONDS: '30', LUMEN_DESKTOP_REMOTE_LOAD: '0' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { process.stdout.write(chunk); log.write(chunk); });
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', value => resolve(value ?? 1)); });
  await new Promise(resolve => log.end(resolve));
  const summary = await fs.readFile(summaryFile, 'utf8').then(JSON.parse).catch(() => null);
  const passed = code === 0 && summary?.result === 'passed' && summary.functionalChecksPassed === true;
  const report = { schemaVersion: 1, result: passed ? 'passed' : 'failed', testedAt: new Date().toISOString(),
    version: candidate.version, sourceCommit: candidate.sourceCommit, installerSha256: candidate.sha256,
    machine: { logicalCpus: os.availableParallelism(), totalMemoryBytes: os.totalmem(), processor: os.cpus()[0]?.model, windowsRelease: os.release() },
    installedAppArchiveSha256, summary };
  await fs.writeFile(path.join(results, 'hardware-result.json'), JSON.stringify(report, null, 2));
  console.log(`\n${passed ? 'PASSED' : 'NEEDS REVIEW'} — share hardware-result.json from the latest results folder.`);
  console.log('Keep local-test.log private; it can contain local paths and diagnostic details.');
  process.exitCode = passed ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { console.error(`Windows check could not finish: ${error.message}`); process.exitCode = 1; });
}
