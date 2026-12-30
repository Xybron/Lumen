import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { defaultTimerConfig } from '../../shared/timers.js';

async function renderer() {
  const { default: esbuild } = await import('../../frontend/node_modules/esbuild/lib/main.js');
  const frontend = fileURLToPath(new URL('../../frontend/', import.meta.url));
  const result = await esbuild.build({ absWorkingDir: frontend, stdin: { contents: 'export { drawTimer } from "./src/lib/timer-render.ts";', resolveDir: frontend }, tsconfig: 'tsconfig.json', bundle: true, write: false, format: 'esm' });
  const { drawTimer } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
  return drawTimer;
}

test('scheduled waiting states hide the entire layer or show a holding message, then reveal the running timer', async () => {
  const drawTimer = await renderer(), now = 1800000000000;
  const config = defaultTimerConfig(); config.schedule!.mode = 'at'; config.schedule!.waiting = 'hidden';
  const runtime = { channelId: 'schedule', generation: 1, started: false, valueMs: 60000, anchorMs: now, running: false, finished: false };
  const canvas = createCanvas(640, 360), ctx = canvas.getContext('2d');
  for (const only of [false, true]) {
    ctx.clearRect(0, 0, 640, 360); drawTimer(ctx, config, runtime, now, 640, 360, only);
    assert.equal(ctx.getImageData(0, 0, 640, 360).data.some((value, index) => index % 4 === 3 && value > 0), false, 'hidden waiting layer has no background or digits');
  }
  config.schedule!.waiting = 'message'; config.schedule!.waitingMessage = 'We begin soon';
  drawTimer(ctx, config, runtime, now, 640, 360, true);
  const message = Buffer.from(ctx.getImageData(0, 0, 640, 360).data);
  assert.ok(message.some((value, index) => index % 4 === 3 && value > 0));
  config.schedule!.waiting = 'hidden'; ctx.clearRect(0, 0, 640, 360);
  drawTimer(ctx, config, { ...runtime, running: true, started: true }, now, 640, 360, true);
  const running = Buffer.from(ctx.getImageData(0, 0, 640, 360).data);
  assert.ok(running.some((value, index) => index % 4 === 3 && value > 0));
  assert.notDeepEqual(running, message, 'running state draws the timer instead of its holding message');
});

