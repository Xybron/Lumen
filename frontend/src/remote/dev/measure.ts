// What a person would trip over on the page as it is now: targets a thumb misses, words that are cut
// off or too pale, and things that lie on top of each other. For the console, and for the browser test.

type Rgba = [red: number, green: number, blue: number, alpha: number];
const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
function rgba(color: string): Rgba {
  probe.clearRect(0, 0, 1, 1); probe.fillStyle = color; probe.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = probe.getImageData(0, 0, 1, 1).data;
  return [red, green, blue, alpha / 255];
}
const over = (top: Rgba, below: Rgba): Rgba => [0, 1, 2].map(at => top[at] * top[3] + below[at] * (1 - top[3])).concat(1) as Rgba;
function light(color: Rgba) { const [red, green, blue] = color.map(value => { const part = value / 255; return part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4; }); return .2126 * red + .7152 * green + .0722 * blue; }
const contrast = (a: Rgba, b: Rgba) => { const [low, high] = [light(a), light(b)].sort((x, y) => x - y); return (high + .05) / (low + .05); };

const name = (element: Element) => `${element.className && typeof element.className === 'string' ? `.${element.className.split(' ').join('.')}` : element.tagName.toLowerCase()} “${(element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 30)}”`;
const ancestors = (element: Element) => { const all: Element[] = []; for (let at = element.parentElement; at; at = at.parentElement) all.push(at); return all; };
const inside = (inner: DOMRect, outer: DOMRect, by = 1) => inner.left >= outer.left - by && inner.right <= outer.right + by && inner.top >= outer.top - by && inner.bottom <= outer.bottom + by;

/** People see it and can reach it: not hidden, not behind a sheet, and not only for screen readers. */
function shown(element: Element) {
  const style = getComputedStyle(element), box = element.getBoundingClientRect();
  return box.width > 1 && box.height > 1 && style.visibility === 'visible' && !element.closest('[inert], .sr-only, .park') && ![element, ...ancestors(element)].some(at => Number(getComputedStyle(at).opacity) < .02 || getComputedStyle(at).clipPath !== 'none');
}
/** What lies behind the words, with the worst that can shine through: white, wherever a picture may be. */
function behind(element: Element): Rgba {
  const layers: Rgba[] = [];
  for (const at of [element, ...ancestors(element)]) {
    const style = getComputedStyle(at), color = rgba(style.backgroundColor);
    if (at.matches('.picture:not(.empty)') || style.backgroundImage !== 'none') { layers.push([255, 255, 255, 1]); break; }
    if (color[3] > 0) layers.push(color);
    if (color[3] === 1) break;
  }
  return layers.reduceRight((below, top) => over(top, below), [17, 18, 20, 1] as Rgba);
}
const fades = (element: Element) => [element, ...ancestors(element)].reduce((all, at) => all * Number(getComputedStyle(at).opacity), 1);

export function trouble(): string[] {
  const found: string[] = [], page = new DOMRect(0, 0, visualViewport!.width, visualViewport!.height), everything = [...document.querySelectorAll('.remote *')].filter(shown);
  if (document.documentElement.scrollWidth > innerWidth) found.push(`the page is ${document.documentElement.scrollWidth} wide`);
  /** Fully in view, as far as anything that scrolls goes. */
  const inView = (element: Element) => { const box = element.getBoundingClientRect(); return ancestors(element).every(at => !/auto|scroll/.test(getComputedStyle(at).overflowY + getComputedStyle(at).overflowX) || inside(box, at.getBoundingClientRect())); };

  const targets = everything.filter(element => element.matches('button, input'));
  for (const target of targets) {
    if (!(target.getAttribute('aria-label') ?? ((target as HTMLInputElement).labels?.[0] ?? target).textContent)?.trim()) found.push(`${name(target)} has no name`);
    const box = target.getBoundingClientRect(), field = target.matches('.search input') ? target.closest('.search')!.getBoundingClientRect() : box;
    if (field.width < 43.9 || field.height < 43.9) found.push(`${name(target)} is ${Math.round(field.width)}×${Math.round(field.height)}`);
    if (inView(target) && !inside(box, page)) found.push(`${name(target)} leaves the page`);
  }
  // Notices and an enlarged picture lie over the list on purpose, and the two verse buttons over their row.
  const layer = (element: Element) => element.closest('.over-list') ? 1 : element.closest('.thumb.large') ? 2 : element.closest('.range') ? 3 : element.closest('.sleep') ? 4 : 0;
  const near = targets.filter(inView);
  near.forEach((a, at) => { for (const b of near.slice(at + 1)) {
    if (a.contains(b) || b.contains(a) || layer(a) !== layer(b)) continue;
    const [one, two] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
    if (Math.min(one.right, two.right) - Math.max(one.left, two.left) > 1 && Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top) > 1) found.push(`${name(a)} and ${name(b)} overlap`);
  } });

  for (const element of everything) {
    if (![...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim())) continue;
    const style = getComputedStyle(element), size = parseFloat(style.fontSize), clamped = style.textOverflow === 'ellipsis' || style.getPropertyValue('-webkit-line-clamp') !== 'none', button = element.closest('button');
    if (size < 11) found.push(`${name(element)} is ${size} px`);
    if (!clamped && style.display !== 'inline' && element.clientWidth && (element.scrollWidth > element.clientWidth + 1 || style.overflow === 'hidden' && element.scrollHeight > element.clientHeight + 2)) found.push(`${name(element)} is cut off`);
    if (button && !inside(element.getBoundingClientRect(), button.getBoundingClientRect(), 2)) found.push(`${name(element)} leaves its button`);
    if (element.closest(':disabled, [aria-disabled=true]')) continue;
    const back = behind(element), color = rgba(style.color), seen = over([color[0], color[1], color[2], color[3] * fades(element)], back), ratio = contrast(seen, back);
    if (ratio < 4.5) found.push(`${name(element)} has a contrast of ${ratio.toFixed(1)}`);
  }
  for (const picture of everything.filter(element => element.matches('.picture'))) {
    const style = getComputedStyle(picture), ratio = contrast(over(rgba(style.outlineColor), [17, 18, 20, 1]), [17, 18, 20, 1]);
    if (style.outlineStyle !== 'none' && ratio < 3) found.push(`the ring of ${name(picture)} has a contrast of ${ratio.toFixed(1)}`);
  }
  return [...new Set(found)];
}
