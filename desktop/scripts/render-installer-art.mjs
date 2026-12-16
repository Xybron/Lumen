// Renders the branded installer artwork committed under desktop/assets/installer.
// Run on a Mac with Google Chrome after changing the design or brand assets:
//   node desktop/scripts/render-installer-art.mjs [--preview]
// Windows wizard bitmaps are 24-bit BMPs at 100/125/150/200% scale; the Mac
// disk-image background is PNG at 1x and 2x. --preview also writes contact
// previews (desktop/.cache/installer-preview) with Finder's light- and
// dark-mode label colors simulated.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { LUMEN_MARK_PATH } from '../../shared/brand.js';

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.dirname(desktop);
const require = createRequire(path.join(root, 'backend/package.json'));
const { chromium } = require('playwright-core');
const sharp = require('sharp');
const out = path.join(desktop, 'assets/installer');
const preview = process.argv.includes('--preview');
const chrome = process.env.LUMEN_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const dataUrl = async (file, type) => `data:${type};base64,${(await fs.readFile(path.join(root, file))).toString('base64')}`;
const font = await dataUrl('frontend/public/fonts/InterVariable.woff2', 'font/woff2');
const art = await dataUrl('frontend/public/images/lumen-refract-onboarding-1586.webp', 'image/webp');
const mark = (size, color = '#ddfb73') => `<svg width="${size}" height="${size}" viewBox="0 0 62 62" fill="${color}"><path d="${LUMEN_MARK_PATH}"/></svg>`;
const page = (width, height, css, body) => `<!doctype html><html><head><style>
@font-face{font-family:Inter;src:url(${font}) format('woff2');font-weight:100 900}
*{box-sizing:border-box;margin:0}
html,body{width:${width}px;height:${height}px;overflow:hidden;background:#111214;color:#f4f4f5;font-family:Inter,sans-serif;-webkit-font-smoothing:antialiased}
.brand{display:flex;align-items:center;font-weight:600;line-height:1}
${css}</style></head><body>${body}</body></html>`;

// Mac disk image: Finder draws the icons at these points (electron-builder.cjs reads the same file).
const { dmg: DMG } = JSON.parse(await fs.readFile(path.join(out, 'layout.json'), 'utf8'));
const labelY = DMG.app.y + DMG.iconSize / 2 + 15;

const designs = {
  sidebar: { width: 164, height: 314, html: page(164, 314, `
    .art{position:absolute;inset:0 0 auto;height:236px;background:url(${art}) 21% 32%/auto 330px no-repeat;
      -webkit-mask:linear-gradient(#000 52%,transparent)}
    .glow{position:absolute;left:-40px;bottom:30px;width:240px;height:120px;background:radial-gradient(closest-side,#ddfb7314,transparent)}
    .copy{position:absolute;left:18px;right:14px;bottom:26px}
    .brand{gap:8px;font-size:25px;letter-spacing:-1px}
    p{margin-top:10px;font-size:10.5px;line-height:1.45;color:#a1a4ab;letter-spacing:-.05px}`,
    `<div class="art"></div><div class="glow"></div><div class="copy"><div class="brand">${mark(21)}<span>lumen</span></div>
     <p>Your message.<br>In its best light.</p></div>`) },
  header: { width: 150, height: 57, html: page(150, 57, `
    .glow{position:absolute;right:-10px;top:-30px;width:150px;height:117px;background:radial-gradient(closest-side,#ddfb7317,transparent)}
    .brand{position:absolute;right:14px;top:50%;transform:translateY(-50%);gap:7px;font-size:21px;letter-spacing:-.9px}`,
    `<div class="glow"></div><div class="brand">${mark(18)}<span>lumen</span></div>`) },
  dmg: { width: DMG.width, height: DMG.height, html: page(DMG.width, DMG.height, `
    .art{position:absolute;inset:0;background:url(${art}) 50% 18%/760px auto no-repeat;opacity:.5;
      -webkit-mask:linear-gradient(#000 10%,#0008 46%,transparent 82%)}
    .shade{position:absolute;inset:0;background:radial-gradient(46% 30% at 50% 24%,#111214e6,#11121400),radial-gradient(120% 90% at 50% 0%,transparent 40%,#111214cc 100%)}
    header{position:absolute;top:36px;left:0;right:0;text-align:center}
    .brand{justify-content:center;gap:8px;font-size:15px;letter-spacing:-.4px;color:#f4f4f5cc}
    h1{margin-top:16px;font-size:25px;font-weight:600;letter-spacing:-.7px}
    header p{margin-top:8px;font-size:13px;color:#a1a4ab}
    .well{position:absolute;width:150px;height:150px;border-radius:30px;transform:translate(-50%,-50%);
      background:linear-gradient(#ffffff0d,#ffffff05);border:1px solid #ffffff14;box-shadow:inset 0 1px 0 #ffffff12}
    .label{position:absolute;height:22px;border-radius:11px;transform:translate(-50%,-50%);background:#777b72;border:1px solid #ffffff1f}
    .arrow{position:absolute;left:${DMG.app.x + 86}px;width:${DMG.applications.x - DMG.app.x - 172}px;top:${DMG.app.y - 7}px;height:14px}
    .sim{position:absolute;transform:translate(-50%,-50%);font:12px -apple-system,sans-serif}`,
    `<div class="art"></div><div class="shade"></div>
     <header><div class="brand">${mark(14)}<span>lumen</span></div><h1>Drag Lumen into Applications</h1><p>Then open Lumen from your Applications folder.</p></header>
     <div class="well" style="left:${DMG.app.x}px;top:${DMG.app.y + 6}px"></div>
     <div class="well" style="left:${DMG.applications.x}px;top:${DMG.applications.y + 6}px"></div>
     <div class="label" style="left:${DMG.app.x}px;top:${labelY}px;width:78px"></div>
     <div class="label" style="left:${DMG.applications.x}px;top:${labelY}px;width:104px"></div>
     <svg class="arrow" viewBox="0 0 108 14" preserveAspectRatio="none"><defs><linearGradient id="a" gradientUnits="userSpaceOnUse" x1="0" x2="108" y1="0" y2="0"><stop offset="0" stop-color="#ddfb73" stop-opacity="0"/><stop offset="1" stop-color="#ddfb73"/></linearGradient></defs>
       <path d="M2 7H104" stroke="url(#a)" stroke-width="2" stroke-linecap="round" stroke-dasharray="1 6"/><path d="M98 2l6 5-6 5" fill="none" stroke="#ddfb73" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`) },
};

