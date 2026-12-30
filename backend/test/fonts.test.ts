import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { basicFont, closestWeight, familyName, fontById, fontFaces, FONT_ID, FONT_KINDS, FONT_RANGES, FONTS, fontStack, WEIGHT_NAMES } from '../../shared/fonts.js';

interface Source { id: string; name: string; kind: string; licence: string; weights: string; italics?: string; rest?: [string, number, number, number]; scale?: number; files: Record<string, string> }
const sources: Source[] = JSON.parse(await fs.readFile(new URL('../../scripts/font-sources.json', import.meta.url), 'utf8'));
const library = FONTS.filter(font => font.kind !== 'basic');

test('the app offers exactly the fonts, weights and files its sources list', () => {
  assert.deepEqual(library.map(({ id, name, kind }) => ({ id, name, kind })), sources.map(({ id, name, kind }) => ({ id, name, kind })));
  for (const source of sources) {
    const font = fontById(source.id)!, files = Object.keys(source.files);
    assert.ok(files.includes('LICENSE') && ['OFL-1.1', 'Apache-2.0'].includes(source.licence), `${source.id} comes with an open licence`);
    assert.deepEqual(font.faces.map(face => face.file).sort(), files.filter(name => name !== 'LICENSE').map(name => `fonts/library/${source.id}/${name}`).sort(), source.id);
    assert.equal(font.italic, !!source.italics, source.id);
  }
});

test('fonts are sorted into kinds, and each one has a usable id, name and weights', () => {
  assert.equal(new Set(FONTS.map(font => font.id)).size, FONTS.length); assert.equal(new Set(FONTS.map(font => font.name)).size, FONTS.length);
  for (const { id } of FONT_KINDS) assert.ok(FONTS.filter(font => font.kind === id).length >= 7, `${id} offers a choice`);
  for (const font of FONTS) {
    assert.match(font.id, FONT_ID); assert.ok(FONT_KINDS.some(kind => kind.id === font.kind), font.id);
    assert.ok(font.weights.length && font.weights.every(weight => weight in WEIGHT_NAMES), font.id);
    assert.deepEqual(font.weights, [...font.weights].sort((a, b) => a - b), font.id);
    for (const other of font.rest) assert.ok(fontFaces(other).length, `${font.id} borrows letters from ${other}`);
    for (const face of [font.id, ...font.rest].flatMap(fontFaces)) assert.ok(face.subset in FONT_RANGES, face.file);
    assert.equal(font.css.startsWith(font.kind === 'basic' ? '' : familyName(font.id)), true, font.id);
  }
});

test('letters a font lacks come from a font that has them, at the size of its own', () => {
  const files = new Set(sources.flatMap(source => Object.keys(source.files).map(name => `fonts/library/${source.id}/${name}`)));
  assert.ok(sources.filter(source => source.rest).length > 150);
  for (const source of sources.filter(source => source.rest)) {
    const [name] = fontById(source.id)!.rest, faces = fontFaces(name), [, , small, capital] = source.rest!;
    assert.equal(fontById(name), undefined, 'a borrowed font is not one to choose'); assert.ok(fontStack(source.id).startsWith(`${familyName(source.id)}, ${familyName(name)}, `), source.id);
    for (const face of faces) assert.ok(files.has(face.file), face.file);
    for (const percent of [small, capital]) assert.ok(percent >= 35 && percent <= 180, `${source.id} ${percent}`);
    // Capitals have a size of their own. A browser takes the last face that has a letter, so theirs comes later.
    for (const [at, face] of faces.entries()) if (face.subset === 'capitals') assert.equal(faces[at - 1].subset, 'latin-ext', source.id);
    assert.ok(faces.some(face => face.subset === 'capitals'), source.id);
  }
  // Narrow letters come from two fonts, one of them for heavy text. A heavy font of one weight borrows heavy letters.
  assert.deepEqual([...new Set(fontFaces(fontById('oswald')!.rest[0]).map(face => `${face.file.split('/')[2]} ${face.weight}`))], ['fjalla-one 100 500', 'anton 600 900']);
  assert.deepEqual([...new Set(fontFaces(fontById('bowlby-one')!.rest[0]).map(face => face.weight))], ['900']);
  // Slanted letters stand beside a brush script, also when nobody asked for italics.
  assert.ok(fontFaces(fontById('pacifico')!.rest[0]).every(face => face.style === 'normal' && face.file.includes('-italic')));
  for (const font of FONTS) assert.ok(font.scale >= .7 && font.scale <= 1.6, font.id);
});

