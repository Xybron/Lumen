// The Social set: a short carousel for social media (a cover, one card per key
// point and This week) made from a creative set. Like the study set, one
// self-contained document serves the preview and the export. Every text is
// escaped where the card is written; the script inside only fits text to the
// card, aligns decoration and runs the preview.
import { LUMEN_MARK_PATH } from './brand.js';
import { ART_CSS } from './social-art.js';
import { FONT_STACKS, fontFaceCSS } from './render-fonts.js';
import { initials, plainText, referenceList, serviceDate, titleParts } from './social-text.js';
import { SOCIAL_STYLES } from './social-styles.js';

export const CREATIVE_THEMES = Object.freeze(Object.keys(SOCIAL_STYLES));
export const SOCIAL_SIZES = Object.freeze({ portrait: [1080, 1350], square: [1080, 1080], story: [1080, 1920] });
// Stories keep clear of the app's own controls at the top and bottom.
const PADDING = { portrait: '72px 84px 70px', square: '58px 80px 54px', story: '210px 84px 290px' };
const HEIGHT_ROOM = { portrait: 1, square: .78, story: 1.25 };

export function socialCardLabels(social) { return ['Cover', ...(social?.keys ?? []).map((_, index) => `Key ${index + 1}`), 'This week']; }
export function socialFontGroups(theme) { return (SOCIAL_STYLES[theme] ?? SOCIAL_STYLES.verdant).fonts; }
/** The post text: the caption, then the hashtags. */
export function socialCaption(social) {
  return [String(social?.caption ?? '').trim(), (social?.hashtags ?? []).join(' ')].filter(Boolean).join('\n\n');
}
const credit = `<span class="credit" role="img" aria-label="Created with Lumen"><span class="credit-prefix">Created with</span><svg class="credit-mark" viewBox="0 0 62 62" fill="currentColor" aria-hidden="true"><path d="${LUMEN_MARK_PATH}"/></svg><span class="credit-wordmark">lumen</span></span>`;

