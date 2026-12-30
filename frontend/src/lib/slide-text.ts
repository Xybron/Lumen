import type { Item, TextLook, Typography } from '../types';
import { fontById } from '../../../shared/fonts.js';
import { hasWords } from './slide-kinds';

/** The texts a slide can show, from top to bottom. The label is a prayer's number. */
export const SLIDE_TEXTS = ['label', 'title', 'body', 'reference'] as const;
export type SlideTextRole = typeof SLIDE_TEXTS[number];
/** What a setting changes: one text, or all of them. */
export type SlideTextTarget = SlideTextRole | 'all';
/** One text the way it is drawn: its layout's look with the slide's own settings on top. */
export interface SlideText extends Required<TextLook> { role: SlideTextRole; text: string; width: number }

/** Font sizes of the steps S to 2XL, which slides had before sizes in pixels. */
const STEPS = { sm: 36, md: 52, lg: 60, xl: 72, '2xl': 96 };
/** Slides without a layout, from an older Lumen, had their own. */
const PLAIN_STEPS = { sm: 42, md: 54, lg: 68, xl: 82, '2xl': 100 };
type Step = keyof typeof STEPS;
const isPrayer = (item: Item) => item.type === 'prayer' || item.type === 'prayer-sub';
/** One of the four layouts decides how it looks. Slides from an older Lumen may have none. */
export const hasLayout = (item: Item) => isPrayer(item) || item.type === 'notes' || item.type === 'text' && !!item.layout;
const steps = (item: Item) => hasLayout(item) ? STEPS : PLAIN_STEPS;
export const isKeyPoints = (item: Item) => hasLayout(item) && (item.layout ?? (item.type === 'notes' ? 'key-points' : 'general')) === 'key-points';
/** Whether a slide uses more than the size, alignment and weight that every Lumen knows. */
export const hasOwnLook = (type?: Typography) => !!type && Object.entries(type).some(([key, value]) => value !== undefined && !['size', 'align', 'weight', 'lineUp'].includes(key));

interface Design { role: SlideTextRole; text?: string; fontSize: number; fontWeight: number; lineHeight: number; tracking: number; width: number; color: string }
const points = (body: string) => body.split('\n').filter(line => line.trim()).map(line => `• ${line.trim().replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, '')}`).join('\n');

/** What each text looks like when nobody changes it. Tracking is a share of the font size. */
function designs(item: Item, prayerLabel?: string): Design[] {
  const type = item.typography ?? {}, color = item.color ?? '#ffffff', weight = type.weight ?? 500;
  // `scale` moves every text. The older steps left the small ones as they are.
  const small = type.scale ?? 1, base = type.scale ? steps(item).lg * type.scale : steps(item)[type.size ?? 'lg'];
  const reference = (fontSize: number): Design => ({ role: 'reference', text: item.reference, fontSize: fontSize * small, fontWeight: 500, lineHeight: 32 / 24, tracking: .025, width: 1664, color: 'rgba(125,211,252,.9)' });
  if (!hasLayout(item)) {
    const text = item.type === 'lyrics' && item.stanzas?.length ? item.stanzas.map(stanza => stanza.lines).join('\n\n') : item.body || item.title, headline = item.type === 'announcement' && !!item.title;
    return [
      { role: 'title', text: headline ? item.title : undefined, fontSize: base, fontWeight: weight, lineHeight: 1.2, tracking: 0, width: 1652, color },
      { role: 'body', text: headline ? [item.subtitle, item.body].filter(Boolean).join('\n') : text, fontSize: headline ? base * .5 : base, fontWeight: headline ? 500 : weight, lineHeight: 1.24, tracking: 0, width: 1652, color },
      { ...reference(28), tracking: 0, color },
    ];
  }
  const prayer = isPrayer(item), layout = item.layout ?? (item.type === 'notes' ? 'key-points' : 'general');
  const list = layout === 'key-points', quote = layout === 'quote', statement = layout === 'statement', prayerText = prayer && layout === 'general';
  return [
    { role: 'label', text: prayer && prayerLabel ? `PRAYER ${prayerLabel}` : undefined, fontSize: 30 * small, fontWeight: 600, lineHeight: 1.2, tracking: .18, width: 1664, color: '#7dd3fc' },
    { role: 'title', text: item.title, fontSize: quote ? base * .6 : statement ? base * (item.body?.trim() ? .5 : 1.6) : base, fontWeight: weight, lineHeight: 1.2, tracking: -.025, width: 1664, color },
    { role: 'body', text: list ? points(item.body ?? '') : quote && item.body ? `“${item.body}”` : item.body,
      fontSize: list ? 38 * (item.type === 'notes' ? base / STEPS.lg : small) : quote ? base : statement ? base * 1.6 : prayer ? 30 * small : base,
      fontWeight: quote || !prayer ? 500 : 400, lineHeight: list ? 1.58 : prayerText ? 1.5 : 1.3, tracking: 0,
      width: prayerText ? 896 : 1500, color: prayerText ? 'rgba(255,255,255,.8)' : color },
    reference(24),
  ];
}

