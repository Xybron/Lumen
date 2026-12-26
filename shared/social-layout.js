// What every Social card design shares: the flexible frame, page numbers and
// the references on the Scriptures page. Each style adds its own type and art.
import { escapeHTML as esc } from './social-art.js';
import { referenceHTML as verse } from './social-text.js';

export const frame = (top, fit, bottom) => `<div class="frame">${top ? `<div class="top">${top}</div>` : ''}<div class="body"><div class="fit">${fit}</div></div>${bottom ? `<div class="bottom">${bottom}</div>` : ''}</div>`;
export const two = n => String(n).padStart(2, '0');
/** Short facts on one line, "Genesis 1:26 · 20 Dec 2026", that only breaks between them. */
export const dots = parts => parts.filter(Boolean).map(part => `<span style="display:inline;white-space:nowrap;font:inherit;color:inherit">${esc(part)}</span>`).join(' · ');

const logo = (d, cls = '') => `<img class="mark${cls}" src="${d.logo}" alt="">`;
/** The church's logo, or `instead` when the set does not show one. */
export const churchLogo = (d, instead = '') => d.logo ? logo(d) : instead;
/** A label led by the church's logo. */
export const named = (d, label) => d.logo ? `<span class="named">${logo(d)}${label}</span>` : label;
/** The logo on a line of its own, above a centred name. */
export const crest = d => d.logo ? logo(d, ' crest') : '';
export const LOGO_CSS = `
.mark{flex:none;width:auto;height:56px;max-width:190px;object-fit:contain}.crest{display:block;height:96px;max-width:360px;margin:0 auto 24px}
.sheet .named{display:flex;align-items:center;gap:18px;flex:0 1 auto;min-width:0;overflow:visible!important}.named>.mark{margin:-18px 0;object-position:left center}.named>:last-child{min-width:0}.named>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`;

// One reference is set large, a column holds a few (with their notes when there
// is room) and many share two columns.
const COLUMN = { portrait: 8, square: 6, story: 12 }, NOTED = { portrait: 5, square: 4, story: 7 };
export const verseLayout = (items, shape) => ({ items, size: items.length === 1 ? 'one' : items.length > COLUMN[shape] ? 'many' : 'few', notes: items.length <= NOTED[shape] });
export const one = d => d.verses.size === 'one';
/** The references. `mark` draws what stands before each one in a list. */
export const verses = (d, mark = () => '') => one(d)
  ? d.verses.items.map(v => `<div class="vs-one"><div class="vs-book" data-fitw="50">${verse(v.book)}</div>${v.place ? `<div class="vs-place" data-fitw="90">${esc(v.place)}</div>` : ''}${v.note ? `<p class="vs-note">${esc(v.note)}</p>` : ''}</div>`).join('')
  : `<div class="vs vs-${d.verses.size}">${d.verses.items.map((v, n) => `<div>${mark(n)}<span><b>${verse(v.ref)}</b>${v.note && d.verses.notes ? `<small>${esc(v.note)}</small>` : ''}</span></div>`).join('')}</div>`;
export const VERSES_CSS = `
.vs{display:grid;gap:26px}.vs>div{display:flex;align-items:flex-start;gap:24px;min-width:0}.vs>div>span:last-child{flex:1;min-width:0}.vs b,.vs small{display:block}.vs small,.vs-note{text-wrap:pretty}
.vs-many{grid-template-columns:repeat(2,minmax(0,1fr));gap:20px 36px}`;
