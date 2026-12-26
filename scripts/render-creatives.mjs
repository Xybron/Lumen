// Draws the small covers in the creative style picker: one for each background
// in shared/creative-styles.js, with the same renderer as the real cards.
// Run on a Mac with Google Chrome after changing a style's cover or its colours:
//   node scripts/render-creatives.mjs [--only cinema,groove]
// It writes frontend/public/creatives/<style>-<background>.webp and removes
// covers whose style or background is gone.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { CREATIVE_STYLES, creativePicture } from '../shared/creative-styles.js';
import { defaultRecapDesign } from '../shared/recap.js';
import { RENDER_FONT_FILES, fontType } from '../shared/render-fonts.js';
import { socialHTML } from '../shared/social.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), files = path.join(root, 'frontend/public'), folder = path.join(files, 'creatives');
const require = createRequire(path.join(root, 'backend/package.json'));
const { chromium } = require('playwright-core');
const sharp = require('sharp');
const at = process.argv.indexOf('--only'), only = at < 0 ? null : process.argv[at + 1].split(',');
const embed = async (file, type) => `data:${type};base64,${(await fs.readFile(path.join(files, file))).toString('base64')}`;

// Only a title: the rest of a cover is too small to read here and would blur the look.
const content = { title: 'Amazing Grace', preacher: '', mainScripture: '', serviceDate: '', sections: [], reviewNotes: [] };
const social = { title: 'Amazing *Grace*', hook: '', keys: [{ statement: 'Grace', line: '', refs: [] }], week: { statement: '', actions: [], refs: [] }, cta: { title: '', detail: '' }, caption: '', hashtags: [] };
const fonts = Object.fromEntries(await Promise.all(RENDER_FONT_FILES.map(async font => [font.key ?? font.family, await embed(font.path, fontType(font.path))])));
const covers = CREATIVE_STYLES.flatMap(style => style.backgrounds.map(background => ({ theme: style.id, background: background.id, name: `${style.id}-${background.id}.webp` })));

await fs.mkdir(folder, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.LUMEN_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--disable-gpu'] });
const queue = covers.filter(cover => !only || only.includes(cover.theme)); let bytes = 0; const drawn = queue.length;
await Promise.all(Array.from({ length: 4 }, async () => {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
  await page.route('**/*', route => route.abort());
  for (let cover; (cover = queue.shift());) {
    const design = { ...defaultRecapDesign, theme: cover.theme, background: cover.background }, picture = creativePicture(design);
    await page.setContent(socialHTML(social, content, design, { name: '' }, { fonts, picture: picture ? await embed(`backgrounds/${picture}.jpg`, 'image/jpeg') : '' }), { waitUntil: 'load' });
    await page.waitForFunction(() => window.recapReady || window.recapError);
    const error = await page.evaluate(() => window.recapError); if (error) throw new Error(`${cover.name}: ${error}`);
    // A clip, not the element: pages behind another get no animation frames, and an element shot waits for them.
    const clip = await page.locator('.sheet').first().boundingBox();
    const image = await sharp(await page.screenshot({ type: 'png', clip })).resize(288, 360).webp({ quality: 84, effort: 6 }).toBuffer();
    await fs.writeFile(path.join(folder, cover.name), image); bytes += image.length;
  }
  await page.close();
}));
await browser.close();
const names = new Set(covers.map(cover => cover.name));
for (const file of await fs.readdir(folder)) if (file.endsWith('.webp') && !names.has(file)) { await fs.rm(path.join(folder, file)); console.log('Removed', file); }
console.log(`Drew ${drawn} covers, ${Math.round(bytes / 1024)} KB.`);
