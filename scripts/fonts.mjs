#!/usr/bin/env node
// Lumen's font library: where every file comes from, and what the app offers.
//   node scripts/fonts.mjs          checks each file against scripts/font-sources.json
//   node scripts/fonts.mjs check <folder>   checks the copy in another folder, as the desktop build does
//   node scripts/fonts.mjs fetch    downloads the files that are missing, each checked before it is kept
//   node scripts/fonts.mjs list     writes shared/font-library.js again after font-sources.json changed
// All of them have open licences (OFL or Apache), and each licence lies beside its font.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const command = process.argv[2] ?? 'check';
const library = command === 'check' && process.argv[3] ? path.resolve(process.argv[3]) : path.join(root, 'frontend/public/fonts/library'), listing = path.join(root, 'shared/font-library.js');
const sources = JSON.parse(await fs.readFile(path.join(root, 'scripts/font-sources.json'), 'utf8'));
const files = sources.flatMap(font => Object.entries(font.files).map(([name, sha256]) => ({
  name: `${font.id}/${name}`, target: path.join(library, font.id, name), sha256,
  url: `https://cdn.jsdelivr.net/npm/${font.package}@${font.version}/${name === 'LICENSE' ? name : `files/${name}`}`,
})));
const checksum = data => createHash('sha256').update(data).digest('base64');
// Git on Windows can give text files other line endings. That changes no licence and no list.
const plainLines = text => text.replaceAll('\r\n', '\n');
const intact = (file, data) => checksum(data) === file.sha256
  || file.name.endsWith('/LICENSE') && checksum(Buffer.from(plainLines(data.toString('latin1')), 'latin1')) === file.sha256;

/** What the app needs to know of a font. In the sources, `rest` names what draws the letters it lacks (shared/fonts.js says how), and `scale` how large a list writes its name. */
function listed(font) {
  const extended = Object.keys(font.files).some(name => name.includes('-latin-ext-'));
  const texts = [font.id, font.name, font.kind, font.weights, font.italics ?? '', extended ? 'ext' : ''].map(value => `'${value}'`);
  const more = font.scale ? [font.rest ?? null, font.scale] : font.rest ? [font.rest] : [];
  return `  [${[...texts, ...more.map(value => JSON.stringify(value).replaceAll('"', "'").replaceAll(',', ', '))].join(', ')}],`;
}
const list = `// Written by scripts/fonts.mjs from scripts/font-sources.json. Do not edit by hand.\n/** id, name, kind, weights, slanted weights, 'ext' when it has a file of extended Latin letters, what draws the letters it lacks, how large a list writes its name. */\nexport const FONT_LIBRARY = [\n${sources.map(listed).join('\n')}\n];\n`;

async function missing() {
  const checked = await Promise.all(files.map(async file => {
    const data = await fs.readFile(file.target).catch(() => null);
    return data && intact(file, data) ? null : file;
  }));
  return checked.filter(Boolean);
}

async function fetchFile(file) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(file.url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`answered ${response.status}`);
      const data = Buffer.from(await response.arrayBuffer());
      if (checksum(data) !== file.sha256) throw new Error('is not the expected file');
      await fs.mkdir(path.dirname(file.target), { recursive: true });
      await fs.writeFile(`${file.target}.part`, data);
      await fs.rename(`${file.target}.part`, file.target);
      return data.length;
    } catch (error) {
      if (attempt === 3) throw new Error(`${file.url} ${error.message}`);
      await new Promise(resolve => setTimeout(resolve, 400 * attempt));
    }
  }
}

if (command === 'list') {
  await fs.writeFile(listing, list);
  console.log(`${sources.length} fonts listed in ${path.relative(root, listing)}.`);
} else if (command === 'fetch') {
  const queue = await missing(), total = queue.length;
  let bytes = 0;
  await Promise.all(Array.from({ length: 8 }, async () => { for (let file; (file = queue.shift());) { const size = await fetchFile(file); bytes += size; } }));
  console.log(total ? `${total} files added, ${(bytes / 1e6).toFixed(1)} MB. Each one matches its checksum.` : 'Nothing to do: every file is here.');
} else {
  const gone = await missing(), stale = plainLines(await fs.readFile(listing, 'utf8').catch(() => '')) !== list;
  if (gone.length) console.error(`${gone.length} of ${files.length} files are missing or changed, for example ${gone[0].name}. Run: node scripts/fonts.mjs fetch`);
  if (stale) console.error('shared/font-library.js is out of date. Run: node scripts/fonts.mjs list');
  if (gone.length || stale) process.exitCode = 1;
  else console.log(`All ${files.length} files of ${sources.length} fonts are here and unchanged.`);
}