/** Titles are set tight, which suits plain letters. Others keep the distance they were drawn for: the letters of a script join. */
const suited = (tracking: number, font: string) => tracking < 0 && !['sans', 'basic'].includes(fontById(font)?.kind ?? 'basic') ? 0 : tracking;

/** The slide's texts as they are drawn, before anything shrinks to fit. */
export function slideTexts(item: Item, prayerLabel?: string): SlideText[] {
  const type = item.typography ?? {};
  return designs(item, prayerLabel).flatMap(({ role, text, tracking, ...design }) => {
    if (!text) return [];
    const own = type[role] ?? {}, fontSize = own.fontSize ?? design.fontSize, fontFamily = own.fontFamily ?? type.fontFamily ?? 'inter';
    return [{
      ...design, role, text, fontSize, fontFamily, fontWeight: own.fontWeight ?? type.fontWeight ?? design.fontWeight,
      italic: own.italic ?? type.italic ?? false, underline: own.underline ?? type.underline ?? false,
      lineHeight: own.lineHeight ?? type.lineHeight ?? design.lineHeight, letterSpacing: own.letterSpacing ?? type.letterSpacing ?? suited(tracking, fontFamily) * fontSize,
      textTransform: own.textTransform ?? type.textTransform ?? 'none', color: own.color ?? type.color ?? design.color,
      align: own.align ?? type.align ?? (isKeyPoints(item) ? 'left' : 'center'),
    }];
  });
}

/** The texts a panel can set: a slide without words yet shows how its title will look. */
const withWords = (item: Item, prayerLabel?: string): Item => slideTexts(item, prayerLabel).length ? item : { ...item, title: 'Title' };
export const settableTexts = (item: Item, prayerLabel?: string) => slideTexts(withWords(item, prayerLabel), prayerLabel);

const copy = (type: Typography = {}) => JSON.parse(JSON.stringify(type)) as Typography;
/** Without the texts that have nothing of their own left. */
function tidy(type: Typography) {
  for (const role of SLIDE_TEXTS) if (type[role] && !Object.keys(type[role]).length) delete type[role];
  return type;
}
const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
/** A change to one text, or to all of them, as the slide's new settings. */
export function changeLook(item: Item, target: SlideTextTarget, patch: Partial<TextLook>, prayerLabel?: string): Typography {
  const next = copy(item.typography), { fontSize, ...look } = patch;
  if (target === 'all') {
    for (const key of Object.keys(look) as (keyof typeof look)[]) for (const role of SLIDE_TEXTS) delete next[role]?.[key];
    Object.assign(next, look);
    if (fontSize) resizeAll(withWords(item, prayerLabel), next, fontSize, prayerLabel);
  } else next[target] = { ...next[target], ...patch };
  // A Lumen from before the font library knows one weight, the title's.
  if (look.fontWeight && (target === 'all' || target === 'title')) next.weight = look.fontWeight;
  if (look.align) next.lineUp = true;
  return tidy(next);
}
/** The old step that comes closest to a scale, for a Lumen that knows nothing else. */
export const nearestStep = (scale: number, sizes = STEPS) => (Object.keys(sizes) as Step[])
  .reduce((best, step) => Math.abs(sizes[step] - sizes.lg * scale) < Math.abs(sizes[best] - sizes.lg * scale) ? step : best);
