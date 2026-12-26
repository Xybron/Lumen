// Social card designs that look made by hand: Paper Cut, Stained Glass, Front
// Page and Botanical.
import { ICONS as I, alpha, escapeHTML as esc, grain, mix, noise } from './social-art.js';
import { branch, glassField, hills, lancet, paperCloud, paperSun, roseWindow, scene, stars, sunrisePhoto } from './creative-scenery.js';
import { churchLogo, crest, dots, frame, named, one, verses } from './social-layout.js';
import { richText as rich } from './social-text.js';
import { FONT_STACKS as F } from './render-fonts.js';

const M = F.montserrat, SERIF = F.serif, NEWS = F.news;
const accentLine = d => esc([d.parts.accent, d.parts.tail].filter(Boolean).join(' '));
const go = (d, cls = 'go') => `<span class="${cls}">${d.advance} ${I.arrow}</span>`;

// ---- Paper Cut: layered card ---------------------------------------------------
export const papercut = {
  fonts: ['futura', 'montserrat'],
  // Where the hills start on each kind of card, as a share of its height.
  ground: (d, kind) => kind === 'cover' ? (d.story ? .62 : d.square ? .7 : .66) : d.story ? .76 : d.square ? .85 : .82,
  css: d => { const c = d.c, room = kind => Math.round(d.height * (1 - papercut.ground(d, kind))), lift = `0 1px 0 ${alpha('#ffffff', c.dark ? .25 : .7)},0 9px 14px rgba(${c.shade},.3)`; return `.sheet{background:linear-gradient(180deg,${c.sky[0]},${c.sky[1]} 78%);color:${c.ink}}
.pc{font-family:${F.futura};font-weight:700;text-transform:uppercase;letter-spacing:-.015em;overflow-wrap:break-word;text-shadow:${lift}}.sheet em{font-style:normal;color:${c.pop}}
.bottom{margin:0;display:flex;align-items:flex-end;justify-content:space-between;gap:28px;color:${c.onHill};font:600 25px/1.35 ${M}}.sheet[data-kind=cover] .bottom{height:${room('cover') - (d.story ? 290 : 62)}px}.sheet:not([data-kind=cover]) .bottom{height:${room('key') - (d.story ? 290 : 54)}px}.bottom b{display:block;font:800 34px/1.2 ${M}}.bottom>div,.bottom>span:first-child{min-width:0}.cut{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.go{display:flex;align-items:center;gap:12px;flex:none;font-weight:800}.go svg{width:34px;height:34px}
.pc-church{display:inline-flex;align-items:center;gap:16px;font:800 25px/1.2 ${M}}.pc-church span{max-width:580px;text-wrap:balance}.pc-church i{width:52px;height:52px;border-radius:50%;display:grid;place-items:center;background:${c.pop};color:${c.sky[0]};box-shadow:0 8px 12px rgba(${c.shade},.24)}.pc-church i svg{width:26px;height:26px}.pc-church img{height:56px;max-width:190px;object-fit:contain}
.pc-l1{font-size:128px;line-height:1;margin-top:34px}.pc-l2{font-size:240px;line-height:.98;color:${c.pop}}.pc-hook{margin-top:20px;font:650 40px/1.3 ${M};letter-spacing:-.012em;max-width:860px;text-wrap:pretty}
.pc-sun{position:relative;width:200px;height:200px;margin:0 0 30px -10px}.pc-sun b{position:absolute;inset:0;display:grid;place-items:center;font:700 116px/1 ${F.futura};color:${c.onSun}}.pc-sun svg{width:100%;height:100%;overflow:visible}
.pc-kicker{font:800 25px/1.2 ${M}}.pc-h{font-size:98px;line-height:1.02;text-wrap:balance;margin-top:14px}.pc-line{margin-top:26px;font:550 37px/1.42 ${M};max-width:880px;text-wrap:pretty}
.pc-tags{display:flex;flex-wrap:wrap;gap:18px;margin-top:36px}.pc-tag{display:inline-flex;align-items:center;gap:14px;background:${c.card};color:${c.onCard};padding:19px 30px 19px 24px;border-radius:12px;font:800 30px/1 ${M};box-shadow:0 10px 16px rgba(${c.shade},.26)}.pc-tag svg{width:32px;height:32px;color:${c.tag}}
.pc-strips{display:grid;gap:20px;margin-top:40px}.pc-strips div{display:flex;align-items:center;gap:24px;background:${c.card};color:${c.onCard};border-radius:16px;padding:23px 30px;font:750 37px/1.2 ${M};letter-spacing:-.012em;box-shadow:0 12px 20px rgba(${c.shade},.24)}.pc-strips i{width:46px;height:46px;flex:none;border-radius:50%;background:${c.tag};color:${c.card};display:grid;place-items:center}.pc-strips i svg{width:26px;height:26px}
.pc-cta{display:flex;align-items:center;gap:24px;margin-top:26px;padding:24px 34px 24px 26px;border-radius:16px;background:${c.pop};color:${c.onPop};box-shadow:0 14px 22px rgba(${c.shade},.3)}.pc-cta>svg{width:58px;height:58px;flex:none}.pc-cta b{display:block;font:800 36px/1.12 ${M};letter-spacing:-.018em}.pc-cta small{display:block;margin-top:5px;font:600 23px/1.3 ${M};opacity:.86}
.pc-verses .vs{gap:14px;margin-top:34px}.pc-verses .vs>div{gap:22px;align-items:center;background:${c.card};color:${c.onCard};border-radius:16px;padding:18px 28px;box-shadow:0 10px 16px rgba(${c.shade},.2)}.pc-verses .vs svg{width:40px;height:40px;flex:none;color:${c.tag}}.pc-verses .vs b{font:800 38px/1.14 ${M};letter-spacing:-.018em}.pc-verses .vs small{margin-top:5px;font:550 27px/1.34 ${M}}
.pc-verses .vs-many{gap:13px 16px}.pc-verses .vs-many>div{padding:15px 22px}.pc-verses .vs-many svg{display:none}.pc-verses .vs-many b{font-size:30px}
.vs-book,.vs-place{font-family:${F.futura};font-weight:700;text-transform:uppercase;letter-spacing:-.02em;text-shadow:${lift}}.vs-book{font-size:180px;line-height:1.02;margin-top:20px}.vs-place{font-size:450px;line-height:.94;color:${c.pop};margin-left:-12px}.vs-note{display:inline-block;margin-top:24px;background:${c.card};color:${c.onCard};border-radius:16px;padding:24px 32px;font:700 36px/1.34 ${M};box-shadow:0 12px 20px rgba(${c.shade},.24)}`; },
  sky(d, kind, u, seed) {
    const { c } = d, y = d.story ? 210 : 0;
    // Stars keep to the open sky and the edges; between words they would read as stray marks.
    const extra = c.stars ? stars(d.width, d.height * .5, 46, c.stars, seed, [.05, d.story ? .44 : .2, .92]) : '';
    const sun = kind === 'cover' ? (c.dark ? paperSun(u, d.width * .84, y + (d.square ? 118 : 168), d.square ? 96 : 128, c.sun) : paperSun(u, d.width * .8, y + (d.square ? 150 : 200), d.square ? 230 : 300, c.sun)) : kind === 'verse' ? paperSun(u, d.width * .5, d.height * .42, 420, c.dark ? c.hills.slice(0, 3) : c.sun) : `<defs>${paperSun(u, 0, 0, 0, [])}</defs>`;
    const clouds = c.cloud ? (kind === 'cover' ? paperCloud(u, d.width * .8, y + (d.square ? 110 : 190), 290, c.cloud) + paperCloud(u, -80, y + (d.square ? 6 : 24), 220, c.cloud) : paperCloud(u, d.width * .78, y + (d.square ? 14 : 44), d.square ? 200 : 250, c.cloud) + paperCloud(u, d.width * .62, y + (d.square ? 10 : 34), 130, c.cloud)) : '';
    return `${scene(d.width, d.height, `${extra}${sun}${kind === 'verse' ? '' : clouds}${hills(u, d.width, d.height, this.ground(d, kind), c.hills, seed, { waves: c.waves })}`)}${grain(.42, c.dark ? 'overlay' : 'multiply', .7)}`;
  },
  church: d => `<div class="pc-church">${d.logo ? `<img src="${d.logo}" alt="">` : `<i>${I.heart}</i>`}<span>${esc(d.church || 'Sunday message')}</span></div>`,
  foot: (d, last) => `${named(d, `<span class="cut">${esc(d.church || d.titleText)}</span>`)}${last ? d.credit : go(d)}`,
  cover(d, u) {
    return `${this.sky(d, 'cover', `${u}k`, d.c.seed)}${frame('', `
<div>${this.church(d)}</div>${d.parts.lead ? `<div class="pc pc-l1" data-fitw="60">${esc(d.parts.lead)}</div>` : ''}<div class="pc pc-l2" data-fitw="80">${accentLine(d)}</div>
${d.hook ? `<p class="pc-hook">${rich(d.hook)}</p>` : ''}`, `<div>${d.preacher ? `<b>${esc(d.preacher)}</b>` : ''}${dots([...d.scriptures, d.date?.long]) || 'Sunday message'}</div>${go(d)}`)}`;
  },
  key(d, i, u) {
    const k = d.keys[i];
    return `${this.sky(d, 'key', `${u}k`, d.c.seed + 11 + i * 4)}${frame('', `
<div class="pc-sun"><svg viewBox="0 0 200 200" aria-hidden="true">${paperSun(`${u}n`, 100, 100, 100, d.c.sun)}</svg><b>${i + 1}</b></div>
<div class="pc-kicker">Key ${i + 1} of ${d.keys.length}</div><div class="pc pc-h" data-fith="320">${rich(k.statement)}</div>
${k.line ? `<p class="pc-line">${esc(k.line)}</p>` : ''}${k.refs.length ? `<div class="pc-tags">${k.refs.map(ref => `<span class="pc-tag">${I.book}${esc(ref)}</span>`).join('')}</div>` : ''}`, this.foot(d, false))}`;
  },
  week(d, u) {
    return `${this.sky(d, 'key', `${u}k`, d.c.seed + 29)}${frame('', `
<div class="pc-kicker">This week</div><div class="pc pc-h" data-fith="300">${rich(d.week.statement)}</div>
<div class="pc-strips">${d.week.actions.map((action, n) => `<div style="transform:rotate(${[-.7, .6, -.4][n]}deg)"><i>${I.check}</i>${esc(action)}</div>`).join('')}</div>
${d.week.refs.length ? `<div style="margin-top:26px;font:700 27px/1.4 ${M}">${dots(d.week.refs)}</div>` : ''}
${d.cta.title ? `<div class="pc-cta">${I.play}<div style="min-width:0"><b>${esc(d.cta.title)}</b>${d.cta.detail ? `<small>${esc(d.cta.detail)}</small>` : ''}</div></div>` : ''}`, this.foot(d, d.last === 'week'))}`;
  },
  scriptures(d, u) {
    return `${this.sky(d, one(d) ? 'verse' : 'key', `${u}k`, d.c.seed + 41)}${frame('', `<div class="pc-verses">${one(d) ? `<div class="pc-kicker" style="font-size:31px">${esc(d.verses.plain)}</div>` : `<div class="pc pc-h" data-fith="210" style="font-size:86px;margin:0">${rich(d.verses.title)}</div>`}${verses(d, () => I.book)}</div>`, this.foot(d, true))}`;
  },
};

