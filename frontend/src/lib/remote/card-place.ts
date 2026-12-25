/** What fills the screen and hides the rest of the page. The whole window in fullscreen hides nothing. */
export const fillsScreen = () => document.fullscreenElement === document.documentElement ? null : document.fullscreenElement;

/** They change what everyone sees, and are pressed again and again without looking: whoever does that must not let someone in,
 * or lose a verse, because a card came up in between. */
export const LIVE_CONTROLS = '.transition-button, .multiview-transition, .w-take, .w-cue-group-live, .send-program-split';
const GAP = 8;

/**
 * Where the pile of cards begins and how many are seen: in the first stretch above, between or below what has to stay `free`
 * that has room for one. `heights` are those of the first cards of `all`, and `more` that of the line about the rest.
 */
export function placeCards({ from, to, free, heights, all, more }: { from: number; to: number; free: { top: number; bottom: number }[]; heights: number[]; all: number; more: number }): { at: number; count: number } {
  const fit = (room: number) => {
    for (let count = heights.length; count; count--) if (heights.slice(0, count).reduce((sum, height) => sum + height + GAP, -GAP) + (all > count ? GAP + more : 0) <= room) return count;
    return 0;
  };
  let at = from;
  for (const box of [...free].sort((a, b) => a.top - b.top)) {
    const count = fit(box.top - GAP - at);
    if (count) return { at, count };
    at = Math.max(at, box.bottom + GAP);
  }
  const count = fit(to - at);
  // A window this small has no room anywhere. One card is still asked, where the others would be.
  return count ? { at, count } : { at: from, count: 1 };
}
