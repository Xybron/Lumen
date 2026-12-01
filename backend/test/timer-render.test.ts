import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { defaultTimerConfig } from '../../shared/timers.js';

test('transparent timer digits, flip tiles and date labels fit a compact scene layer', async () => {
  const { default: esbuild } = await import('../../frontend/node_modules/esbuild/lib/main.js');
  const frontend = fileURLToPath(new URL('../../frontend/', import.meta.url));
  const result = await esbuild.build({ absWorkingDir: frontend, stdin: { contents: 'export { drawTimer } from "./src/lib/timer-render.ts";', resolveDir: frontend }, tsconfig: 'tsconfig.json', bundle: true, write: false, format: 'esm' });
  const { drawTimer } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
  const now = Date.parse('2026-12-01T12:00:00Z');
  for (const mode of ['countdown', 'date', 'clock', 'elapsed'] as const) for (const style of ['minimal', 'flip', 'digital'] as const) {
    const canvas = createCanvas(800, 160), ctx = canvas.getContext('2d');
    const config = { ...defaultTimerConfig(), mode, style, targetAt: '2027-01-01T00:00:00Z' };
    drawTimer(ctx, config, { valueMs: 600000, anchorMs: now, running: false, finished: false }, now, 800, 160, true);
    const pixels = ctx.getImageData(0, 0, 800, 160).data;
    assert.ok(pixels.some((value, index) => index % 4 === 3 && value > 0), `${mode}/${style} draws text`);
    for (const y of [0, 159]) for (let x = 0; x < 800; x++) assert.equal(pixels[(y * 800 + x) * 4 + 3], 0, `${mode}/${style} fits vertically`);
  }
});