// ---- Stained Glass: jewel light in a dark church -------------------------------
export const glass = {
  fonts: ['didot', 'montserrat'],
  // The pointed window the words sit in: its sides, peak, spring line and foot.
  window: d => d.story ? { left: 74, right: 1006, peak: 180, spring: 620, foot: 1664 } : d.square ? { left: 74, right: 1006, peak: 34, spring: 330, foot: 1046 } : { left: 74, right: 1006, peak: 50, spring: 450, foot: 1300 },
  rose: d => d.story ? { y: 500, r: 270 } : d.square ? { y: 178, r: 142 } : { y: 300, r: 236 },
  css: d => { const c = d.c, w = glass.window(d), r = glass.rose(d); return `.sheet{background:${c.lead};color:${c.ink}}
.sg{font-family:${F.didot};font-weight:400;overflow-wrap:break-word}.sheet em{font-style:italic;color:${c.gold}}.sg-gold{color:${c.gold}}
.frame{text-align:center;padding:${w.peak + (w.spring - w.peak) * (d.square ? .72 : .76)}px 158px ${d.height - w.foot + 52}px}.sheet[data-kind=key] .frame{padding-top:${r.y + r.r + 36}px;padding-left:140px;padding-right:140px}
.sg-caps{font:700 21px/1.4 ${M};letter-spacing:.16em;text-transform:uppercase;text-wrap:balance}.sg-l1{font-style:italic;font-size:112px;line-height:1.04;margin-top:30px}.sg-l2{font-size:200px;line-height:1.02;text-transform:uppercase;letter-spacing:.01em;color:${c.gold};margin-top:4px}
.sg-rule{display:flex;align-items:center;justify-content:center;gap:20px;margin:30px 0;color:${c.gold}}.sg-rule i{width:110px;height:2px;background:currentColor}.sg-rule svg{width:30px;height:42px}.sg-rule .mark{height:88px;max-width:340px}
.sg-hook{font:500 40px/1.38 ${M};text-wrap:balance}.sg-by{font:700 27px/1.4 ${M}}.sg-by span{display:block;font-weight:500;color:${c.soft};font-size:24px}
.sg-num{position:absolute;z-index:12;left:0;right:0;text-align:center;top:${r.y - r.r * .4}px;height:${r.r * .8}px;line-height:${r.r * .76}px;font-family:${F.didot};font-size:${r.r * .56}px;color:${c.gold}}
.sg-h{font-size:104px;line-height:1.06;text-wrap:balance;margin-top:16px}.sg-line{margin-top:28px;font:500 38px/1.44 ${M};text-wrap:balance}.sg-refs{margin-top:32px;font-family:${F.didot};font-style:italic;font-size:46px;line-height:1.3;color:${c.gold}}
.sg-acts{margin-top:32px}.sg-acts div{padding:21px 0;border-top:1.5px solid ${alpha(c.gold, .42)};font:600 35px/1.28 ${M};text-wrap:balance}
.sg-cta{display:flex;align-items:center;justify-content:center;gap:22px;margin-top:14px;padding:26px 28px;border:2px solid ${c.gold};border-radius:12px;text-align:left}.sg-cta svg{width:52px;height:52px;flex:none;color:${c.gold}}.sg-cta b{display:block;font:700 32px/1.2 ${M}}.sg-cta small{display:block;margin-top:5px;font:500 23px/1.3 ${M};color:${c.soft}}
.sg-foot{display:flex;align-items:center;justify-content:center;gap:12px;color:${c.gold}}.sg-foot svg{width:30px;height:30px}.sg-foot .credit svg{width:1.1em;height:1.1em}.sg-foot .credit{color:${c.ink};letter-spacing:0;text-transform:none;font-weight:500}
.sg-verses .vs{gap:0;margin-top:30px}.sg-verses .vs>div{justify-content:center;padding:15px 0;border-top:1.5px solid ${alpha(c.gold, .42)}}.sg-verses .vs-few>div>span:last-child{flex:none;max-width:100%}.sg-verses .vs b{font:400 50px/1.14 ${F.didot}}.sg-verses .vs small{margin-top:6px;font:500 27px/1.38 ${M};color:${c.soft}}
.sg-verses .vs-many{column-gap:34px}.sg-verses .vs-many>div{padding:13px 0}.sg-verses .vs-many b{font-size:33px}
.vs-book{font-family:${F.didot};font-style:italic;font-size:128px;line-height:1.1;margin-top:22px}.vs-place{font-family:${F.didot};font-size:330px;line-height:1;color:${c.gold}}.vs-note{margin-top:24px;padding-top:26px;border-top:2px solid ${c.gold};font:500 36px/1.42 ${M}}`; },
  cross: '<svg viewBox="0 0 30 42" fill="currentColor" aria-hidden="true"><path d="M12 0H18V11H30V17H18V42H12V17H0V11H12Z"/></svg>',
  field: (d, cx, cy, seed, body = '') => `${scene(d.width, d.height, `<defs><radialGradient id="g${seed}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${d.height * .72}"><stop offset="0" stop-color="#fff" stop-opacity=".34"/><stop offset=".5" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#000" stop-opacity=".52"/></radialGradient></defs>${glassField(d.width, d.height, cx, cy, d.c.glass, d.c.lead, seed, { inner: 90, step: 128, line: 9 })}<rect width="${d.width}" height="${d.height}" fill="url(#g${seed})"/>${body}`)}${grain(.26, 'overlay')}`,
  arch(d, seed, rosette) {
    const w = this.window(d), { c } = d, mid = d.width / 2, y = w.peak + (w.spring - w.peak) * .44, path = lancet(w.left, w.right, w.peak, w.spring, w.foot), inner = lancet(w.left + 22, w.right - 22, w.peak + 30, w.spring, w.foot - 22);
    return this.field(d, mid, w.spring, seed, `<defs><linearGradient id="p${seed}" x2="0" y2="1"><stop offset="0" stop-color="${c.panel[0]}"/><stop offset="1" stop-color="${c.panel[1]}"/></linearGradient></defs><path d="${path}" fill="url(#p${seed})" stroke="${c.lead}" stroke-width="26"/><path d="${path}" fill="none" stroke="${c.gold}" stroke-width="5"/><path d="${inner}" fill="none" stroke="${c.gold}" stroke-width="2" opacity=".55"/>${rosette ? roseWindow(mid, y, d.square ? 62 : 96, c.glass, c.lead, { petals: 8, line: 4, core: c.gold }) : ''}`);
  },
  foot: (d, last) => `<div class="sg-foot sg-caps">${last ? d.credit : `${d.advance} ${I.arrow}`}</div>`,
  cover(d) {
    return `${this.arch(d, d.c.seed, true)}${frame('', `
<div class="sg-caps sg-gold">${esc(d.church || 'Sunday message')}</div>
${d.parts.lead ? `<div class="sg sg-l1" data-fitw="50">${esc(d.parts.lead)}</div>` : ''}<div class="sg sg-l2" data-fitw="70">${accentLine(d)}</div>
<div class="sg-rule"><i></i>${churchLogo(d, this.cross)}<i></i></div>${d.hook ? `<p class="sg-hook">${rich(d.hook)}</p>` : ''}`, d.preacher || d.scriptures.length || d.date ? `<div class="sg-by">${esc(d.preacher)}<span>${dots([...d.scriptures, d.date?.long])}</span></div>` : this.foot(d, false))}`;
  },
  key(d, i) {
    const k = d.keys[i], r = this.rose(d), { c } = d, mid = d.width / 2, low = d.height - (d.story ? 230 : 40), seed = d.c.seed + 3 + i * 5;
    return `${this.field(d, mid, r.y, seed, `<path d="M40 ${r.y}H1040V${low}H40Z" fill="${c.panel[1]}" stroke="${c.lead}" stroke-width="26"/><path d="M40 ${r.y}H1040V${low}H40Z" fill="none" stroke="${c.gold}" stroke-width="5"/><path d="M62 ${r.y + 22}H1018V${low - 22}H62Z" fill="none" stroke="${c.gold}" stroke-width="2" opacity=".5"/><circle cx="${mid}" cy="${r.y}" r="${r.r + 20}" fill="${c.lead}"/><circle cx="${mid}" cy="${r.y}" r="${r.r + 12}" fill="none" stroke="${c.gold}" stroke-width="5"/>${roseWindow(mid, r.y, r.r, [...c.glass.slice(i), ...c.glass.slice(0, i)], c.lead, { core: c.panel[1] })}`)}<div class="sg-num">${i + 1}</div>${frame('', `
<div class="sg-caps sg-gold">Key ${i + 1} of ${d.keys.length}</div><div class="sg sg-h" data-fith="330">${rich(k.statement)}</div>
${k.line ? `<p class="sg-line">${esc(k.line)}</p>` : ''}${k.refs.length ? `<div class="sg-refs">${dots(k.refs)}</div>` : ''}`, this.foot(d, false))}`;
  },
  week(d) {
    return `${this.arch(d, d.c.seed + 21, true)}${frame('', `
<div class="sg-caps sg-gold">This week</div><div class="sg sg-h" data-fith="240" style="font-size:80px">${rich(d.week.statement)}</div>
<div class="sg-acts">${d.week.actions.map(action => `<div>${esc(action)}</div>`).join('')}</div>
${d.week.refs.length ? `<div class="sg-refs" style="margin:0 0 20px;font-size:32px">${dots(d.week.refs)}</div>` : ''}
${d.cta.title ? `<div class="sg-cta">${I.play}<div style="min-width:0"><b>${esc(d.cta.title)}</b>${d.cta.detail ? `<small>${esc(d.cta.detail)}</small>` : ''}</div></div>` : ''}`, this.foot(d, d.last === 'week'))}`;
  },
  scriptures(d) {
    return `${this.arch(d, d.c.seed + 33, true)}${frame('', `<div class="sg-verses">${one(d) ? `<div class="sg-caps sg-gold">${esc(d.verses.plain)}</div>` : `<div class="sg" data-fith="190" style="font-size:78px;line-height:1.08">${rich(d.verses.title)}</div>`}${verses(d)}</div>`, this.foot(d, true))}`;
  },
};

