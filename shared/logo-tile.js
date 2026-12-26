// What to put behind a church's logo. Used by the station for a saved logo, and by the
// settings page for one that was chosen a moment ago, so both always agree.

const LIGHT = '#f4f4f5';
const hex = channels => `#${channels.map(value => Math.round(value).toString(16).padStart(2, '0')).join('')}`;

export function logoTile(pixels, width, height) {
  const edge = [];
  let border = 0, seen = 0, dark = 0, light = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 4, r = pixels[at], g = pixels[at + 1], b = pixels[at + 2], alpha = pixels[at + 3] / 255;
    const brightness = (.2126 * r + .7152 * g + .0722 * b) / 255;
    seen += alpha;
    if (brightness < .28) dark += alpha; else if (brightness > .86) light += alpha;
    if (!x || !y || x === width - 1 || y === height - 1) { border++; if (alpha > .95) edge.push([r, g, b]); }
  }
  // A logo that brings its own flat background gets a tile of that colour, like an app icon.
  if (edge.length > border * .9) {
    const average = [0, 1, 2].map(channel => edge.reduce((sum, pixel) => sum + pixel[channel], 0) / edge.length);
    const spread = edge.reduce((sum, pixel) => sum + Math.max(...pixel.map((value, channel) => Math.abs(value - average[channel]))), 0) / edge.length;
    if (spread < 12) return hex(average);
  }
  // Dark lettering on nothing would vanish on a dark tile.
  return seen && dark / seen > .3 && dark > light ? LIGHT : null;
}
