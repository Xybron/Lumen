import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { avatarSvg, avatarUrl } from '../../shared/avatar.js';
import { logoTile } from '../../shared/logo-tile.js';
import { DETAIL_LIMITS, plainWords } from '../../shared/identity-details.js';
import { firstCrop, fitCrop, maxZoom, moveCrop, zoomCrop, zoomOf } from '../../frontend/src/lib/identity/crop.js';
import { initialsOf } from '../../frontend/src/lib/identity/initials.js';
import { isHeic, isPicture, pictureProblem, visibleArea } from '../../frontend/src/lib/identity/pictures.js';

const seeds = Array.from({ length: 400 }, (_, index) => createHash('sha256').update(`person ${index}`).digest('hex').slice(0, 24));
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < .01, `${actual} is not ${expected}`);

test('a default avatar is always the same for one person, and never shared by two', () => {
  // Everybody's picture follows from this drawing. If this changes, so does the face people know themselves by.
  assert.equal(createHash('sha256').update(avatarSvg('lumen')).digest('hex').slice(0, 16), '9c2a6c1349355202');
  assert.equal(avatarSvg(' Lumen '), avatarSvg('lumen')); assert.equal(avatarUrl('lumen'), avatarUrl('lumen'));
  assert.equal(new Set(seeds.map(avatarSvg)).size, seeds.length);
});
test('a default avatar is a small, complete picture that needs nothing from outside and gives nothing away', async () => {
  for (const seed of seeds) {
    const svg = avatarSvg(seed);
    assert.ok(svg.length < 6000, `${svg.length} characters`); assert.ok(!svg.includes(seed));
    assert.doesNotMatch(svg, /NaN|undefined|Infinity|href|<script|<text|url\((?!#[cg]\))/);
  }
  assert.doesNotMatch(avatarSvg('<script>alert(1)</script>'), /script/);
  for (const seed of seeds.slice(0, 40)) {
    const { data, info } = await sharp(Buffer.from(avatarSvg(seed))).resize(64, 64).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const alpha = (x: number, y: number) => data[(y * info.width + x) * 4 + 3];
    assert.equal(alpha(0, 0), 0, 'round'); for (const [x, y] of [[32, 32], [32, 2], [2, 32], [61, 32], [32, 61]]) assert.equal(alpha(x, y), 255, 'without holes');
    assert.ok(new Set(Array.from({ length: 64 * 64 }, (_, i) => data[i * 4] >> 4 << 8 | data[i * 4 + 1] >> 4 << 4 | data[i * 4 + 2] >> 4)).size > 12, 'more than one colour');
  }
});
test('a logo gets a tile it can be seen on', () => {
  const picture = (paint: (x: number, y: number) => number[]) => Uint8ClampedArray.from(Array.from({ length: 32 * 32 }, (_, i) => paint(i % 32, i >> 5)).flat());
  const inside = (x: number, y: number) => x > 7 && x < 24 && y > 7 && y < 24, clear = [0, 0, 0, 0];
  assert.equal(logoTile(picture((x, y) => inside(x, y) ? [255, 255, 255, 255] : clear), 32, 32), null, 'white on nothing: Lumen’s dark tile');
  assert.equal(logoTile(picture((x, y) => inside(x, y) ? [20, 20, 30, 255] : clear), 32, 32), '#f4f4f5', 'dark on nothing: a light tile');
  assert.equal(logoTile(picture((x, y) => inside(x, y) ? [255, 255, 255, 255] : [18, 96, 60, 255]), 32, 32), '#12603c', 'its own background goes on');
  assert.equal(logoTile(picture((x, y) => [x * 8, y * 8, 120, 255]), 32, 32), null, 'a photo has no background colour');
  assert.equal(logoTile(picture(() => clear), 32, 32), null);
});
test('initials are only a stand-in, and tell something about any name', () => {
  for (const [name, letters] of [['Church workspace', 'CW'], ['Word of Life Christian Centre', 'WL'], ['Grace', 'G'], ['The Well', 'W'], ['St. Mary’s & All Saints', 'SM'], ['élan église', 'ÉÉ'], ['教会 光', '教光'], ['  ', '·'], ['“Grace” Chapel', 'GC'], ['1st Baptist', '1B'], ['Ama', 'A'], ['of the', 'OT']]) assert.equal(initialsOf(name), letters, name);
});
test('a photo can be moved and zoomed, and never shows more than there is', () => {
  const tall = { width: 900, height: 1600 }, first = firstCrop(tall);
  near(first.side, 900); near(first.x, 450); assert.ok(first.y < 800, 'faces are usually above the middle'); assert.ok(first.y >= 450);
  assert.deepEqual(moveCrop(first, tall, { x: 5, y: 0 }), first, 'nowhere to go sideways');
  near(moveCrop(first, tall, { x: 0, y: -9 }).y, 1150); near(moveCrop(first, tall, { x: 0, y: 9 }).y, 450);
  const closer = zoomCrop(first, tall, 2); near(closer.side, 450); near(zoomOf(closer, tall), 2); near(closer.x, first.x); near(closer.y, first.y);
  // The point under the pointer stays there.
  const around = { x: .25, y: -.25 }, zoomed = zoomCrop(first, tall, 3, around);
  near(zoomed.x + around.x * zoomed.side, first.x + around.x * first.side); near(zoomed.y + around.y * zoomed.side, first.y + around.y * first.side);
  near(zoomOf(zoomCrop(first, tall, 99), tall), maxZoom(tall)); assert.deepEqual(zoomCrop(zoomed, tall, .1).side, 900);
  for (const size of [{ width: 60, height: 40 }, { width: 121, height: 5000 }, tall]) for (const crop of [{ x: -50, y: 9e9, side: 1 }, { x: 0, y: 0, side: 1e9 }]) {
    const { x, y, side } = fitCrop(crop, size); assert.ok(x - side / 2 >= -.01 && y - side / 2 >= -.01 && x + side / 2 <= size.width + .01 && y + side / 2 <= size.height + .01);
  }
  assert.equal(maxZoom({ width: 60, height: 40 }), 1, 'a tiny picture is used as it is');
});
test('a file that can’t be used is explained before anything is opened or sent', () => {
  const file = (name: string, type: string, size = 1000) => ({ name, type, size });
  for (const fine of [file('a.png', 'image/png'), file('a.JPG', ''), file('a.webp', 'image/webp'), file('IMG_1.HEIC', '')]) assert.equal(pictureProblem(fine), '');
  assert.match(pictureProblem(file('rota.pdf', 'application/pdf')), /“rota\.pdf” isn’t a picture Lumen can use\. Choose a PNG, JPG or WebP file\./);
  assert.match(pictureProblem(file('logo.svg', 'image/svg+xml')), /PNG, JPG or WebP/); assert.match(pictureProblem(file('a.gif', 'image/gif')), /PNG, JPG or WebP/);
  assert.match(pictureProblem(file('big.png', 'image/png', 31_400_000)), /31 MB\. Choose one of up to 25 MB/);
  assert.ok(isHeic(file('a.heif', ''))); assert.ok(!isPicture(file('a.heic', 'image/heic')));
});
test('empty space around a logo is found', () => {
  const pixels = new Uint8ClampedArray(20 * 10 * 4); assert.equal(visibleArea(pixels, 20, 10), null);
  for (let y = 3; y < 7; y++) for (let x = 5; x < 15; x++) pixels[(y * 20 + x) * 4 + 3] = 255;
  assert.deepEqual(visibleArea(pixels, 20, 10), { x: 5, y: 3, width: 10, height: 4 });
});
test('words lose what nobody can see, and nothing else', () => {
  assert.equal(plainWords(' \u202aGrace\u2028 Chapel\u0085\u202c\n '), 'Grace Chapel'); assert.equal(plainWords('Église “St. Mary’s” & 教会 نور\u200cها 🎉'), 'Église “St. Mary’s” & 教会 نور\u200cها 🎉');
  assert.deepEqual(DETAIL_LIMITS, { name: 80, location: 120, displayName: 60, logo: 600_000, photo: 200_000 });
});
