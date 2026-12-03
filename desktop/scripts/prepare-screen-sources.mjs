import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export async function prepareScreenSources(resources) {
  if (process.platform !== 'darwin') return;
  const folder = path.join(resources, 'screen-share');
  await fs.mkdir(folder, { recursive: true });
  const output = path.join(folder, 'LumenScreenSources');
  execFileSync('xcrun', ['swiftc', '-parse-as-library', '-O', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macosx12.3`, path.join(desktop, 'native/macos/ScreenSources.swift'), '-o', output], { stdio: 'inherit' });
  execFileSync('/usr/bin/codesign', ['--force', '--sign', process.env.CSC_NAME || '-', '--identifier', 'app.lumen.studio.screensources', output], { stdio: 'inherit' });
  console.log('Prepared native macOS window discovery.');
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await prepareScreenSources(path.join(desktop, 'build/resources'));
