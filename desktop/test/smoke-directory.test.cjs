'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { validateSmokeDirectory } = require('../app/smoke-directory.cjs');

test('smoke profiles accept native long names under the system temporary alias', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-desktop-smoke-path-'));
  try {
    const canonical = await fs.realpath(directory);
    assert.equal(validateSmokeDirectory(canonical), canonical);
    assert.equal(validateSmokeDirectory(directory), canonical);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('smoke profiles reject ordinary folders, root, siblings and escaping links', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-profile-check-'));
  const temporary = path.join(base, 'temp');
  const ordinary = path.join(temporary, 'station');
  const outside = path.join(base, 'temp-other', 'lumen-desktop-smoke-outside');
  const link = path.join(temporary, 'lumen-desktop-smoke-link');
  try {
    await fs.mkdir(ordinary, { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    await fs.symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    for (const value of [temporary, ordinary, outside, link, 'lumen-desktop-smoke-relative']) {
      assert.throws(() => validateSmokeDirectory(value, temporary), /temporary directory/);
    }
  } finally { await fs.rm(base, { recursive: true, force: true }); }
});
