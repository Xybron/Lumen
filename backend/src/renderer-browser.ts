import { spawnSync } from 'node:child_process';
import type { Browser } from 'playwright-core';

// The Studio renderer is a headless Chrome. Playwright's browser.close() asks
// Chrome to exit and then waits for it, with no deadline: a frozen renderer
// (the "heartbeat timeout" case) leaves Stop engine, the next Start engine and
// station shutdown waiting forever. Bound the polite close and then kill the
// process tree, which also takes Chrome's GPU and utility children with it.

export const RENDERER_CLOSE_TIMEOUT_MS = 5000;

/** Chrome's own browser-process id, read while Chrome is still responsive. */
export async function rendererBrowserPid(browser: Browser): Promise<number | null> {
  try {
    const session = await browser.newBrowserCDPSession();
    try {
      const { processInfo } = await session.send('SystemInfo.getProcessInfo') as { processInfo: Array<{ type: string; id: number }> };
      return processInfo.find(entry => entry.type === 'browser')?.id ?? null;
    } finally { await session.detach().catch(() => {}); }
  } catch { return null; }
}

export function killProcessTree(pid: number) {
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 });
    else {
      // Playwright starts Chrome as its own process group on macOS and Linux.
      try { process.kill(-pid, 'SIGKILL'); } catch { process.kill(pid, 'SIGKILL'); }
    }
  } catch { /* already gone */ }
}

/** Close the renderer, force-killing it if it does not exit in time. */
export async function closeRendererBrowser(browser: Browser, pid: number | null, timeoutMs = RENDERER_CLOSE_TIMEOUT_MS): Promise<'closed' | 'killed'> {
  let timer: NodeJS.Timeout | undefined;
  const closed = browser.close().then(() => 'closed' as const, () => 'closed' as const);
  const expired = new Promise<'expired'>(resolve => { timer = setTimeout(() => resolve('expired'), timeoutMs); });
  try {
    if (await Promise.race([closed, expired]) === 'closed') return 'closed';
  } finally { clearTimeout(timer); }
  console.warn(`[studio] Renderer did not close within ${timeoutMs} ms; stopping it.`);
  if (pid) killProcessTree(pid);
  // Once the process is gone Playwright settles its own close promptly. Never
  // wait on it unbounded: a missing pid must not reintroduce the hang.
  await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 2000).unref())]);
  return 'killed';
}
