'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

async function runtime(directory) {
  await fs.mkdir(path.join(directory, 'program'), { recursive: true });
  await fs.mkdir(path.join(directory, 'share'));
  await fs.writeFile(path.join(directory, 'program/soffice.com'), 'fixture');
  await fs.writeFile(path.join(directory, 'program/soffice.bin'), 'fixture');
}

test('Windows converter discovery accepts root and nested administrative MSI layouts', async () => {
  const { findWindowsOfficeDirectory } = await import('../scripts/prepare-documents.mjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-msi-layout-'));
  try {
    for (const relative of ['', 'LibreOffice', 'Program Files/LibreOffice']) {
      const image = await fs.mkdtemp(path.join(root, 'image-'));
      const directory = path.join(image, relative);
      await runtime(directory);
      await fs.writeFile(path.join(image, 'LibreOffice.msi'), 'administrative package');
      assert.equal(await findWindowsOfficeDirectory(image), directory);
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Windows converter discovery rejects incomplete and ambiguous runtime images', async () => {
  const { findWindowsOfficeDirectory } = await import('../scripts/prepare-documents.mjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lumen-msi-invalid-'));
  try {
    await fs.mkdir(path.join(root, 'LibreOffice'));
    await assert.rejects(findWindowsOfficeDirectory(root), /found 0/);
    await runtime(path.join(root, 'first'));
    await fs.rm(path.join(root, 'first/program/soffice.bin'));
    await assert.rejects(findWindowsOfficeDirectory(root), /found 0/);
    await fs.writeFile(path.join(root, 'first/program/soffice.bin'), 'fixture');
    await runtime(path.join(root, 'second'));
    await assert.rejects(findWindowsOfficeDirectory(root), /found 2/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
