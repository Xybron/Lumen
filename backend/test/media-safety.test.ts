import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import express from 'express';
import ffmpeg from 'ffmpeg-static';
import type { AddressInfo } from 'node:net';
import { testTempDir } from '../../scripts/test-temp.mjs';

const dir = await testTempDir('lumen-media-safety-');
process.env.LUMEN_DATA_DIR = dir;
const media = path.join(dir, 'media'), run = promisify(execFile);
const { makeImageThumb, makeVideoThumb } = await import('../src/thumbs.js');
const { preparePresentationVideo } = await import('../src/media-video.js');
const { exportArguments, runClipMedia } = await import('../src/clip-media.js');
const { default: sharp } = await import('sharp');
const encode = (file: string, ...args: string[]) => run(ffmpeg!, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', ...args, file], { timeout: 30_000 });

test('a playlist renamed to a video cannot make FFmpeg open another file', { timeout: 60_000 }, async () => {
  const secret = path.join(dir, 'outside.ts'); await encode(secret, '-t', '2', '-c:v', 'libx264', '-f', 'mpegts');
  const url = pathToFileURL(secret).href, playlists = {
    hls: `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:2.0,\n${url}\n#EXT-X-ENDLIST\n`, concat: `ffconcat version 1.0\nfile outside.ts\n`,
  };
  for (const [name, text] of Object.entries(playlists)) {
    const mp4 = path.join(dir, `${name}.mp4`), mov = path.join(dir, `${name}.mov`);
    await fs.writeFile(mp4, text); await fs.writeFile(mov, text);
    assert.equal(await makeVideoThumb(mp4, `${name}.mp4`, media), null);
    await assert.rejects(preparePresentationVideo(mov, `${name}.mov`, true));
    await assert.rejects(runClipMedia(exportArguments(mp4, path.join(dir, `${name}-out.mp4`), { inMs: 0, outMs: 1000, format: '16:9', fit: 'cover', positionX: .5, positionY: .5 } as Parameters<typeof exportArguments>[2]), 15_000).result);
  }
});

test('real MP4, M4V, MOV, HEVC and WebM videos still get thumbnails, also under a second long', { timeout: 60_000 }, async () => {
  const cases: Array<[string, ...string[]]> = [['a.mp4', '-t', '2', '-c:v', 'libx264'], ['b.m4v', '-t', '2', '-c:v', 'libx264', '-f', 'mp4'], ['c.mov', '-t', '2', '-c:v', 'libx265', '-preset', 'ultrafast', '-tag:v', 'hvc1'],
    ['d.webm', '-t', '2', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8'], ['short.mp4', '-t', '0.3', '-c:v', 'libx264']];
  await Promise.all(cases.map(async ([name, ...args]) => {
    const file = path.join(dir, name); await encode(file, ...args);
    const thumb = `media/thumbnails/${name.replace(/\.\w+$/, '.jpg')}`;
    assert.equal(await makeVideoThumb(file, name, media), thumb);
    const info = await sharp(path.join(dir, thumb)).metadata(); assert.deepEqual([info.format, info.width, info.height], ['jpeg', 320, 180]);
  }));
});

test('only the supported picture types reach an image decoder', async () => {
  const picture = () => sharp({ create: { width: 640, height: 360, channels: 3, background: 'red' } });
  for (const format of ['png', 'jpeg', 'webp', 'gif'] as const) {
    const file = path.join(dir, `ok-${format}.png`); await picture().toFormat(format).toFile(file); // The name may be wrong; the type is supported.
    assert.equal(await makeImageThumb(file, `ok-${format}.png`), `media/thumbnails/ok-${format}.jpg`);
  }
  const blocked = { svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9"/></svg>'), tiff: await picture().tiff().toBuffer(), avif: await picture().avif().toBuffer() };
  for (const [name, bytes] of Object.entries(blocked)) {
    const file = path.join(dir, `${name}.png`); await fs.writeFile(file, bytes);
    assert.equal(await makeImageThumb(file, `${name}.png`), null);
    await assert.rejects(sharp(bytes).png().toBuffer(), /unsupported image format/, `${name} is switched off everywhere`);
  }
  assert.ok((await sharp({ text: { text: '<span>Grace</span>', font: 'Arial 40', width: 300, rgba: true, dpi: 72 } }).png().toBuffer()).length > 100, 'title text still draws');
});

test('a small file that unpacks to an enormous picture gets no thumbnail', async () => {
  const file = path.join(dir, 'bomb.png');
  await sharp({ create: { width: 16000, height: 8000, channels: 3, background: 'black' } }).png().toFile(file);
  assert.equal(await makeImageThumb(file, 'bomb.png'), null);
  const phone = path.join(dir, 'phone.jpg'); // A 108-megapixel phone photo.
  await sharp({ create: { width: 12000, height: 9000, channels: 3, background: 'black' } }).jpeg().toFile(phone);
  assert.equal(await makeImageThumb(phone, 'phone.jpg'), 'media/thumbnails/phone.jpg');
});

test('stored files cannot run as part of Lumen, and media still plays and seeks', async t => {
  const { mediaHeaders } = await import('../src/media-headers.js');
  const folder = path.join(media, 'backgrounds'); await fs.mkdir(folder, { recursive: true });
  for (const name of ['x.svg', 'X.SVG', 'x.html', 'x.xml', 'x', 'x.png', 'x.mp4', 'x.opus', 'x.avif']) await fs.writeFile(path.join(folder, name), 'content');
  const app = express(); app.use('/media', mediaHeaders, (req, res, next) => { if (req.path === '/') res.send('library page'); else next(); }, express.static(media));
  const server = await new Promise<ReturnType<typeof app.listen>>(resolve => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); });
  t.after(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  const get = (name: string, headers = {}) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/media${name}`, { headers });
  for (const name of ['x.svg', 'x%2Esv%67', 'X.SVG', 'x.html', 'x.xml', 'x']) {
    const response = await get(`/backgrounds/${name}`); assert.equal(response.status, 200, name);
    assert.equal(response.headers.get('content-security-policy'), "default-src 'none'; style-src 'unsafe-inline'; sandbox", name); assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  }
  for (const [name, type] of [['x.png', 'image/png'], ['x.mp4', 'video/mp4'], ['x.opus', 'audio/ogg'], ['x.avif', 'image/avif']]) {
    const response = await get(`/backgrounds/${name}`, { Range: 'bytes=1-3' }); assert.equal(response.status, 206); assert.equal(await response.text(), 'ont');
    assert.equal(response.headers.get('content-type'), type); assert.equal(response.headers.get('content-security-policy'), null); assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  }
  for (const root of ['', '/']) assert.equal((await get(root)).headers.get('content-security-policy'), null, 'the Media page itself is not sandboxed');
});