/** Gives the largest text this size. The others keep their proportion to it. */
function resizeAll(item: Item, next: Typography, size: number, prayerLabel?: string) {
  const before = slideTexts(item, prayerLabel), sizes = steps(item), factor = size / Math.max(...before.map(text => text.fontSize));
  next.scale = round((next.scale ?? sizes[next.size ?? 'lg'] / sizes.lg) * factor, 4);
  next.size = nearestStep(next.scale, sizes);
  for (const role of SLIDE_TEXTS) delete next[role]?.fontSize;
  const after = slideTexts({ ...item, typography: next }, prayerLabel);
  before.forEach(({ role, fontSize }, index) => {
    if (Math.abs(after[index].fontSize - fontSize * factor) > .1) next[role] = { ...next[role], fontSize: round(fontSize * factor, 1) };
  });
}

/** Takes back what somebody set, for one text or for all of them. */
export function resetLook(item: Item, target: SlideTextTarget): Typography {
  if (target === 'all') return {};
  const next = copy(item.typography);
  delete next[target];
  return next;
}

/** A setting as the panel shows it: null where the chosen texts differ. */
export type LookValues = { [Key in keyof TextLook]-?: Required<TextLook>[Key] | null };
const LOOK_KEYS = ['fontFamily', 'fontWeight', 'italic', 'underline', 'lineHeight', 'letterSpacing', 'textTransform', 'color', 'align'] as const;
export function lookValues(texts: SlideText[]): LookValues {
  const [first] = texts, values: Partial<Record<keyof TextLook, unknown>> = { fontSize: Math.max(...texts.map(text => text.fontSize)) };
  for (const key of LOOK_KEYS) values[key] = texts.every(text => text[key] === first[key]) ? first[key] : null;
  return values as LookValues;
}
/** Whether somebody set this, for the slide or for one of its texts. */
export const isSet = (type: Typography | undefined, key: keyof TextLook) => SLIDE_TEXTS.some(role => type?.[role]?.[key] !== undefined)
  || (key === 'fontSize' ? type?.scale : type?.[key]) !== undefined;

/** Whether somebody aligned this slide. Notes start on the left by themselves. */
const isAligned = ({ type, typography }: Item) => !!typography?.lineUp && !(type === 'notes' && typography.align === 'left');
/** The look a new slide takes over from the ones before it, when somebody gave them one. Sizes of
 * single texts stay behind: they suit the words of that slide. */
export function carriedLook(slides: Item[]): Typography | undefined {
  const last = [...slides].reverse().find(item => hasWords(item.type));
  if (!last || !hasOwnLook(last.typography) && !isAligned(last)) return undefined;
  const look = copy(last.typography);
  for (const role of SLIDE_TEXTS) delete look[role]?.fontSize;
  return tidy(look);
}
/** Gives every slide with words the same look. */
export function shareLook(slides: Item[], look: Typography = {}) {
  for (const item of slides) if (hasWords(item.type)) item.typography = copy(look);
}

/** Everything about a slide's text that has to be loaded before it can be shown. */
export function slideFonts(item: Item) {
  const type = item.typography;
  if (![type, ...SLIDE_TEXTS.map(role => type?.[role])].some(look => look?.fontFamily || look?.italic)) return [];
  return slideTexts(item, '1').map(text => ({ id: text.fontFamily, weight: text.fontWeight, italic: text.italic }));
}
