// Every font of the library in a real browser: its files load, it has the letters and weights it
// offers, the letters it borrows look like its own, and its name fits into the list.
// Run it after a font was added or changed: node backend/test/font-library-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { FONTS, FONT_RANGES, familyName, fontFaces } from '../../shared/fonts.js';

const files = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/public');
const library = FONTS.filter(font => font.kind !== 'basic');
const names = [...new Set(library.flatMap(font => [font.id, ...font.rest]))];
const browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
try {
  const page = await browser.newPage(); page.setDefaultTimeout(30_000);
  await page.route('**/*', async route => {
    const { pathname } = new URL(route.request().url());
    if (!pathname.endsWith('.woff2')) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Fonts</title>' });
    return route.fulfill({ contentType: 'font/woff2', body: await fs.readFile(path.join(files, path.normalize(pathname))) });
  });
  await page.goto('http://fonts.test/');
  const { failed, fonts } = await page.evaluate(async ({ faces, fonts, ranges }) => {
    // As frontend/src/lib/fonts.ts makes them known to a page. Inter is the app's own font.
    const inter = { name: 'Inter', file: 'fonts/InterVariable.woff2', subset: 'all', weight: '100 900', style: 'normal' }, failed = [];
    const made = [inter, ...faces].map(face => { const font = new FontFace(face.name, `url("/${face.file}") format("woff2")`, { style: face.style, weight: face.weight, unicodeRange: ranges[face.subset] ?? 'U+0-10FFFF', display: 'block', ...(face.size && { sizeAdjust: face.size }) }); document.fonts.add(font); return [face.file, font]; });
    for (let at = 0; at < made.length; at += 32) await Promise.all(made.slice(at, at + 32).map(([file, font]) => font.load().catch(error => failed.push(`${file}: ${error.message}`))));
    const board = Object.assign(document.createElement('canvas'), { width: 640, height: 320 }).getContext('2d', { willReadFrequently: true });
    const width = (font, text) => { board.font = font; return board.measureText(text).width; };
    const height = (font, letter) => { board.font = font; return board.measureText(letter).actualBoundingBoxAscent; };
    /** A letter is the font's own when three very different fonts behind it change nothing. */
    const own = (family, letter) => { const all = ['"Courier New"', 'Georgia', 'Verdana'].map(other => width(`400 100px ${family}, ${other}`, letter)); return Math.max(...all) - Math.min(...all) < .01; };
    const picture = (font, text) => { board.clearRect(0, 0, 640, 320); board.font = font; board.fillText(text, 20, 200); const { data } = board.getImageData(0, 0, 640, 320); let sum = 7; for (let at = 3; at < data.length; at += 4) sum = (sum * 31 + data[at]) | 0; return sum; };
    return { failed, fonts: fonts.map(font => {
      const main = font.weights.includes(400) ? 400 : font.weights[0], big = `${main} 200px ${font.css}`, row = `400 ${17 * font.scale}px ${font.css}`;
      board.font = row; const name = board.measureText(font.name), middle = 18 + (name.fontBoundingBoxAscent - name.fontBoundingBoxDescent) / 2;
      return { id: font.id,
        lacks: [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.:'].filter(letter => !own(font.family, letter)).join(''),
        weights: new Set(font.weights.map(weight => picture(`${weight} 90px ${font.family}`, 'Amen 26'))).size,
        slanted: !font.italic || picture(`italic ${main} 90px ${font.family}`, 'Amen 26') !== picture(`${main} 90px ${font.family}`, 'Amen 26'),
        borrows: !own(font.family, 'ɔ'), small: height(big, 'ɔ') / height(big, 'o'), capital: height(big, 'Ɔ') / height(big, 'O'),
        wide: name.width, top: middle - name.actualBoundingBoxAscent, bottom: middle + name.actualBoundingBoxDescent };
    }) };
  }, { ranges: FONT_RANGES, faces: names.flatMap(name => fontFaces(name).map(face => ({ ...face, name: familyName(name) }))),
    fonts: library.map(({ id, name, css, scale, weights, italic }) => ({ id, name, css, scale, weights, italic, family: familyName(id) })) });
  const wrong = check => fonts.filter(check).map(font => font.id);
  assert.deepEqual(failed, [], 'every file is a font a browser can draw with');
  // The clock font draws digits; the letters it has are for show.
  assert.deepEqual(fonts.filter(font => font.lacks && font.id !== 'dseg7-classic').map(font => `${font.id} ${font.lacks}`), [], 'all letters and digits');
  assert.equal(/[0-9.:]/.test(fonts.find(font => font.id === 'dseg7-classic').lacks), false, 'a timer needs these');
  assert.deepEqual(wrong(font => font.weights !== library.find(({ id }) => id === font.id).weights.length), [], 'every weight looks different');
  assert.deepEqual(wrong(font => !font.slanted), [], 'slanted letters are slanted');
  const plain = font => font.borrows && font.id !== 'dseg7-classic';
  assert.deepEqual(wrong(font => plain(font) && (Math.abs(font.small - 1) > .05 || Math.abs(font.capital - 1) > .06)), [], 'ɔ is as tall as o, and Ɔ as O');
  assert.deepEqual(wrong(font => font.wide > 200 || font.top < -1 || font.bottom > 37), [], 'names fit into their rows of 200 × 36 pixels');
  console.log(`font-library: ${fonts.length} fonts, ${fonts.filter(font => font.borrows).length} with borrowed letters: ok`);
} finally { await browser.close(); }
