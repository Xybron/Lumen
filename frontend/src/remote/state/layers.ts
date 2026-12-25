// Android's Back closes what is open, like in any app: every song, sheet, menu or enlarged
// picture has its own entry in the browser's history, with the same address. Below them lies
// one more, so that a stray Back asks first instead of leaving the page during a service.

type Page = Pick<Window, 'history' | 'location' | 'addEventListener' | 'removeEventListener'>;

export function createLayers(page: Page, leaving: () => void) {
  const open: (() => void)[] = [];
  let travelling = false;
  // Read from the entry itself, so it is still right after a reload.
  const depth = () => (page.history.state as { lumen?: number } | null)?.lumen ?? 0;
  /** Makes the history as deep as what is open. Call it from a tap: Back skips entries made without one. */
  function settle() {
    if (travelling) return;
    const want = open.length + 1, at = depth();
    if (at > want) { travelling = true; page.history.go(want - at); }
    else for (let entry = at + 1; entry <= want; entry++) page.history.pushState({ lumen: entry }, '', page.location.href);
  }
  function back() {
    if (travelling) { travelling = false; settle(); return; }
    const at = depth();
    while (open.length > Math.max(0, at - 1)) open.pop()!();
    if (at === 0) leaving();
  }
  page.addEventListener('popstate', back);
  return {
    settle,
    /** Returns what closes it again. `close` runs only when Back does it. */
    push(close: () => void) {
      open.push(close); settle();
      return () => {
        const at = open.indexOf(close);
        if (at < 0) return;
        for (const above of open.splice(at).slice(1).reverse()) above();
        settle();
      };
    },
    dispose() { page.removeEventListener('popstate', back); },
  };
}
export type Layers = ReturnType<typeof createLayers>;