export function socialHTML(social, content, design, brand = { name: '' }, { preview = false, fonts = {} } = {}) {
  const shape = Object.hasOwn(SOCIAL_SIZES, design.socialShape) ? design.socialShape : 'portrait';
  const [width, height] = SOCIAL_SIZES[shape], style = SOCIAL_STYLES[design.theme] ?? SOCIAL_STYLES.verdant;
  // Only normalized local PNG data is accepted; a rendered card never fetches a logo.
  const logo = design.logo && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(brand.logo || '') ? brand.logo : '';
  const keys = social.keys.slice(0, 2).map(key => ({ statement: String(key.statement ?? ''), line: plainText(key.line), refs: key.refs.map(plainText).filter(Boolean).slice(0, 4) }));
  const title = social.title || content.title;
  const d = {
    width, height, shape, story: shape === 'story', square: shape === 'square', logo,
    church: plainText(brand.name), total: keys.length + 2, titleText: plainText(title), parts: titleParts(title),
    hook: String(social.hook ?? ''), preacher: plainText(content.preacher), initials: initials(content.preacher),
    scriptures: referenceList(content.mainScripture, 4), date: serviceDate(content.serviceDate), keys,
    week: { statement: String(social.week.statement ?? ''), actions: social.week.actions.map(plainText).filter(Boolean).slice(0, 3), refs: social.week.refs.map(plainText).filter(Boolean).slice(0, 6) },
    cta: { title: plainText(social.cta.title), detail: plainText(social.cta.detail) },
    advance: shape === 'story' ? 'Tap' : 'Swipe', credit,
  };
  const cards = [['cover', u => style.cover(d, u)], ...keys.map((_, index) => ['key', u => style.key(d, index, u)]), ['week', u => style.week(d, u)]];
  const sheets = cards.map(([kind, render], index) => `<article class="sheet ${shape} ${style.variant?.(kind) ?? ''}" data-kind="${kind}">${render(`c${index}`)}</article>`).join('');
  const data = JSON.stringify({ preview, width, height, room: HEIGHT_ROOM[shape] }).replace(/</g, '\\u003c');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${fontFaceCSS(fonts, style.fonts)}
*{box-sizing:border-box}html,body{margin:0;padding:0;background:transparent}body{width:${width}px}#pages{width:${width}px}
.sheet{position:relative;width:${width}px;height:${height}px;overflow:hidden;font-family:${FONT_STACKS.montserrat};-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision;break-after:page}
.frame{position:absolute;inset:0;z-index:10;display:flex;flex-direction:column;padding:${PADDING[shape]}}
.top,.bottom{flex:none;position:relative}.top{margin-bottom:28px}.bottom{margin-top:28px}
.body{flex:1;min-height:0;display:flex;flex-direction:column;position:relative}
.fit{flex:none;margin:auto 0;display:flex;flex-direction:column;width:100%;overflow-wrap:break-word}
h1,h2,h3,p{margin:0}svg{display:block}
.credit{display:inline-flex;align-items:center;gap:.4em;font-size:22px;line-height:1.2;white-space:nowrap}.credit-prefix{font-size:.8em;opacity:.8;margin-right:.2em}.credit-mark{width:1.1em;height:1.1em;flex:none}.credit-wordmark{font:600 1.35em/1 Arial,Helvetica,sans-serif;letter-spacing:-.07em}
#failure{color:#b33;padding:40px;font:20px Arial}
${ART_CSS}
${style.css(d)}
</style></head><body><div id="pages">${sheets}</div><script>
(()=>{window.recapReady=null;window.recapError=null;(${fitCards.toString()})(${data});})();
</script></body></html>`;
}

// Runs only inside the isolated preview or export document.
function fitCards(data) {
  const pages = document.getElementById('pages'), sheets = [...pages.children];
  const px = el => parseFloat(getComputedStyle(el).fontSize);
  // Fitting edits inline styles, so every refit starts from the card's own.
  const base = new Map();
  const edit = el => { if (el && !base.has(el)) base.set(el, el.getAttribute('style')); return el; };
  const restore = () => { for (const [el, style] of base) style === null ? el.removeAttribute('style') : el.setAttribute('style', style); };
  // One line that shrinks to the card's width; very long titles wrap between words.
  const fitWidth = el => {
    edit(el);
    const probe = el.querySelector('[data-probe]') ?? el, min = Number(el.dataset.fitw) || 40, wide = () => probe.scrollWidth > el.clientWidth + 1;
    let size = px(el);
    el.style.whiteSpace = 'nowrap';
    while (wide() && size > min) { size = Math.max(min, size * .94); el.style.fontSize = `${size}px`; }
    if (!wide()) return;
    el.style.whiteSpace = 'normal'; el.style.textWrap = 'balance';
    while (wide() && size > 24) { size *= .94; el.style.fontSize = `${size}px`; }
  };
  // A statement shrinks until it fits its height, and a long word fits the width.
  const fitHeight = (el, max) => {
    edit(el);
    const probe = el.querySelector('[data-probe]') ?? el;
    let size = px(el); const min = size * .48;
    el.style.overflowWrap = 'normal';
    const over = () => el.scrollHeight > max + 1 || probe.scrollWidth > el.clientWidth + 1;
    while (over() && size > min) { size *= .94; el.style.fontSize = `${size}px`; }
    el.style.overflowWrap = '';
  };
  const align = (sheet, zoom) => {
    const frame = sheet.getBoundingClientRect(), k = frame.height / data.height || 1;
    const ruled = sheet.querySelector('[data-ruled]'), rules = sheet.querySelector('[data-rules]');
    if (ruled && rules) {
      // Lined paper: put the rules under the main handwriting.
      const scale = ruled.closest('.fit') ? zoom : 1, pitch = 64 * scale, top = (ruled.getBoundingClientRect().top - frame.top) / k;
      rules.style.backgroundSize = `100% ${pitch}px`;
      rules.style.backgroundPosition = `0 ${(((top - 12 * scale) % pitch) + pitch) % pitch}px`;
    }
    const band = sheet.querySelector('[data-band]'), mark = band && document.getElementById(band.dataset.band);
    if (mark) { band.style.height = `${(mark.getBoundingClientRect().top - frame.top) / k + 34 * zoom}px`; band.style.setProperty('--fade', `${80 * zoom}px`); }
  };
  const fit = sheet => {
    for (const el of sheet.querySelectorAll('[data-fitw]')) fitWidth(el);
    for (const el of sheet.querySelectorAll('[data-fith]')) fitHeight(el, Number(el.dataset.fith) * data.room);
    const body = sheet.querySelector('.body'), box = edit(sheet.querySelector('.fit'));
    let zoom = 1;
    const over = () => box.getBoundingClientRect().height > body.getBoundingClientRect().height + 1;
    while (over() && zoom > .56) { zoom = Math.round((zoom - .03) * 100) / 100; box.style.zoom = String(zoom); }
    align(sheet, zoom);
    return !over();
  };
  async function start() {
    try {
      // Load every face the style declares before measuring any text.
      await Promise.all([...document.fonts].map(face => face.load().catch(() => {})));
      await document.fonts.ready;
      await Promise.all([...document.images].map(img => img.decode().catch(() => {})));
      const fitAll = () => { restore(); const overfull = []; sheets.forEach((sheet, index) => { if (!fit(sheet)) overfull.push(index); }); return overfull; };
      let overfull = fitAll();
      window.recapReady = { count: sheets.length, width: data.width, height: data.height, overfull };
      if (data.preview) {
        let selected = 0;
        const show = refit => {
          // Measure with every card laid out; the page shows only after the script.
          if (refit) { sheets.forEach(sheet => { sheet.style.display = 'block'; }); overfull = fitAll(); }
          sheets.forEach((sheet, index) => { sheet.style.display = index === selected ? 'block' : 'none'; });
          const scale = Math.min(innerWidth / data.width, innerHeight / data.height);
          Object.assign(pages.style, { transform: `scale(${scale})`, transformOrigin: 'top left', position: 'absolute', left: `${Math.max(0, (innerWidth - data.width * scale) / 2)}px`, top: `${Math.max(0, (innerHeight - data.height * scale) / 2)}px` });
          document.body.style.width = '100%'; document.body.style.overflow = 'hidden';
        };
        addEventListener('resize', () => show(false));
        addEventListener('message', event => {
          if (event.source !== parent || event.data?.type !== 'recap-page') return;
          selected = Math.max(0, Math.min(sheets.length - 1, Number(event.data.index) || 0)); show(true);
          parent.postMessage({ type: 'recap-page-ready', index: selected, overfull }, '*');
        });
        // A browser may not lay out a preview that loads off screen, so its first
        // measurements can be empty. Measure again whenever it comes into view.
        new IntersectionObserver(entries => {
          if (!entries.some(entry => entry.isIntersecting)) return;
          show(true); parent.postMessage({ type: 'recap-fit', overfull }, '*');
        }).observe(document.documentElement);
        show(false);
        parent.postMessage({ type: 'recap-ready', ...window.recapReady }, '*');
      }
    } catch (error) {
      window.recapError = error.message;
      const failure = document.createElement('div'); failure.id = 'failure'; failure.textContent = error.message; document.body.replaceChildren(failure);
      if (data.preview) parent.postMessage({ type: 'recap-error', message: error.message }, '*');
    }
  }
  start();
}
