import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium, type Browser, type LaunchOptions } from 'playwright-core';
import { createChromiumLauncher, launchChromium } from '../src/sandboxed-chromium.js';

const execute = promisify(execFile);
/** A stand-in browser; `page` decides whether a sandboxed page can run. */
function fakes(works: (options: LaunchOptions) => boolean, page: (options: LaunchOptions) => boolean = () => true) {
  const launches: LaunchOptions[] = []; let closed = 0;
  const launch = async (options: LaunchOptions) => {
    launches.push(options);
    if (!works(options)) throw new Error('Chrome closed at startup');
    return { newContext: async () => ({ close: async () => {}, newPage: async () => ({ evaluate: async () => { if (!page(options)) throw new Error('Target crashed'); } }) }), close: async () => { closed++; } } as unknown as Browser;
  };
  return { launches, launch, closed: () => closed };
}
const quiet = (t: TestContext) => { const lines: string[] = []; t.mock.method(console, 'warn', (...line: unknown[]) => { lines.push(line.join(' ')); }); return lines; };

test('Chrome starts with its sandbox and keeps the caller\'s options', async t => {
  const lines = quiet(t), fake = fakes(() => true);
  await createChromiumLauncher(fake.launch)({ executablePath: '/chrome', args: ['--one'] });
  assert.equal(fake.launches.length, 1);
  assert.equal(fake.launches[0]!.chromiumSandbox, true);
  assert.deepEqual(fake.launches[0]!.args, ['--one']);
  assert.deepEqual(lines, []);
});

test('a computer that cannot run the sandbox still gets a browser, with one failed attempt only', async t => {
  for (const [name, fake] of [
    ['launch', fakes(options => !options.chromiumSandbox)],
    // Windows folder permissions can let Chrome start and then stop its pages.
    ['page', fakes(() => true, options => !options.chromiumSandbox)],
  ] as const) {
    const lines = quiet(t), launch = createChromiumLauncher(fake.launch);
    await launch({}); await launch({});
    assert.deepEqual(fake.launches.map(options => options.chromiumSandbox), [true, false, false], name);
    assert.equal(lines.filter(line => /without the browser sandbox/.test(line)).length, 1, name);
    if (name === 'page') assert.equal(fake.closed(), 1, 'the unusable browser is closed');
    t.mock.restoreAll();
  }
});

test('a browser that fails both ways reports its error and tries the sandbox again next time', async t => {
  quiet(t);
  let broken = true;
  const fake = fakes(() => !broken), launch = createChromiumLauncher(fake.launch);
  await assert.rejects(launch({}), /Chrome closed at startup/);
  broken = false; await launch({});
  assert.deepEqual(fake.launches.map(options => options.chromiumSandbox), [true, false, true]);
});

const installed = await (async () => {
  for (const file of [process.env.LUMEN_CHROME_PATH, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']) {
    if (file && await fs.access(file).then(() => true, () => false)) return file;
  }
  return null;
})();
test('the real browser runs without --no-sandbox', { skip: process.platform !== 'darwin' || !installed }, async () => {
  const browser = await launchChromium({ executablePath: installed!, headless: true });
  try {
    const session = await browser.newBrowserCDPSession();
    const { processInfo } = await session.send('SystemInfo.getProcessInfo');
    const pid = processInfo.find(process => process.type === 'browser')!.id;
    const { stdout } = await execute('/bin/ps', ['-ww', '-o', 'command=', '-p', String(pid)]);
    assert.match(stdout, /--headless/); assert.doesNotMatch(stdout, /--no-sandbox/);
  } finally { await browser.close(); }
});

test('no part of the station starts Chrome around the sandbox', async () => {
  const source = new URL('../src/', import.meta.url);
  for (const file of (await fs.readdir(source)).filter(name => name.endsWith('.ts') && name !== 'sandboxed-chromium.ts')) {
    assert.doesNotMatch(await fs.readFile(new URL(file, source), 'utf8'), /--no-sandbox|await chromium\.launch\(/, file);
  }
});
