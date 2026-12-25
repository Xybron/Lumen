const NOTE = 'lumen-remote/reloaded';
/** Since iOS 26.3 every new socket to an address in the building hangs once the page was out of sight for ten seconds, until it is
 * loaded again. Everything else works, so the computer is asked first: with it gone, the browser's own error page would take
 * this one's place, and nothing would bring it back. `needed` while nothing else works. */
export async function loadAgain(needed: () => boolean) {
  try {
    if (!needed() || sessionStorage.getItem(NOTE)) return;
    await fetch('/', { method: 'HEAD', cache: 'no-store' });
    if (needed()) { sessionStorage.setItem(NOTE, '1'); location.reload(); }
  } catch { /* The computer can't be reached. Or no note can be kept, and this could go on forever. */ }
}
/** A socket opened, so the next one that hangs is worth another load. */
export function loadedWell() { try { sessionStorage.removeItem(NOTE); } catch { /* See above. */ } }
