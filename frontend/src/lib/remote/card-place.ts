/** What fills the screen and hides the rest of the page. The whole window in fullscreen hides nothing. */
export const fillsScreen = () => document.fullscreenElement === document.documentElement ? null : document.fullscreenElement;

/** They change what everyone sees, and are pressed again and again without looking: whoever does that must not let someone in,
 * or lose a verse, because a card came up in between. */
export const LIVE_CONTROLS = '.transition-button, .multiview-transition, .w-take, .w-cue-group-live, .send-program-split';
const GAP = 8;

/**
 * Where the pile of cards begins and how many are seen: in the first stretch above, between or below what has to stay `free`
 * that has room for one, or for as many as possible when they are `together`. `heights` are those of the first cards of `all`,
 * and `more` that of the line about the rest.
 */
export function placeCards({ from, to, free, heights, all, more, together = false, least = 1 }: { from: number; to: number; free: { top: number; bottom: number }[]; heights: number[]; all: number; more: number; together?: boolean; least?: number }): { at: number; count: number } {
  const fit = (room: number) => {
    for (let count = heights.length; count; count--) if (heights.slice(0, count).reduce((sum, height) => sum + height + GAP, -GAP) + (all > count ? GAP + more : 0) <= room) return count;
    return 0;
  };
  let at = from, best = { at, count: 0 };
  for (const end of [...[...free].sort((a, b) => a.top - b.top), null]) {
    const count = fit(end ? end.top - GAP - at : to - at);
    if (count > best.count) best = { at, count };
    if (count >= (together ? heights.length : 1)) break;
    if (end) at = Math.max(at, end.bottom + GAP);
  }
  // A window this small has no room anywhere. One card is still asked, where the others would be.
  return best.count ? best : { at: from, count: least };
}
