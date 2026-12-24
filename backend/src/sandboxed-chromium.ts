import { chromium, type Browser, type LaunchOptions } from 'playwright-core';

type Launch = (options: LaunchOptions) => Promise<Browser>;
/** Longer than a slow computer needs, short enough that a blocked sandbox does not hold up a service. */
const SANDBOX_LAUNCH_MS = 45_000, SANDBOX_PAGE_MS = 15_000;

/** Some Windows folder permissions let a sandboxed Chrome start and then stop every page, so check that one page runs. */
async function provePage(browser: Browser) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      (async () => {
        const context = await browser.newContext(), page = await context.newPage();
        await page.evaluate(() => document.readyState);
        await context.close();
      })(),
      new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('A sandboxed page did not respond in time.')), SANDBOX_PAGE_MS); }),
    ]);
  } finally { clearTimeout(timer); }
}

/**
 * Chrome's sandbox contains a decoder bug hit by an imported file; Playwright
 * leaves it off unless asked. A computer that cannot run it must still be able
 * to hold a service, so Chrome is then started once more without it.
 */
export function createChromiumLauncher(launch: Launch = options => chromium.launch(options)): Launch {
  let blocked = false;
  return async options => {
    if (!blocked) {
      let browser: Browser | undefined;
      try {
        browser = await launch({ timeout: SANDBOX_LAUNCH_MS, ...options, chromiumSandbox: true });
        await provePage(browser);
        return browser;
      } catch (error) {
        await browser?.close().catch(() => {});
        console.warn('[chromium] Could not start with the browser sandbox. Trying once without it:', (error as Error).message);
      }
    }
    const browser = await launch({ ...options, chromiumSandbox: false });
    // Only the sandbox stood in the way: do not repeat the failed attempt until Lumen restarts.
    if (!blocked) { blocked = true; console.warn('[chromium] Running without the browser sandbox on this computer.'); }
    return browser;
  };
}
export const launchChromium = createChromiumLauncher();
