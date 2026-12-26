import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { backgroundPresets, BACKGROUND_GROUPS } from '../../frontend/src/lib/background-presets.js';
import { backgroundCss, drawBackground } from '../../frontend/src/lib/background-art.js';
import { isBackgroundGradient } from '../../shared/backgrounds.js';

const root = path.resolve(import.meta.dirname, '../..'), folder = path.join(root, 'frontend/public/backgrounds');
const drawn = backgroundPresets.filter(preset => preset.art);

test('the set is complete: tidy groups, unique names and valid saved values', () => {
  for (const group of BACKGROUND_GROUPS) assert.equal(backgroundPresets.filter(preset => preset.group === group).length, 6, `${group} fills two rows of three`);
  assert.equal(new Set(backgroundPresets.map(preset => preset.name)).size, backgroundPresets.length);
  const gradients = backgroundPresets.flatMap(preset => preset.gradient ? [preset.gradient] : []);
  assert.equal(new Set(gradients).size, gradients.length, 'a saved gradient finds one picture');
  for (const preset of drawn) assert.ok(isBackgroundGradient(preset.gradient), `${preset.name} can be saved`);
});

test('saved scenes keep their picture: a gradient that has shipped never changes', () => {
  // A new background goes in a list of its own below. Never edit one that shipped.
  const shipped: [string, string][] = [
    ['aurora first-light halo sunbeam candlelight cosmos veil silk tide obsidian afterglow verde fluted lagoon rose-window refract orb prism window-light palm-shade arches canyon ridges dunes midnight royal emerald burgundy slate', 'dfce1665f7ebcdc8'],
  ];
  for (const [arts, digest] of shipped) {
    const saved = arts.split(' ').map(art => `${art} ${backgroundPresets.find(preset => preset.art === art)?.gradient}`).join('\n');
    assert.equal(createHash('sha256').update(saved).digest('hex').slice(0, 16), digest);
  }
});

test('every background ships its picture, thumbnail and source, and nothing else', async () => {
  const names = drawn.map(preset => preset.art!).sort(), files = names.map(name => `${name}.jpg`);
  assert.deepEqual((await fs.readdir(folder)).filter(name => name.endsWith('.jpg')).sort(), files);
  assert.deepEqual((await fs.readdir(path.join(folder, 'small'))).sort(), files);
  assert.deepEqual((await fs.readdir(path.join(root, 'scripts/background-art'))).filter(name => !name.startsWith('_')).sort(), names.map(name => `${name}.glsl`));
  let bytes = 0;
  for (const file of files) {
    const full = await sharp(path.join(folder, file)).metadata(), small = await sharp(path.join(folder, 'small', file)).metadata();
    assert.deepEqual([full.width, full.height, small.width, small.height], [1920, 1080, 480, 270], file);
    assert.equal(full.chromaSubsampling, '4:4:4', `${file} keeps its colour detail`);
    bytes += (await fs.stat(path.join(folder, file))).size;
  }
  assert.ok(bytes < 12 * 1024 * 1024, `the pictures stay small in the installer: ${(bytes / 1048576).toFixed(1)} MB`);
});

test('white text stays readable on every picture', async () => {
  const linear = Array.from({ length: 256 }, (_, i) => { const s = i / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; });
  await Promise.all(drawn.map(async ({ name, art }) => {
    // The area slides lay text in, slightly blurred: grain is not the backdrop.
    const w = 480, h = 270, data = await sharp(path.join(folder, `${art}.jpg`)).resize(w, h).blur(1.2).removeAlpha().raw().toBuffer(), light: number[] = [];
    for (let y = Math.round(h * .14); y < h * .86; y++) for (let x = Math.round(w * .07); x < w * .93; x++) {
      const i = (y * w + x) * 3; light.push(.2126 * linear[data[i]] + .7152 * linear[data[i + 1]] + .0722 * linear[data[i + 2]]);
    }
    light.sort((a, b) => a - b);
    const contrast = (share: number) => 1.05 / (light[Math.floor((light.length - 1) * share)] + .05);
    assert.ok(contrast(.5) >= 10 && contrast(.95) >= 4.5 && contrast(.99) >= 3,
      `${name}: half of the text area is at ${contrast(.5).toFixed(1)}:1 or better, 95% at ${contrast(.95).toFixed(1)}:1, 99% at ${contrast(.99).toFixed(1)}:1`);
  }));
});

test('previews layer the picture over its gradient; anything else is unchanged', () => {
  const halo = backgroundPresets.find(preset => preset.name === 'Halo')!, retired = 'linear-gradient(125deg, #34442b 0%, #173c2c 22%, #123125 66%, #34422b 100%)';
  assert.equal(backgroundCss(halo.gradient), `url("/backgrounds/halo.jpg") center / cover no-repeat, ${halo.gradient}`);
  assert.equal(backgroundCss(halo.gradient, true), `url("/backgrounds/small/halo.jpg") center / cover no-repeat, ${halo.gradient}`);
  assert.equal(backgroundCss(retired), retired, 'a scene on a retired background looks as it was saved');
  assert.equal(backgroundCss(null), undefined); assert.equal(backgroundCss(''), undefined);
  // Without a browser there is no picture, and the gradient still paints.
  const stops: string[] = [], ctx = { createLinearGradient: () => ({ addColorStop: (_: number, color: string) => stops.push(color) }), fillRect() {} };
  assert.equal(drawBackground(ctx as unknown as CanvasRenderingContext2D, halo.gradient, 1920, 1080), true);
  assert.deepEqual(stops, halo.gradient!.match(/#[\da-f]{6}/g));
});