// ---- Front Page: the Sunday paper ------------------------------------------------
export const frontpage = {
  fonts: ['montserrat'],
  css: ({ c, square }) => `.sheet{background:${c.paper};color:${c.ink}}.fp,.sheet em{font-family:${NEWS}}.sheet em{color:${c.pop}}
.fp-strip{display:flex;justify-content:space-between;gap:24px;padding-bottom:14px;border-bottom:2px solid ${c.ink};font:600 21px/1.2 ${M}}.fp-strip span{flex:none;white-space:nowrap}.fp-strip .cut{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.fp-mast{text-align:center;font:700 108px/1 ${NEWS};letter-spacing:-.035em}.fp-double{height:9px;border:solid ${c.ink};border-width:5px 0 2px;margin:16px 0 ${square ? 22 : 34}px}
.fp-h{font-family:${NEWS};font-weight:700;letter-spacing:-.04em;line-height:.92;overflow-wrap:break-word;text-wrap:balance}.fp-h em{font-style:inherit}.fp-l1{font-size:210px;text-transform:uppercase;line-height:.86}.fp-l2{font-size:300px;text-transform:uppercase;line-height:.88;color:${c.pop}}
.fp-deck{margin-top:22px;font:italic 400 46px/1.18 ${NEWS};text-wrap:balance;text-align:center}
.fp-cols{display:flex;gap:32px;margin-top:28px;padding-top:28px;border-top:2px solid ${c.ink}}.fp-photo{flex:1.25;min-width:0;height:${square ? 230 : 330}px;position:relative;overflow:hidden;border:2px solid ${c.ink}${c.photo ? `;background:${c.photo[0]}` : ''}}.fp-text{flex:1;min-width:0}.fp-text b{display:block;font:700 30px/1.14 ${NEWS}}.fp-text small{display:block;margin-top:6px;font:600 20px/1.35 ${M}}.fp-text p{margin-top:14px;font:400 27px/1.28 ${NEWS};display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${square ? 4 : 7};overflow:hidden}
.fp-foot{display:flex;align-items:center;justify-content:space-between;gap:26px;padding-top:18px;border-top:2px solid ${c.ink};font:600 22px/1.3 ${M}}.fp-foot>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fp-foot .go{display:flex;align-items:center;gap:10px;flex:none;font:italic 700 30px/1.1 ${NEWS}}.fp-foot .go svg{width:30px;height:30px}
.fp-label{align-self:flex-start;background:${c.ink};color:${c.paper};padding:13px 20px;font:700 23px/1 ${M}}.fp-body{display:flex;gap:40px;margin-top:36px;padding-top:34px;border-top:5px solid ${c.ink}}.fp-num{flex:none;font:700 330px/.74 ${NEWS};letter-spacing:-.06em;color:${c.pop};padding:0 40px 0 0;border-right:2px solid ${c.ink}}.fp-lead{font:400 47px/1.24 ${NEWS};text-wrap:pretty}
.fp-see{display:flex;align-items:center;gap:20px;margin-top:30px;padding:22px 0;border:solid ${c.ink};border-width:2px 0;font:700 40px/1.15 ${NEWS}}.fp-see svg{width:40px;height:40px;flex:none;color:${c.pop}}
.fp-three{display:flex;margin-top:40px;border-top:5px solid ${c.ink};padding-top:30px}.fp-three div{flex:1;min-width:0;padding:0 26px;border-left:2px solid ${c.ink};font:700 41px/1.12 ${NEWS};letter-spacing:-.012em}.fp-three div:first-child{padding-left:0;border-left:0}.fp-three div:last-child{padding-right:0}.fp-three span{display:block;font-size:104px;line-height:.86;color:${c.pop};margin-bottom:20px}
.fp-ad{display:flex;align-items:center;justify-content:center;gap:28px;margin-top:44px;padding:32px 30px;border:5px solid ${c.ink};outline:2px solid ${c.ink};outline-offset:-15px}.fp-ad svg{width:66px;height:66px;flex:none}.fp-ad b{display:block;font:700 48px/1.04 ${NEWS};letter-spacing:-.02em}.fp-ad small{display:block;margin-top:7px;font:600 23px/1.3 ${M}}
.fp-verses .vs{gap:0;margin-top:34px;border-top:5px solid ${c.ink}}.fp-verses .vs>div{gap:26px;align-items:center;padding:20px 0;border-bottom:2px solid ${c.ink}}.fp-verses .vs i{width:36px;height:36px;flex:none;border:4px solid ${c.ink}}.fp-verses .vs b{font:700 53px/1.05 ${NEWS};letter-spacing:-.02em}.fp-verses .vs small{margin-top:7px;font:italic 400 33px/1.24 ${NEWS}}
.fp-verses .vs-many{column-gap:44px}.fp-verses .vs-many>div{padding:15px 0;gap:18px}.fp-verses .vs-many i{width:26px;height:26px;border-width:3px}.fp-verses .vs-many b{font-size:36px}
.vs-one{margin-top:34px;border-top:5px solid ${c.ink};padding-top:24px}.vs-book{font:700 230px/.94 ${NEWS};letter-spacing:-.05em}.vs-place{font:700 540px/.84 ${NEWS};letter-spacing:-.07em;color:${c.pop};margin-left:-14px}.vs-note{margin-top:40px;padding-top:24px;border-top:2px solid ${c.ink};font:italic 400 50px/1.2 ${NEWS}}
.sheet:after{content:'';position:absolute;inset:0;background-image:${noise(.6, .8)};opacity:${c.grain};mix-blend-mode:${c.blend};pointer-events:none;z-index:30}`,
  strip: (d, left, page) => `<div class="fp-strip"><span class="cut">${esc(left)}</span><span>${esc(d.date?.long || 'Sunday')}</span><span>Page ${page}</span></div>`,
  foot: (d, page, last) => `<div class="fp-foot">${named(d, `<span>${esc(page === 1 ? 'Sunday message' : d.church || 'Sermon notes')}</span>`)}${last ? d.credit : `<span class="go">Continued on page ${page + 1} ${I.arrow}</span>`}</div>`,
  cover(d) {
    const beside = `${d.preacher ? `<b>By ${esc(d.preacher)}</b>` : ''}${d.scriptures.length ? `<small>${dots(d.scriptures)}</small>` : ''}${d.summary ? `<p${d.preacher || d.scriptures.length ? '' : ' style="margin-top:0"'}>${esc(d.summary)}</p>` : ''}`;
    return frame(`${this.strip(d, 'Sunday edition', 1)}<div class="fp-mast" data-fitw="40" style="margin-top:16px">${esc(d.church || 'The Sunday Message')}</div><div class="fp-double"></div>`, `
${d.parts.lead ? `<div class="fp-h fp-l1" data-fitw="70">${esc(d.parts.lead)}</div>` : ''}<div class="fp-h fp-l2" data-fitw="80">${accentLine(d)}</div>
${d.hook ? `<p class="fp-deck">${rich(d.hook)}</p>` : ''}
<div class="fp-cols"><div class="fp-photo">${scene(500, 330, sunrisePhoto(500, 330, d.c.photo?.[1] ?? d.c.ink, 10)).replace('preserveAspectRatio="none"', 'preserveAspectRatio="xMidYMid slice"')}</div>${beside ? `<div class="fp-text">${beside}</div>` : ''}</div>`, this.foot(d, 1, false));
  },
  key(d, i) {
    const k = d.keys[i];
    return frame(this.strip(d, d.titleText, i + 2), `
<span class="fp-label">Key ${i + 1} of ${d.keys.length}</span><div class="fp-h" data-fith="420" style="font-size:150px;margin-top:30px">${rich(k.statement)}</div>
<div class="fp-body"><div class="fp-num">${i + 1}</div><div style="flex:1;min-width:0">${k.line ? `<p class="fp-lead">${esc(k.line)}</p>` : ''}${k.refs.map((ref, n) => `<div class="fp-see"${n ? ' style="margin-top:0;border-top:0"' : ''}>${I.book}<span>${esc(ref)}</span></div>`).join('')}</div></div>`, this.foot(d, i + 2, false));
  },
  week(d) {
    return frame(this.strip(d, d.titleText, d.keys.length + 2), `
<span class="fp-label">This week</span><div class="fp-h" data-fith="360" style="font-size:138px;margin-top:30px">${rich(d.week.statement)}</div>
<div class="fp-three">${d.week.actions.map((action, n) => `<div><span>${n + 1}</span>${esc(action)}</div>`).join('')}</div>
${d.week.refs.length ? `<div class="fp-see" style="font-size:32px">${I.book}<span>${dots(d.week.refs)}</span></div>` : ''}
${d.cta.title ? `<div class="fp-ad">${I.play}<div style="min-width:0"><b>${esc(d.cta.title)}</b>${d.cta.detail ? `<small>${esc(d.cta.detail)}</small>` : ''}</div></div>` : ''}`, this.foot(d, d.keys.length + 2, d.last === 'week'));
  },
  scriptures(d) {
    return frame(this.strip(d, d.titleText, d.total), `<div class="fp-verses" style="display:flex;flex-direction:column">${one(d) ? `<span class="fp-label">${esc(d.verses.plain)}</span>` : `<div class="fp-h" data-fith="280" style="font-size:126px">${rich(d.verses.title)}</div>`}${verses(d, () => '<i></i>')}</div>`, this.foot(d, d.total, true));
  },
};

