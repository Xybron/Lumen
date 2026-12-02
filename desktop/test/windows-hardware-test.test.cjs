const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

test('the portable check rejects changed installers and release/functional-failure artifacts', async () => {
  const { fileSha256, verifyHardwareCandidate } = await import('../scripts/windows-hardware-test.mjs');
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-hardware-verification-'));
  try {
    const installer = path.join(folder, 'Lumen-1.1.2-win-x64-setup.exe');
    await fs.writeFile(installer, 'fixture executable bytes');
    const candidate = { platform: 'win32', arch: 'x64', status: 'private-hardware-test-only', publicDistributionAllowed: false,
      installedSmoke: 'functional-passed-output-failed', version: '1.1.2', sourceCommit: 'a'.repeat(40),
      sha256: await fileSha256(installer), sizeBytes: (await fs.stat(installer)).size };
    const save = value => fs.writeFile(path.join(folder, 'windows-candidate.json'), JSON.stringify(value));
    await save(candidate); assert.deepEqual(await verifyHardwareCandidate(folder), candidate);
    for (const patch of [{ publicDistributionAllowed: true }, { status: 'release' }, { installedSmoke: 'functional-failed' },
      { version: '../escape' }, { sha256: 'b'.repeat(64) }, { sizeBytes: 0 }, { platform: 'darwin' }]) {
      await save({ ...candidate, ...patch }); await assert.rejects(verifyHardwareCandidate(folder));
    }
    await save(candidate); await fs.appendFile(installer, 'changed'); await assert.rejects(verifyHardwareCandidate(folder));
  } finally { await fs.rm(folder, { recursive: true, force: true }); }
});
