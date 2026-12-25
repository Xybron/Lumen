/** Instagram, Facebook and Threads open links in a browser of their own, which loses the page
 * when the app closes. Names the real browser to use instead. */
export function betterBrowser(agent: string): 'Safari' | 'Chrome' | null {
  if (!/Instagram|Barcelona|FBAN|FBAV|IABMV/.test(agent)) return null;
  return /Android/.test(agent) ? 'Chrome' : 'Safari';
}

/** True when the link is on the clipboard. Browsers inside other apps often lack the clipboard, but still copy a selection. */
export async function copyLink(): Promise<boolean> {
  try { await navigator.clipboard.writeText(location.href); return true; }
  catch {
    const field = document.createElement('textarea');
    field.value = location.href; field.readOnly = true; field.style.cssText = 'position:fixed;top:0;opacity:0;font-size:16px';
    document.body.append(field); field.select();
    try { return document.execCommand('copy'); } catch { return false; } finally { field.remove(); }
  }
}
