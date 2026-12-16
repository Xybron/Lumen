import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { closeRendererBrowser, rendererBrowserPid } from '../src/renderer-browser.js';

const chrome = process.env.LUMEN_CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// A frozen renderer used to leave Stop engine, Start engine and station
// shutdown waiting forever on browser.close().
test('a frozen renderer is killed instead of awaited forever', { skip: process.platform === 'win32' ? 'uses SIGSTOP to freeze Chrome' : false }, async t => {
  try { await access(chrome); } catch { t.skip('Chrome is not installed here'); return; }
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const pid = await rendererBrowserPid(browser);
  assert.ok(pid, 'Chrome reports its browser process id while responsive');
  t.after(() => { try { process.kill(pid!, 'SIGKILL'); } catch { /* already gone */ } });
  process.kill(pid!, 'SIGSTOP');
  const started = Date.now();
  assert.equal(await closeRendererBrowser(browser, pid, 1000), 'killed');
  assert.ok(Date.now() - started < 6000, `close returned in ${Date.now() - started} ms`);
  const deadline = Date.now() + 2000;
  while (alive(pid!) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(alive(pid!), false, 'the frozen Chrome process is gone');
});

test('a responsive renderer closes normally', async t => {
  try { await access(chrome); } catch { t.skip('Chrome is not installed here'); return; }
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const pid = await rendererBrowserPid(browser);
  assert.equal(await closeRendererBrowser(browser, pid), 'closed');
  assert.equal(browser.isConnected(), false);
});