// 24-bit bottom-up BMP, the format NSIS loads for wizard and header images.
function bmp({ data, info }) {
  const { width, height, channels } = info;
  const stride = Math.ceil(width * 3 / 4) * 4;
  const file = Buffer.alloc(54 + stride * height);
  file.write('BM', 0); file.writeUInt32LE(file.length, 2); file.writeUInt32LE(54, 10);
  file.writeUInt32LE(40, 14); file.writeInt32LE(width, 18); file.writeInt32LE(height, 22);
  file.writeUInt16LE(1, 26); file.writeUInt16LE(24, 28); file.writeUInt32LE(stride * height, 34);
  file.writeInt32LE(2835, 38); file.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = (y * width + x) * channels, to = 54 + (height - 1 - y) * stride + x * 3;
    file[to] = data[from + 2]; file[to + 1] = data[from + 1]; file[to + 2] = data[from];
  }
  return file;
}

const browser = await chromium.launch({ executablePath: chrome, headless: true });
try {
  async function render(design, scale, extra = '') {
    const context = await browser.newContext({ viewport: { width: design.width, height: design.height }, deviceScaleFactor: scale });
    const tab = await context.newPage();
    await tab.setContent(design.html.replace('</body>', `${extra}</body>`));
    await tab.evaluate(() => document.fonts.ready);
    const png = await tab.screenshot({ type: 'png' });
    await context.close();
    return png;
  }
  await fs.mkdir(path.join(out, 'win'), { recursive: true });
  await fs.mkdir(path.join(out, 'mac'), { recursive: true });
  for (const [scale, suffix] of [[1, ''], [1.25, '-125'], [1.5, '-150'], [2, '-200']]) {
    for (const name of ['sidebar', 'header']) {
      const design = designs[name];
      const pixels = await sharp(await render(design, scale))
        .resize(Math.round(design.width * scale), Math.round(design.height * scale)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      await fs.writeFile(path.join(out, 'win', `${name}${suffix}.bmp`), bmp(pixels));
    }
  }
  for (const [scale, suffix] of [[1, ''], [2, '@2x']]) {
    const png = await sharp(await render(designs.dmg, scale)).removeAlpha().png({ compressionLevel: 9 }).toBuffer();
    await fs.writeFile(path.join(out, 'mac', `background${suffix}.png`), png);
  }
  if (preview) {
    const previews = path.join(desktop, '.cache/installer-preview');
    await fs.mkdir(previews, { recursive: true });
    // Finder draws icon labels black in Light mode and white in Dark mode.
    for (const [mode, color] of [['light', '#000'], ['dark', '#fff']]) {
      const labels = `<div class="sim" style="left:${DMG.app.x}px;top:${labelY}px;color:${color}">Lumen</div>
        <div class="sim" style="left:${DMG.applications.x}px;top:${labelY}px;color:${color}">Applications</div>`;
      await fs.writeFile(path.join(previews, `dmg-${mode}.png`), await render(designs.dmg, 2, labels));
    }
  }
  console.log(`Rendered installer artwork into ${path.relative(root, out)}`);
} finally {
  await browser.close();
}