test('transparent timer digits, flip tiles and date labels fit a compact scene layer', async () => {
  const drawTimer = await renderer();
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

test('flip folds between ticks, settles to the correct value and leaves unchanged tiles still', async () => {
  const drawTimer = await renderer(), now = Date.parse('2026-12-01T12:00:00Z');
  for (const mode of ['countdown', 'date', 'clock', 'elapsed'] as const) {
    const config = { ...defaultTimerConfig(), mode, style: 'flip', targetAt: new Date(now + 90000).toISOString(), timeZone: 'UTC' };
    const runtime = { channelId: mode, generation: 0, valueMs: 90000, anchorMs: now, running: true, finished: false };
    const canvas = createCanvas(800, 300), ctx = canvas.getContext('2d');
    const paint = (offset: number, motion = true, state = runtime) => {
      ctx.clearRect(0, 0, 800, 300);
      const next = drawTimer(ctx, config, state, now + offset, 800, 300, true, undefined, motion);
      return { next, pixels: Buffer.from(ctx.getImageData(0, 0, 800, 300).data), left: Buffer.from(ctx.getImageData(50, 0, 180, 300).data) };
    };
    paint(1100);
    const folding = paint(2130), revealing = paint(2370), settled = paint(2700), reduced = paint(2700, false);
    assert.equal(folding.next, 0, `${mode} requests animation frames`);
    assert.notDeepEqual(folding.pixels, revealing.pixels, `${mode} folds rather than only replacing text`);
    assert.notDeepEqual(revealing.pixels, settled.pixels, `${mode} reveals the new lower half`);
    assert.deepEqual(settled.pixels, reduced.pixels, `${mode} ends on the exact static digits`);
    assert.deepEqual(folding.left, revealing.left, `${mode} keeps surrounding pixels still`);
    assert.equal(reduced.next, undefined, `${mode} does not schedule animation with reduced motion`);
  }
});

test('flip pauses, seeks and first paint are static; the final tick can finish its fold', async () => {
  const drawTimer = await renderer(), now = 1800000000000;
  const config = { ...defaultTimerConfig(), style: 'flip' };
  const runtime = { channelId: 'test', generation: 0, valueMs: 3000, anchorMs: now, running: true, finished: false };
  const canvas = createCanvas(800, 300), ctx = canvas.getContext('2d');
  const paint = (time: number, state = runtime, motion = true) => {
    ctx.clearRect(0, 0, 800, 300);
    return drawTimer(ctx, config, state, now + time, 800, 300, false, undefined, motion);
  };
  assert.notEqual(paint(1100), 0, 'no synthetic flip on first render');
  assert.equal(paint(2100), 0);
  assert.equal(paint(2200, { ...runtime, running: false, anchorMs: now + 2200, valueMs: 800 }), undefined, 'pause settles');
  assert.notEqual(paint(2250, { ...runtime, generation: 1, valueMs: 60000 }), 0, 'adjustment settles');
  paint(2700);
  assert.equal(paint(3100, { ...runtime, running: false, finished: true, valueMs: 0 }), 0, 'completion keeps final fold');
  assert.equal(paint(3700, { ...runtime, running: false, finished: true, valueMs: 0 }), undefined, 'finished clock sleeps');
  assert.notEqual(paint(20000), 0, 'resumed/sleeping page does not replay old flips');
});

test('shared backgrounds persist and paint full designs while timer-only layers remain transparent', async () => {
  const { backgroundPresets } = await import('../../frontend/src/lib/background-presets.js');
  const { TimerConfigSchema } = await import('../src/timer-schema.js');
  const drawTimer = await renderer(), now = 1800000000000;
  const runtime = { channelId: 'background-test', generation: 0, valueMs: 600000, anchorMs: now, running: false, finished: false };
  for (const preset of backgroundPresets) for (const style of ['minimal', 'flip', 'digital'] as const) {
    const config = TimerConfigSchema.parse({ ...defaultTimerConfig(), style, background: preset.color, backgroundGradient: preset.gradient });
    assert.equal(config.backgroundGradient, preset.gradient, `${preset.name} survives validation`);
    const canvas = createCanvas(640, 360), ctx = canvas.getContext('2d');
    drawTimer(ctx, config, runtime, now, 640, 360);
    const left = [...ctx.getImageData(4, 4, 1, 1).data], right = [...ctx.getImageData(635, 355, 1, 1).data];
    assert.equal(left[3], 255);
    if (preset.gradient) assert.notDeepEqual(left, right, `${preset.name}/${style} paints its gradient`);
    else assert.deepEqual(left, right, `${preset.name}/${style} keeps the solid colour`);
    ctx.clearRect(0, 0, 640, 360);
    drawTimer(ctx, config, runtime, now, 640, 360, true);
    assert.equal(ctx.getImageData(4, 4, 1, 1).data[3], 0, `${preset.name}/${style} leaves the scene visible in Timer only`);
  }
  assert.equal(TimerConfigSchema.parse(defaultTimerConfig()).backgroundGradient, undefined, 'Existing solid timers need no migration');
  assert.equal(TimerConfigSchema.safeParse({ ...defaultTimerConfig(), backgroundGradient: 'url(https://example.com/background)' }).success, false, 'Timer presets cannot request remote assets');
});

test('a timer takes any font and weight, and one from before the font library keeps its look', async () => {
  const { drawTimer, timerFont, timerFonts, withTimerFont } = await import('../../frontend/src/lib/timer-render.js');
  const { TimerConfigSchema } = await import('../src/timer-schema.js');
  const now = 1800000000000, runtime = { channelId: 'fonts', generation: 0, valueMs: 600000, anchorMs: now, running: false, finished: false };
  const fonts = (config: Partial<ReturnType<typeof defaultTimerConfig>>) => {
    const ctx = createCanvas(640, 360).getContext('2d'), said: string[] = [], fill = ctx.fillText.bind(ctx);
    let wanted = '';
    // The canvas drops names it cannot find, so what was asked for is written down here.
    const watched = new Proxy(ctx, {
      set: (target, key, value) => { if (key === 'font') wanted = value; return Reflect.set(target, key, value); },
      get: (target, key) => key === 'fillText' ? (...args: Parameters<typeof fill>) => { said.push(`${args[0]}: ${wanted.replace(/[\d.]+px /, '')}`); fill(...args); }
        : typeof target[key as never] === 'function' ? (target[key as never] as () => void).bind(target) : target[key as never],
    });
    drawTimer(watched as never, { ...defaultTimerConfig(), heading: 'Begins', subheading: 'Welcome', ...config }, runtime, now, 640, 360, false, undefined, false);
    return said;
  };
  const before = { modern: '400 Inter, ', editorial: '400 Georgia, ', mono: '400 "Courier New", ' };
  for (const font of ['modern', 'editorial', 'mono'] as const) assert.ok(fonts({ font }).find(line => line.startsWith('10: '))!.startsWith(`10: ${before[font]}`), font);
  assert.match(fonts({ style: 'digital' }).join(), /10: 400 "Courier New"/, 'digital timers had one font');
  const set = fonts({ fontFamily: 'bebas-neue', fontWeight: 800, headingFont: 'playfair-display' });
  assert.ok(set.some(line => line.startsWith('10: 400 lumen-bebas-neue, ')), 'the nearest weight that font has');
  assert.ok(set.some(line => line.startsWith('BEGINS: 400 lumen-playfair-display, ')) && set.some(line => line.startsWith('Welcome: 400 lumen-playfair-display, ')));
  assert.ok(fonts({}).some(line => line.startsWith('BEGINS: 400 Inter, ')));
  const config = defaultTimerConfig();
  assert.deepEqual(timerFonts({ ...config, fontFamily: 'lora', fontWeight: 700 }), [{ id: 'lora', weight: 700 }, { id: 'inter', weight: 400 }]);
  for (const [id, old] of [['lora', 'editorial'], ['bebas-neue', 'modern'], ['vt323', 'mono'], ['times', 'editorial'], ['verdana', 'modern']]) {
    const next = withTimerFont(config, id); assert.equal(next.font, old, id); assert.equal(timerFont(next), id); assert.deepEqual(TimerConfigSchema.parse(next).fontFamily, id);
  }
  for (const wrong of [{ fontFamily: 'Not a font' }, { headingFont: '' }, { fontWeight: 50 }, { fontWeight: 450.5 }]) assert.equal(TimerConfigSchema.safeParse({ ...config, ...wrong }).success, false, JSON.stringify(wrong));
  assert.deepEqual(TimerConfigSchema.parse(config), config, 'existing timers need no migration');
});