// ---- Botanical: soft leaves ----------------------------------------------------
export const botanical = {
  fonts: ['montserrat', 'serif'],
  css: ({ c }) => `.sheet{background:radial-gradient(ellipse 900px 1000px at 50% 42%,${c.light},${c.bg} 78%);color:${c.ink}}.sheet em{font-family:${SERIF};font-style:italic;font-weight:400;color:${c.pop};font-size:1.08em;line-height:.9}
.bo-center{text-align:center}.bo-caps{font:650 23px/1.4 ${M};letter-spacing:.14em;text-transform:uppercase;color:${c.soft};text-wrap:balance}.bo-l1{margin-top:34px;font:400 78px/1.1 ${M};letter-spacing:.16em;margin-right:-.16em;text-transform:uppercase}.bo-l2{font:italic 350 300px/.9 ${SERIF};letter-spacing:-.045em;color:${c.pop};padding:0 .05em .16em;margin:0 -10px}
.bo-hook{font:500 39px/1.42 ${M};letter-spacing:-.008em;max-width:800px;margin:0 auto;text-wrap:balance}.bo-hook em{font-weight:450}.bo-line{width:90px;height:2.5px;background:${c.pop};margin:34px auto 0}.bo-by{font:700 28px/1.4 ${M}}.bo-by span{display:block;font-weight:500;color:${c.soft};font-size:25px}
.bo-num{font:italic 300 300px/.8 ${SERIF};letter-spacing:-.05em;color:${c.pop};margin-left:-10px;padding-bottom:.08em}.bo-h{font:500 94px/1.08 ${M};letter-spacing:-.035em;overflow-wrap:break-word;text-wrap:balance;margin-top:18px}.bo-body{margin-top:28px;font:500 37px/1.46 ${M};max-width:800px;text-wrap:pretty}
.bo-refs{display:flex;flex-wrap:wrap;gap:16px;margin-top:36px}.bo-ref{display:inline-flex;align-items:center;gap:14px;padding:17px 28px 17px 22px;border-radius:999px;background:${c.pop};color:${c.light};font:650 29px/1 ${M}}.bo-ref svg{width:30px;height:30px}
.bo-foot{display:flex;align-items:center;justify-content:space-between;gap:26px;font:600 24px/1.2 ${M}}.bo-foot>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${c.soft}}.go{display:inline-flex;align-items:center;gap:12px;flex:none;font:700 24px/1 ${M}}.go svg{width:32px;height:32px}
.bo-acts{margin-top:38px}.bo-acts div{display:flex;align-items:center;gap:26px;padding:21px 0;border-top:2px solid ${alpha(c.ink, .16)};font:600 39px/1.22 ${M};letter-spacing:-.012em}.bo-leaf{width:44px;height:44px;flex:none;color:${c.pop}}
.bo-cta{display:flex;align-items:center;gap:24px;margin-top:14px;padding:20px 34px 20px 20px;border-radius:999px;background:${c.ink};color:${c.light}}.bo-cta .play{width:76px;height:76px;border-radius:50%;background:${c.light};color:${c.ink};display:grid;place-items:center;flex:none}.bo-cta .play svg{width:34px;height:34px;margin-left:4px}.bo-cta b{display:block;font:700 34px/1.15 ${M};letter-spacing:-.012em}.bo-cta small{display:block;margin-top:4px;font:500 23px/1.3 ${M};opacity:.8}
.bo-verses .vs{gap:0;margin-top:34px}.bo-verses .vs>div{gap:24px;align-items:center;padding:18px 0;border-top:2px solid ${alpha(c.ink, .16)}}.bo-verses .vs b{font:600 44px/1.14 ${M};letter-spacing:-.018em}.bo-verses .vs small{margin-top:7px;font:italic 400 34px/1.3 ${SERIF};color:${c.soft}}
.bo-verses .vs-many{column-gap:40px}.bo-verses .vs-many>div{padding:14px 0;gap:15px}.bo-verses .vs-many .bo-leaf{width:28px;height:28px}.bo-verses .vs-many b{font-size:31px}
.vs-one{text-align:center}.vs-book{font:400 84px/1.1 ${M};letter-spacing:.14em;margin-right:-.14em;text-transform:uppercase}.vs-place{font:italic 350 290px/1 ${SERIF};letter-spacing:-.05em;color:${c.pop};padding:0 .06em .08em}.vs-note{font:500 34px/1.42 ${M};text-wrap:balance}
.bo-wreath .frame{padding-left:210px;padding-right:210px;text-align:center}`,
  leaf: '<svg class="bo-leaf" viewBox="0 0 44 44" fill="currentColor" aria-hidden="true"><path d="M5 39C2 16 14 5 40 4 41 28 30 41 9 36L22 21 6 33Z"/></svg>',
  // Leaves gather in the corners and stay clear of the words.
  corner(d, x, y, angle, flip, scale) {
    const [a, b, c, e] = d.c.leaves, light = color => alpha(mix(color, '#ffffff', .5), .55), grow = (turn, length, options) => branch(x, y, angle + turn * flip, length * scale, { ...options, size: options.size * scale, bend: options.bend * flip });
    return grow(-38, 430, { leaf: 'round', color: c, count: 6, size: 1.75, bend: 22, opacity: .85, vein: light(c) }) + grow(40, 420, { leaf: 'round', color: a, count: 6, size: 1.6, bend: -26, opacity: .9, vein: light(a) }) + grow(-14, 470, { leaf: 'fern', color: e, count: 15, size: 1.15, bend: 26, opacity: .78 }) + grow(14, 450, { leaf: 'long', color: b, count: 8, size: 1.32, bend: -18, opacity: .94, vein: light(b) });
  },
  art(d, kind, seed) {
    const w = d.width, h = d.height, top = d.story ? 90 : -46, k = d.square ? .72 : 1;
    const body = kind === 'cover' ? this.corner(d, w + 46, top, 130, 1, .84 * k) + this.corner(d, -46, d.story ? h - 170 : h + 46, -50, 1, .84 * k) : this.corner(d, w + 46, top, 131 + seed * 3, seed % 2 ? -1 : 1, .9 * k);
    return `${scene(w, h, body)}${grain(d.c.dark ? .26 : .3, d.c.dark ? 'overlay' : 'multiply')}`;
  },
  wreath(d) {
    const [a, b, c] = d.c.leaves, x = d.width / 2, y = d.height * (d.story ? .47 : .46), r = d.square ? 400 : 440; let body = '';
    const arc = (from, to, options) => { let out = ''; const steps = 5; for (let i = 0; i < steps; i++) { const start = from + (to - from) * i / steps, turn = start * Math.PI / 180, forward = to > from ? 90 : -90; out += branch(x + Math.cos(turn) * r, y + Math.sin(turn) * r, start + forward, 2 * r * Math.sin(Math.abs(to - from) / steps * Math.PI / 360) * 1.16, { count: 5, bend: (to - from) / steps, ...options }); } return out; };
    body += arc(100, 252, { leaf: 'long', color: c, size: .72, opacity: .8 }) + arc(80, -72, { leaf: 'long', color: c, size: .72, opacity: .8 }) + arc(104, 246, { leaf: 'round', color: a, size: .78, opacity: .92 }) + arc(76, -66, { leaf: 'round', color: b, size: .78, opacity: .92 });
    return `${scene(d.width, d.height, body)}${grain(d.c.dark ? .26 : .3, d.c.dark ? 'overlay' : 'multiply')}`;
  },
  foot: (d, last) => `<div class="bo-foot">${named(d, `<span>${esc(d.church || d.titleText)}</span>`)}${last ? d.credit : go(d)}</div>`,
  cover(d) {
    return `${this.art(d, 'cover', 0)}${frame('', `<div class="bo-center">${crest(d)}<div class="bo-caps">${esc(d.church || 'Sunday message')}</div>
${d.parts.lead ? `<div class="bo-l1" data-fitw="34">${esc(d.parts.lead)}</div>` : ''}<div class="bo-l2" data-fitw="90">${accentLine(d)}</div>
${d.hook ? `<p class="bo-hook">${rich(d.hook)}</p>` : ''}${d.preacher || d.scriptures.length || d.date ? `<div class="bo-line"></div><div class="bo-by" style="margin-top:28px">${esc(d.preacher)}<span>${dots([...d.scriptures, d.date?.long])}</span></div>` : ''}</div>`, `<div style="display:flex;justify-content:flex-end">${go(d)}</div>`)}`;
  },
  key(d, i) {
    const k = d.keys[i];
    return `${this.art(d, 'key', i)}${frame('', `<div class="bo-num">${i + 1}</div><div class="bo-caps">Key ${i + 1} of ${d.keys.length}</div>
<div class="bo-h" data-fith="350">${rich(k.statement)}</div>${k.line ? `<p class="bo-body">${esc(k.line)}</p>` : ''}${k.refs.length ? `<div class="bo-refs">${k.refs.map(ref => `<span class="bo-ref">${I.book}${esc(ref)}</span>`).join('')}</div>` : ''}`, this.foot(d, false))}`;
  },
  week(d) {
    return `${this.art(d, 'key', 0)}${frame('', `<div class="bo-caps">This week</div><div class="bo-h" data-fith="300" style="max-width:800px">${rich(d.week.statement)}</div>
<div class="bo-acts">${d.week.actions.map(action => `<div>${this.leaf}${esc(action)}</div>`).join('')}</div>
${d.week.refs.length ? `<div style="padding:4px 0 24px;font:600 27px/1.45 ${M};color:${d.c.soft}">${dots(d.week.refs)}</div>` : ''}
${d.cta.title ? `<div class="bo-cta"><span class="play">${I.play}</span><div style="min-width:0"><b>${esc(d.cta.title)}</b>${d.cta.detail ? `<small>${esc(d.cta.detail)}</small>` : ''}</div></div>` : ''}`, this.foot(d, d.last === 'week'))}`;
  },
  scriptures(d) {
    if (one(d)) return `<div class="bo-wreath">${this.wreath(d)}${frame('', `<div class="bo-caps" style="margin-bottom:26px">${esc(d.verses.plain)}</div>${verses(d)}`, `<div style="display:flex;justify-content:center">${d.credit}</div>`)}</div>`;
    return `${this.art(d, 'key', 0)}${frame('', `<div class="bo-verses"><div class="bo-h" data-fith="230" style="font-size:86px;max-width:780px;margin:0">${rich(d.verses.title)}</div>${verses(d, () => this.leaf)}</div>`, this.foot(d, true))}`;
  },
};