test('every weight finds a file, so a browser never thickens letters by itself', () => {
  for (const font of library) for (const style of ['normal', 'italic'] as const) {
    const ranges = font.faces.filter(face => face.style === style && face.subset === 'latin').map(face => face.weight.split(' ').map(Number));
    if (!ranges.length) continue;
    assert.equal(Math.min(...ranges.map(([low]) => low)), 100, `${font.id} ${style}`); assert.equal(Math.max(...ranges.map(([, high]) => high)), 900, `${font.id} ${style}`);
  }
  assert.equal(closestWeight('bebas-neue', 800), 400); assert.equal(closestWeight('lato', 600), 700); assert.equal(closestWeight('montserrat', 600), 600);
  assert.equal(closestWeight('no-such-font', 500), 500, 'a font from a later Lumen keeps the weight it asks for');
});

test('an older Lumen gets a font it knows for every one it does not', () => {
  for (const font of FONTS) assert.ok(['system', 'arial', 'verdana', 'trebuchet', 'georgia', 'times', 'courier'].includes(basicFont(font.id)), font.id);
  assert.equal(basicFont('verdana'), 'verdana'); assert.equal(basicFont('playfair-display'), 'georgia'); assert.equal(basicFont('jetbrains-mono'), 'courier');
  assert.equal(fontStack('no-such-font'), fontStack('system')); assert.equal(fontStack('no-such-font', 'inter'), fontStack('inter'));
  for (const id of ['', 'Playfair Display', '../secret', 'a'.repeat(49), '-inter', 'url(x)']) assert.equal(FONT_ID.test(id), false, id);
});

test('the build stops for a changed font file, but not for the line endings Git writes on Windows', async () => {
  const project = await testTempDir('lumen-fonts-'), folder = path.join(project, 'frontend/public/fonts/library/demo'), script = path.join(project, 'scripts/fonts.mjs');
  for (const directory of [folder, path.dirname(script), path.join(project, 'shared')]) await fs.mkdir(directory, { recursive: true });
  await fs.copyFile(fileURLToPath(new URL('../../scripts/fonts.mjs', import.meta.url)), script);
  const font = Buffer.from('wOF2\r\n\0letters\n'), licence = 'Copyright\nOpen licence\n', sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('base64');
  await fs.writeFile(path.join(project, 'scripts/font-sources.json'), JSON.stringify([{ id: 'demo', name: 'Demo', kind: 'sans', package: 'demo', version: '1.0.0', licence: 'OFL-1.1', weights: '400', files: { 'demo.woff2': sha256(font), LICENSE: sha256(licence) } }]));
  const run = (...words: string[]) => spawnSync(process.execPath, [script, ...words], { encoding: 'utf8' }).status, listing = path.join(project, 'shared/font-library.js');
  await fs.writeFile(path.join(folder, 'demo.woff2'), font); await fs.writeFile(path.join(folder, 'LICENSE'), licence);
  assert.equal(run('list'), 0); assert.equal(run(), 0);
  await fs.writeFile(path.join(folder, 'LICENSE'), licence.replaceAll('\n', '\r\n')); await fs.writeFile(listing, (await fs.readFile(listing, 'utf8')).replaceAll('\n', '\r\n'));
  assert.equal(run(), 0, 'as on the Windows computer');
  await fs.writeFile(path.join(folder, 'demo.woff2'), Buffer.from(font.toString('latin1').replace('\r\n', '\n'), 'latin1'));
  assert.equal(run(), 1, 'a font file has to be the same to the last byte');
  assert.equal(run('check', path.join(project, 'elsewhere')), 1, 'files that are not there');
});
