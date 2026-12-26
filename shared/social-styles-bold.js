// Social card designs built on colour and shape: Bento, Blocks, Groove and Cinema.
import { ICONS as I, alpha, escapeHTML as esc, grain, pictureLayer } from './social-art.js';
import { bands, blockWall, rays, ribbon, scene } from './creative-scenery.js';
import { crest, dots, frame, named, one, verses } from './social-layout.js';
import { referenceHTML as verse, richText as rich } from './social-text.js';
import { FONT_STACKS as F } from './render-fonts.js';

const M = F.montserrat, SERIF = F.serif;
const accentLine = d => esc([d.parts.accent, d.parts.tail].filter(Boolean).join(' '));

// ---- Bento: every fact on its own tile ---------------------------------------
export const bento = {
  fonts: ['montserrat', 'serif'],
  css: ({ c, square, story }) => `.sheet{background:${c.bg};color:${c.ink}}.frame{padding:${story ? '210px 44px 290px' : '44px'}}.top{margin-bottom:20px}.bottom{margin-top:20px}
.fit{flex:1 0 auto;margin:0;gap:20px}.sheet em{font-family:${SERIF};font-style:italic;font-weight:500;letter-spacing:-.01em;font-size:1.05em;line-height:.9}
.bt-row{display:flex;gap:20px;align-items:stretch}.bt-row>.bt{min-width:0}.bt{position:relative;border-radius:46px;padding:${square ? 34 : 42}px;background:${c.tile};overflow:hidden;display:flex;flex-direction:column}.bt.grow{flex:1 0 auto}.bt-row>.bt.wide{flex:1}
.bt.hero{background:${c.hero};color:${c.onHero}}.bt.hero em{color:${c.heroPop}}.bt.pop{background:${c.pop};color:${c.onPop}}.bt.tint{background:${c.tint};color:${c.onTint}}
.bt-label{font:700 21px/1.2 ${M};letter-spacing:.02em;opacity:.72}.bt-church{display:flex;align-items:center;gap:18px;font:700 28px/1.15 ${M};letter-spacing:-.01em}.bt-church i{width:54px;height:54px;border-radius:50%;flex:none;display:grid;place-items:center;background:${c.pop};color:${c.onPop}}.bt-church i svg{width:27px;height:27px}.bt-church img{height:54px;max-width:180px;object-fit:contain;flex:none}.bt-church span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-title{margin-top:auto;padding-top:60px}.bt-l1{font:700 104px/1 ${M};letter-spacing:-.04em}.bt-l2{font:italic 500 290px/.84 ${SERIF};letter-spacing:-.04em;color:${c.heroPop};margin-left:-10px;padding:0 .04em .1em 0}
.bt-circle{position:absolute;border-radius:50%;background:${c.heroPop};opacity:.13}
.bt-hook{font:650 37px/1.25 ${M};letter-spacing:-.015em;text-wrap:pretty}.bt-day{font:800 118px/.82 ${M};letter-spacing:-.06em}.bt-day+small{margin-top:16px;font:700 25px/1.2 ${M}}
.bt-avatar{width:78px;height:78px;border-radius:50%;display:grid;place-items:center;background:${c.hero};color:${c.onHero};font:800 26px/1 ${M}}.bt-name{margin-top:auto;padding-top:26px;font:800 31px/1.16 ${M};letter-spacing:-.02em}.bt-small{margin-top:10px;font:600 22px/1.35 ${M};opacity:.76}
.bt-num{font:800 210px/.78 ${M};letter-spacing:-.07em;margin-left:-8px}.bt-h{font:750 100px/1.02 ${M};letter-spacing:-.04em;overflow-wrap:break-word;text-wrap:balance}.bt-line{font:500 36px/1.42 ${M};letter-spacing:-.008em;text-wrap:pretty}
.bt-ref{display:flex;align-items:center;gap:16px;font:700 31px/1.15 ${M}}.bt-ref+.bt-ref{margin-top:18px}.bt-ref svg{width:38px;height:38px;flex:none}
.bt-act{flex:1;justify-content:space-between;gap:44px;font:700 32px/1.2 ${M};letter-spacing:-.015em}.bt-act i{width:62px;height:62px;border-radius:50%;display:grid;place-items:center;background:${c.hero};color:${c.heroPop}}.bt-act i svg{width:30px;height:30px}
.bt-cta{flex-direction:row;align-items:center;gap:26px;padding:28px 36px 28px 28px;border-radius:60px}.bt-cta .play{width:84px;height:84px;border-radius:50%;background:${c.onPop};color:${c.pop};display:grid;place-items:center;flex:none}.bt-cta .play svg{width:38px;height:38px;margin-left:5px}.bt-cta b{display:block;font:800 36px/1.1 ${M};letter-spacing:-.02em}.bt-cta small{display:block;margin-top:6px;font:600 23px/1.3 ${M};opacity:.78}.bt-cta .go{width:44px;height:44px;flex:none;margin-left:auto}
.bt-foot{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:0 14px;font:700 24px/1.2 ${M}}.bt-foot>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.7}.bt-foot .go{display:flex;align-items:center;gap:12px;flex:none}.bt-foot .go svg{width:32px;height:32px}.bt-dots{display:flex;gap:9px;opacity:1!important}.bt-dots i{width:13px;height:13px;border-radius:7px;background:${c.ink};opacity:.22}.bt-dots i.on{width:42px;opacity:1}
.bt-verses{flex:1 0 auto;display:flex}.bt-verses .vs{flex:1;gap:18px;grid-template-columns:repeat(2,minmax(0,1fr))}.bt-verses .vs>div{border-radius:38px;padding:30px 32px;background:${c.tile};align-items:center;gap:20px}.bt-verses .vs>div:nth-child(4n+2),.bt-verses .vs>div:nth-child(4n+3){background:${c.tint};color:${c.onTint}}.bt-verses .vs-few>div:last-child:nth-child(odd){grid-column:1/-1}.bt-verses .vs svg{width:42px;height:42px;flex:none;opacity:.85}.bt-verses .vs b{font:800 36px/1.12 ${M};letter-spacing:-.025em}.bt-verses .vs small{margin-top:10px;font:500 25px/1.36 ${M};opacity:.8}
.bt-verses .vs-many{gap:12px}.bt-verses .vs-many>div{border-radius:26px;padding:17px 24px;gap:0}.bt-verses .vs-many svg{display:none}.bt-verses .vs-many b{font-size:29px}
.vs-one{margin-top:auto;padding-top:50px}.vs-book{font:700 130px/1 ${M};letter-spacing:-.045em}.vs-place{font:italic 500 420px/.84 ${SERIF};letter-spacing:-.05em;color:${c.heroPop};margin-left:-12px;padding:0 .05em .1em 0}.sheet[data-kind=scriptures] .vs-note{margin-top:30px;font:600 38px/1.36 ${M}}`,
  church: d => `<div class="bt-church">${d.logo ? `<img src="${d.logo}" alt="">` : `<i>${I.heart}</i>`}<span>${esc(d.church || 'Sermon notes')}</span></div>`,
  foot: (d, on) => `<div class="bt-foot"><span class="bt-dots">${Array.from({ length: d.total }, (_, n) => `<i class="${n === on ? 'on' : ''}"></i>`).join('')}</span>${on === d.total - 1 ? d.credit : `<span class="go">${d.advance} ${I.arrow}</span>`}</div>`,
  cover(d) {
    const by = d.preacher || d.scriptures.length;
    return frame('', `<div class="bt-row"><div class="bt wide" style="justify-content:center">${this.church(d)}</div>${d.date ? `<div class="bt tint" style="padding:26px 40px;justify-content:center;font:700 28px/1.2 ${M}">${esc(d.date.long)}</div>` : ''}</div>
<div class="bt hero grow"><div class="bt-circle" style="width:620px;height:620px;right:-190px;top:-210px"></div><div class="bt-circle" style="width:300px;height:300px;right:-30px;top:-50px"></div><div class="bt-label">Sunday message</div>
  <div class="bt-title">${d.parts.lead ? `<div class="bt-l1" data-fitw="50">${esc(d.parts.lead)}</div>` : ''}<div class="bt-l2" data-fitw="80">${accentLine(d)}</div></div></div>
${d.hook || by ? `<div class="bt-row">${d.hook ? `<div class="bt pop wide" style="flex:1.55;justify-content:center"><p class="bt-hook">${rich(d.hook)}</p></div>` : ''}${by ? `<div class="bt wide">${d.initials ? `<span class="bt-avatar">${esc(d.initials)}</span>` : `<span style="width:60px;height:60px;display:grid">${I.book}</span>`}<div class="bt-name">${esc(d.preacher || d.scriptures[0])}</div>${d.preacher && d.scriptures.length ? `<div class="bt-small">${dots(d.scriptures)}</div>` : ''}</div>` : ''}</div>` : ''}`, this.foot(d, 0));
  },
  key(d, i) {
    const k = d.keys[i], tile = ['pop', 'tint', 'pop'][i];
    return frame('', `<div class="bt-row"><div class="bt ${tile}" style="padding:46px 56px 50px 50px"><span class="bt-num">${i + 1}</span></div><div class="bt wide" style="justify-content:space-between;gap:40px">${this.church(d)}<div><div class="bt-label">Key ${i + 1} of ${d.keys.length}</div><div class="bt-name" style="padding-top:8px;font-weight:700">${esc(d.titleText)}</div></div></div></div>
<div class="bt hero grow"><div class="bt-circle" style="width:560px;height:560px;${['right:-200px;top:-240px', 'left:-220px;top:-260px', 'right:-180px;top:-60px'][i]}"></div><div class="bt-h" data-fith="430" style="margin-top:auto;padding-top:60px">${rich(k.statement)}</div></div>
${k.line || k.refs.length ? `<div class="bt-row">${k.line ? `<div class="bt wide" style="flex:1.7;justify-content:center"><p class="bt-line">${esc(k.line)}</p></div>` : ''}${k.refs.length ? `<div class="bt ${tile === 'pop' ? 'tint' : 'pop'} wide" style="justify-content:center">${k.refs.map(ref => `<div class="bt-ref">${I.book}<span>${verse(ref)}</span></div>`).join('')}</div>` : ''}</div>` : ''}`, this.foot(d, i + 1));
  },
  week(d) {
    return frame('', `<div class="bt hero grow"><div class="bt-circle" style="width:640px;height:640px;right:-220px;bottom:-320px"></div>${this.church(d)}<div style="margin-top:auto;padding-top:60px"><div class="bt-label" style="margin-bottom:20px">This week</div><div class="bt-h" data-fith="330">${rich(d.week.statement)}</div></div></div>
<div class="bt-row">${d.week.actions.map((action, n) => `<div class="bt bt-act ${n === 1 ? 'tint' : ''}"><i>${I.check}</i><span>${esc(action)}</span></div>`).join('')}</div>
${d.week.refs.length ? `<div class="bt" style="padding:30px 40px;font:700 27px/1.4 ${M}">${dots(d.week.refs)}</div>` : ''}
${d.cta.title ? `<div class="bt pop bt-cta"><span class="play">${I.play}</span><div style="min-width:0"><b>${esc(d.cta.title)}</b>${d.cta.detail ? `<small>${esc(d.cta.detail)}</small>` : ''}</div><span class="go">${I.arrow}</span></div>` : ''}`, this.foot(d, d.keys.length + 1));
  },
  scriptures(d) {
    return frame('', one(d)
      ? `<div class="bt-row"><div class="bt wide">${this.church(d)}</div></div><div class="bt hero grow"><div class="bt-circle" style="width:760px;height:760px;right:-260px;top:-260px"></div><div class="bt-label" style="font-size:27px">${esc(d.verses.plain)}</div>${verses(d)}</div>`
      : `<div class="bt hero" style="padding-top:60px"><div class="bt-circle" style="width:520px;height:520px;right:-170px;top:-230px"></div><div class="bt-h" data-fith="230" style="font-size:88px">${rich(d.verses.title)}</div></div><div class="bt-verses">${verses(d, () => I.book)}</div>`, this.foot(d, d.total - 1));
  },
};

// ---- Blocks: a wall of flat shapes --------------------------------------------
export const blocks = {
  fonts: ['futura', 'montserrat'],
  css: d => { const c = d.c, wall = d.story ? 810 : d.square ? 270 : 540, strip = d.story ? 270 : d.square ? 90 : 135; return `.sheet{background:${c.paper};color:${c.ink}}
.sheet[data-kind=cover] .frame,.sheet[data-kind=key] .frame{padding-top:${wall + (d.square ? 34 : 46)}px}.sheet[data-kind=week]{background:${c.deep};color:${c.onDeep}}.sheet[data-kind=week] .frame{padding-bottom:${strip + 40}px}.sheet[data-kind=scriptures] .frame{padding-top:${d.story ? 330 : strip + 54}px}
.sheet em{font-style:normal;color:${c.pop}}.sheet[data-kind=week] em{color:${c.deepPop}}
.bk{font-family:${F.futura};font-weight:700;letter-spacing:-.025em;overflow-wrap:break-word}.bk-l1{font-size:128px;line-height:1}.bk-l2{font-size:270px;line-height:.94;color:${c.pop};margin-left:-8px;padding-bottom:8px}
.bk-hook{margin-top:26px;font:600 40px/1.3 ${M};letter-spacing:-.01em;text-wrap:pretty}.bk-foot{display:flex;align-items:center;justify-content:space-between;gap:30px;padding-top:26px;border-top:6px solid currentColor;font:700 25px/1.3 ${M}}.bk-foot>div,.bk-foot>span:first-child{min-width:0}.bk-foot b{display:block;font-weight:800;font-size:29px}.bk-foot .go{display:flex;align-items:center;gap:14px;flex:none}.bk-foot .go svg{width:36px;height:36px}.bk-foot .cut{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bk-num{position:absolute;display:grid;place-items:center;font-family:${F.futura};font-weight:700;line-height:1;letter-spacing:-.04em}
.bk-kicker{font:800 25px/1 ${M};letter-spacing:.02em}.bk-h{margin-top:24px;font-size:102px;line-height:1.02;text-wrap:balance}.bk-line{margin-top:28px;font:500 37px/1.42 ${M};max-width:900px;text-wrap:pretty}
.bk-refs{display:flex;flex-wrap:wrap;gap:14px;margin-top:34px}.bk-ref{display:inline-flex;align-items:center;gap:14px;background:${c.ink};color:${c.paper};padding:18px 26px;font:700 29px/1 ${M}}.bk-ref svg{width:32px;height:32px}
.bk-acts{margin-top:44px}.bk-acts div{display:flex;align-items:center;gap:28px;padding:22px 0;border-top:4px solid ${alpha(c.onDeep, .3)};font:700 41px/1.18 ${M};letter-spacing:-.015em}.bk-acts i{width:52px;height:52px;flex:none}
.bk-cta{display:flex;align-items:center;gap:28px;margin-top:14px;padding:30px 34px;background:${c.deepPop};color:${c.deep}}.bk-cta>svg{width:62px;height:62px;flex:none}.bk-cta b{display:block;font-family:${F.futura};font-size:43px;line-height:1.05;letter-spacing:-.02em}.bk-cta small{display:block;margin-top:8px;font:600 24px/1.3 ${M}}
.bk-verses .vs{gap:0;margin-top:40px}.bk-verses .vs>div{gap:28px;align-items:center;padding:20px 0;border-top:4px solid ${c.ink}}.bk-verses .vs i{width:46px;height:46px;flex:none}.bk-verses .vs b{font-family:${F.futura};font-weight:700;font-size:47px;line-height:1.08;letter-spacing:-.02em}.bk-verses .vs small{margin-top:8px;font:500 29px/1.36 ${M}}
.bk-verses .vs-many{column-gap:40px}.bk-verses .vs-many>div{padding:16px 0;gap:18px}.bk-verses .vs-many i{width:28px;height:28px}.bk-verses .vs-many b{font-size:31px}
.vs-book,.vs-place{font-family:${F.futura};font-weight:700;letter-spacing:-.03em}.vs-book{margin-top:30px;font-size:190px;line-height:1}.vs-place{font-size:480px;line-height:.9;color:${c.pop};margin-left:-14px}.vs-note{margin-top:34px;font:600 42px/1.34 ${M}}`; },
  shape: (color, n) => `<i style="background:${color};border-radius:${['0', '50%', '0 100% 0 0', '100% 0 0 0'][n % 4]}"></i>`,
  wall: (d, seed, skip) => { const rows = d.story ? 3 : d.square ? 1 : 2; return scene(d.width, d.height, blockWall(0, 0, 4, rows, 270, d.c.tiles, seed, skip)); },
  strip(d, top, seed) { const size = d.square ? 90 : 135, rows = d.story ? 2 : 1; return scene(d.width, d.height, blockWall(0, top ? 0 : d.height - size * rows, d.width / size, rows, size, d.c.tiles, seed)); },
  foot: (d, last) => `<div class="bk-foot">${named(d, `<span class="cut">${esc(d.church || 'Sermon notes')}</span>`)}${last ? d.credit : `<span class="go">${d.advance} ${I.arrow}</span>`}</div>`,
  cover(d) {
    return `${this.wall(d, d.c.seed)}${grain(.22, 'multiply')}${frame('', `
${d.parts.lead ? `<div class="bk bk-l1" data-fitw="60">${esc(d.parts.lead)}</div>` : ''}<div class="bk bk-l2" data-fitw="80">${accentLine(d)}</div>
${d.hook ? `<p class="bk-hook">${rich(d.hook)}</p>` : ''}`, `<div class="bk-foot">${named(d, `<div>${d.preacher ? `<b>${esc(d.preacher)}</b>` : ''}<div class="cut">${dots([d.church || 'Sermon notes', d.date?.long])}</div></div>`)}<span class="go">${d.advance} ${I.arrow}</span></div>`)}`;
  },
  key(d, i) {
    const k = d.keys[i], big = !d.square, size = big ? 540 : 270, top = d.story ? 270 : 0, [bg, ink] = d.c.numbers[i], skip = big ? (d.story ? ['0,1', '1,1', '0,2', '1,2'] : ['0,0', '1,0', '0,1', '1,1']) : ['0,0'];
    return `${this.wall(d, d.c.seed + 7 + i * 5, skip)}<div class="bk-num" style="left:0;top:${top}px;width:${size}px;height:${size}px;background:${bg};color:${ink};font-size:${big ? 470 : 230}px">${i + 1}</div>${grain(.22, 'multiply')}${frame('', `
<div class="bk-kicker">Key ${i + 1} of ${d.keys.length}</div><div class="bk bk-h" data-fith="320">${rich(k.statement)}</div>
${k.line ? `<p class="bk-line">${esc(k.line)}</p>` : ''}${k.refs.length ? `<div class="bk-refs">${k.refs.map(ref => `<span class="bk-ref">${I.book}${esc(ref)}</span>`).join('')}</div>` : ''}`, this.foot(d, false))}`;
  },
  week(d) {
    return `${this.strip(d, false, d.c.seed + 3)}${grain(.16, 'overlay')}${frame('', `
<div class="bk-kicker">This week</div><div class="bk bk-h" data-fith="330" style="font-size:112px">${rich(d.week.statement)}</div>
<div class="bk-acts">${d.week.actions.map((action, n) => `<div>${this.shape(d.c.marks[n % d.c.marks.length], n)}${esc(action)}</div>`).join('')}</div>
${d.week.refs.length ? `<div style="font:600 27px/1.45 ${M};opacity:.85;padding:6px 0 26px">${dots(d.week.refs)}</div>` : ''}
${d.cta.title ? `<div class="bk-cta">${I.play}<div style="min-width:0"><b>${esc(d.cta.title)}</b>${d.cta.detail ? `<small>${esc(d.cta.detail)}</small>` : ''}</div></div>` : ''}`, this.foot(d, d.last === 'week'))}`;
  },
  scriptures(d) {
    return `${this.strip(d, true, d.c.seed + 11)}${grain(.22, 'multiply')}${frame('', `<div class="bk-verses">${one(d) ? `<div class="bk-kicker" style="font-size:30px">${esc(d.verses.plain)}</div>` : `<div class="bk" data-fith="230" style="font-size:96px;line-height:1.02">${rich(d.verses.title)}</div>`}
${verses(d, n => this.shape(d.c.tiles[n % (d.c.tiles.length - 1)], n))}</div>`, this.foot(d, true))}`;
  },
};

// ---- Groove: seventies stripes ------------------------------------------------
export const groove = {
  fonts: ['serif', 'montserrat'],
  // The rainbow arch: how wide it is, where it stands and how thick its bands are.
  arch: d => d.story ? { r: 540, y: d.height - 210, band: 60 } : d.square ? { r: 330, y: d.height - 34, band: 34 } : { r: 470, y: d.height - 52, band: 50 },
  css: d => { const c = d.c, a = groove.arch(d), corner = d.square ? 330 : d.story ? 640 : 520; return `.sheet{background:${c.bg};color:${c.ink}}
.gv{font-family:${SERIF};font-style:italic;font-weight:900;letter-spacing:-.045em;overflow-wrap:break-word}.sheet em{font-style:inherit;color:${c.pop}}
.gv-kicker{font:800 25px/1.2 ${M};letter-spacing:.01em;text-wrap:balance}.sheet[data-kind=cover] .frame{text-align:center;padding-bottom:${d.height - a.y + a.r + 22}px}.gv-l1{font-size:136px;line-height:.96;margin-top:16px}.gv-l2{font-size:320px;line-height:.86;color:${c.pop};padding:0 .04em .19em;margin:0 -14px}
.gv-hook{font:600 38px/1.32 ${M};letter-spacing:-.01em;text-wrap:balance}.gv-by{margin-top:26px;font:800 27px/1.35 ${M}}.gv-by span{font-weight:600;opacity:.82}
.gv-core{position:absolute;left:0;right:0;z-index:12;text-align:center;font:800 27px/1.2 ${M};color:${c.onCore};display:flex;flex-direction:column;align-items:center}.gv-core b{font:italic 900 118px/.8 ${SERIF};letter-spacing:-.05em;margin-bottom:22px}.gv-core svg{width:74px;height:74px}
.sheet[data-kind=key] .frame{padding-top:${corner - (d.square ? 70 : 60)}px}.gv-num{position:absolute;z-index:12;right:${d.square ? 34 : 52}px;top:${d.story ? 210 : d.square ? 16 : 26}px;font:italic 900 ${d.square ? 170 : 260}px/1 ${SERIF};letter-spacing:-.05em;color:${c.onCore}}
.gv-h{font-size:128px;line-height:.98;text-wrap:balance;padding-bottom:.06em}.gv-line{margin-top:28px;font:500 38px/1.42 ${M};max-width:880px;text-wrap:pretty}.gv-refs{display:flex;flex-wrap:wrap;gap:14px;margin-top:36px}.gv-ref{display:inline-flex;align-items:center;gap:14px;border-radius:999px;background:${c.pop};color:${c.bg};padding:18px 30px 18px 24px;font:800 29px/1 ${M}}.gv-ref svg{width:32px;height:32px}
.gv-foot{display:flex;align-items:center;justify-content:space-between;gap:26px;font:700 24px/1.2 ${M}}.gv-foot>span:first-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.82}.gv-foot .go{display:flex;align-items:center;gap:12px;flex:none;font-weight:800}.gv-foot .go svg{width:34px;height:34px}
.sheet[data-kind=week] .frame,.gv-low .frame{padding-bottom:${d.story ? 462 : d.square ? 236 : 326}px}
.gv-acts{display:grid;gap:20px;margin-top:44px}.gv-acts div{display:flex;align-items:center;gap:26px;font:700 40px/1.2 ${M};letter-spacing:-.012em}.gv-acts i{width:58px;height:58px;flex:none;border-radius:50%;display:grid;place-items:center;font:italic 900 34px/1 ${SERIF};color:${c.onBand ?? c.onCore}}
.gv-cta{display:flex;align-items:center;gap:26px;margin-top:44px;padding:22px 36px 22px 22px;border-radius:999px;background:${c.ink};color:${c.bg}}.gv-cta .play{width:80px;height:80px;flex:none;border-radius:50%;display:grid;place-items:center;background:${c.pop};color:${c.bg}}.gv-cta .play svg{width:36px;height:36px;margin-left:5px}.gv-cta b{display:block;font:800 35px/1.12 ${M};letter-spacing:-.015em}.gv-cta small{display:block;margin-top:5px;font:600 23px/1.3 ${M};opacity:.8}
.gv-verses .vs{gap:0;margin-top:38px}.gv-verses .vs>div{gap:26px;align-items:center;padding:17px 0}.gv-verses .vs i{width:34px;height:34px;flex:none;border-radius:50%}.gv-verses .vs b{font:italic 900 56px/1.04 ${SERIF};letter-spacing:-.03em}.gv-verses .vs small{margin-top:6px;font:500 29px/1.36 ${M}}
.gv-verses .vs-many{column-gap:34px}.gv-verses .vs-many>div{padding:12px 0;gap:16px}.gv-verses .vs-many i{width:22px;height:22px}.gv-verses .vs-many b{font-size:37px}
.vs-one{text-align:center}.vs-book{font:italic 900 170px/1 ${SERIF};letter-spacing:-.045em;margin-top:30px}.vs-place{font:italic 900 440px/.9 ${SERIF};letter-spacing:-.06em;color:${c.pop};padding:0 .06em .1em}.vs-note{margin-top:14px;font:600 40px/1.36 ${M};text-wrap:balance}`; },
  dot: (d, n) => `<i style="background:${d.c.bands[n % d.c.bands.length]}"></i>`,
  foot: (d, last) => `<div class="gv-foot">${named(d, `<span>${esc(d.church || d.titleText)}</span>`)}${last ? d.credit : `<span class="go">${d.advance} ${I.arrow}</span>`}</div>`,
  cover(d) {
    const { c } = d, a = this.arch(d), core = a.r - c.bands.length * a.band;
    const middle = d.date && /^\d/.test(d.date.day) ? `<b>${esc(d.date.day.split(' ')[0])}</b>${esc(d.date.month)}` : `<span style="margin-bottom:12px">${d.advance}</span>${I.arrow}`;
    return `${scene(d.width, d.height, `${rays(d.width / 2, a.y, d.height * 1.3, 22, c.ray, c.rayFade)}${bands(d.width / 2, a.y, a.r, a.band, c.bands, c.core)}`)}${grain(.34, c.blend)}<div class="gv-core" style="top:${a.y - core + (d.square ? 34 : 56)}px">${middle}</div>${frame('', `
${crest(d)}<div class="gv-kicker">${esc(d.church || 'Sunday message')}</div>
${d.parts.lead ? `<div class="gv gv-l1" data-fitw="60">${esc(d.parts.lead)}</div>` : ''}<div class="gv gv-l2" data-fitw="90">${accentLine(d)}</div>
${d.hook ? `<p class="gv-hook">${rich(d.hook)}</p>` : ''}${d.preacher || d.scriptures.length ? `<div class="gv-by">${esc(d.preacher)}${d.preacher && d.scriptures.length ? '<br>' : ''}<span>${dots(d.scriptures)}</span></div>` : ''}`, '')}`;
  },
  key(d, i) {
    const k = d.keys[i], { c } = d, r = d.square ? 430 : d.story ? 760 : 620, band = d.square ? 40 : 58, y = d.story ? 60 : 0;
    return `${scene(d.width, d.height, `${rays(d.width, y, d.height * 1.5, 30, c.ray, c.rayFade)}${bands(d.width, y, r, band, c.bands, c.core)}`)}${grain(.34, c.blend)}<div class="gv-num">${i + 1}</div>${frame('', `
<div class="gv-kicker">Key ${i + 1} of ${d.keys.length}</div><div class="gv gv-h" data-fith="390" style="margin-top:22px">${rich(k.statement)}</div>
${k.line ? `<p class="gv-line">${esc(k.line)}</p>` : ''}${k.refs.length ? `<div class="gv-refs">${k.refs.map(ref => `<span class="gv-ref">${I.book}${esc(ref)}</span>`).join('')}</div>` : ''}`, this.foot(d, false))}`;
  },
  wave: (d, y) => scene(d.width, d.height, ribbon(d.width, y, d.square ? 80 : 120, d.square ? 24 : 36, d.c.bands)),
  week(d) {
    return `${this.wave(d, d.height - (d.story ? 330 : d.square ? 120 : 190))}${grain(.34, d.c.blend)}${frame('', `
<div class="gv-kicker">This week</div><div class="gv gv-h" data-fith="300" style="margin-top:20px">${rich(d.week.statement)}</div>
<div class="gv-acts">${d.week.actions.map((action, n) => `<div><i style="background:${d.c.bands.at(-1 - n)}">${n + 1}</i>${esc(action)}</div>`).join('')}</div>
${d.week.refs.length ? `<div style="margin-top:34px;font:600 27px/1.45 ${M};opacity:.85">${dots(d.week.refs)}</div>` : ''}
${d.cta.title ? `<div class="gv-cta"><span class="play">${I.play}</span><div style="min-width:0"><b>${esc(d.cta.title)}</b>${d.cta.detail ? `<small>${esc(d.cta.detail)}</small>` : ''}</div></div>` : ''}`, this.foot(d, d.last === 'week'))}`;
  },
  scriptures(d) {
    const { c } = d;
    if (one(d)) return `${scene(d.width, d.height, `${rays(d.width / 2, d.height * .5, d.height, 28, c.ray, c.rayFade)}`)}${this.wave(d, d.height - (d.story ? 330 : d.square ? 120 : 190))}${grain(.34, c.blend)}<div class="gv-low">${frame('', `<div class="gv-kicker" style="text-align:center;font-size:31px">${esc(d.verses.plain)}</div>${verses(d)}`, this.foot(d, true))}</div>`;
    const r = d.square ? 340 : 400;
    return `${scene(d.width, d.height, `${rays(d.width, d.height, d.height * 1.5, 30, c.ray, c.rayFade)}${bands(d.width + 120, d.story ? 60 : d.square ? -150 : -140, r, 40, c.bands, c.core)}`)}${grain(.34, c.blend)}${frame('', `<div class="gv-verses"><div class="gv" data-fith="250" style="font-size:104px;line-height:.98;padding-bottom:.06em;max-width:800px">${rich(d.verses.title)}</div>${verses(d, n => this.dot(d, n))}</div>`, this.foot(d, true))}`;
  },
};

// ---- Cinema: a still from a film -----------------------------------------------
export const cinema = {
  fonts: ['montserrat', 'serif', 'condensed'],
  css: d => { const c = d.c, bar = d.story ? [230, 300] : d.square ? [84, 84] : [112, 112]; return `.sheet{background:${pictureLayer(d, `linear-gradient(180deg,${alpha(c.deep, .12)} 0%,${alpha(c.deep, .1)} 38%,${alpha(c.deep, .8)} 100%)`, c.deep)};color:#fff}.sheet[data-kind=key],.sheet[data-kind=week],.sheet[data-kind=scriptures]{background:${pictureLayer(d, `linear-gradient(180deg,${alpha(c.deep, .42)},${alpha(c.deep, .66)})`, c.deep)}}
.cn-bar{position:absolute;left:0;right:0;z-index:11;background:#050506;display:flex;align-items:center;justify-content:space-between;gap:30px;padding:0 64px;font:600 20px/1.2 ${M};letter-spacing:.2em;text-transform:uppercase;color:rgba(255,255,255,.82)}.cn-bar.a{top:0;height:${bar[0]}px;${d.story ? 'align-items:flex-end;padding-bottom:28px' : ''}}.cn-bar.b{bottom:0;height:${bar[1]}px;${d.story ? 'align-items:flex-start;padding-top:30px' : ''}}.cn-bar span{flex:none;white-space:nowrap}.cn-bar .cut{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}.cn-bar .credit{letter-spacing:0;text-transform:none;color:#fff}.cn-bar .go{display:flex;align-items:center;gap:14px;color:#fff}.cn-bar .go svg{width:32px;height:32px}
.frame{padding:${bar[0] + 48}px 72px ${bar[1] + 52}px}.sheet[data-kind=cover] .fit{margin:auto 0 0;text-align:center}
.cn-l1{font:500 58px/1.2 ${M};letter-spacing:.34em;margin-right:-.34em;text-transform:uppercase;text-shadow:0 2px 24px ${alpha(c.deep, .7)}}.cn-l2{margin-top:14px;font:800 236px/.94 ${M};letter-spacing:.01em;text-transform:uppercase;text-shadow:0 6px 60px ${alpha(c.deep, .6)}}
.cn-hook{margin:24px auto 0;max-width:860px;font:italic 400 47px/1.26 ${SERIF};text-wrap:balance}.cn-hook em{font-style:inherit;color:${c.pop}}
.cn-bill{margin-top:48px;font-family:${F.condensed};font-weight:800;font-size:33px;line-height:1.36;letter-spacing:.035em;text-transform:uppercase;color:rgba(255,255,255,.8);text-wrap:balance}.cn-bill small{white-space:nowrap;font-size:.6em;letter-spacing:.05em;opacity:.82;margin:0 .12em 0 .3em;vertical-align:.14em}
.cn-kicker{display:flex;align-items:center;gap:24px;font:700 23px/1 ${M};letter-spacing:.24em;text-transform:uppercase;color:${c.pop}}.cn-kicker:after{content:'';flex:1;height:2px;background:currentColor;opacity:.5}
.cn-h{margin-top:40px;font:300 116px/1.04 ${M};letter-spacing:-.035em;overflow-wrap:break-word;text-wrap:balance;text-shadow:0 2px 40px ${alpha(c.deep, .6)}}.cn-h em{font-style:normal;font-weight:800}
.cn-line{margin-top:34px;font:500 38px/1.45 ${M};color:rgba(255,255,255,.9);max-width:860px;text-wrap:pretty}
.cn-sub{text-align:center;font:700 39px/1.4 ${M};color:#ffe27a;text-shadow:0 0 6px #000,0 2px 10px #000}
.cn-scenes{margin-top:50px}.cn-scenes div{display:flex;align-items:baseline;gap:34px;padding:27px 0;border-top:1.5px solid rgba(255,255,255,.26)}.cn-scenes span{flex:none;width:152px;font:700 21px/1 ${M};letter-spacing:.18em;text-transform:uppercase;color:${c.pop}}.cn-scenes b{font:600 41px/1.2 ${M};letter-spacing:-.012em}
.cn-play{display:flex;align-items:center;gap:26px;margin-top:20px;padding:27px 34px;border-radius:14px;background:#fff;color:#0a0a0c}.cn-play>svg{width:52px;height:52px;flex:none}.cn-play b{display:block;font:800 37px/1.1 ${M};letter-spacing:-.02em}.cn-play small{display:block;margin-top:6px;font:600 23px/1.3 ${M};opacity:.66}
.cn-verses{text-align:center}.cn-verses .vs{gap:0;margin-top:44px}.cn-verses .vs>div{justify-content:center;padding:15px 0}.cn-verses .vs-few>div>span:last-child{flex:none;max-width:100%}.cn-verses .vs b{font:700 45px/1.15 ${M};letter-spacing:-.015em}.cn-verses .vs small{margin-top:8px;font:italic 400 34px/1.32 ${SERIF};color:rgba(255,255,255,.86)}
.cn-verses .vs-many{column-gap:30px}.cn-verses .vs-many>div{padding:13px 0}.cn-verses .vs-many b{font-size:32px;font-weight:650}
.vs-one{text-align:center}.vs-book{font:500 92px/1.1 ${M};letter-spacing:.3em;margin-right:-.3em;text-transform:uppercase;margin-top:46px}.vs-place{font:800 390px/.96 ${M};letter-spacing:-.05em;text-shadow:0 6px 80px ${alpha(c.deep, .6)}}.vs-note{margin:26px auto 0;max-width:840px;font:italic 400 50px/1.3 ${SERIF}}`; },
  bars: (d, right, on) => `<div class="cn-bar a">${named(d, `<span class="cut">${esc(d.church || 'Sunday message')}</span>`)}<span>${esc(right)}</span></div><div class="cn-bar b"><span class="cut">${on ? esc(d.titleText) : esc(d.date?.long || 'Sermon notes')}</span>${on === d.total - 1 ? d.credit : `<span class="go">${d.advance} ${I.arrow}</span>`}</div>`,
  cover(d) {
    const bill = [d.preacher && ['A message by', d.preacher], d.church && ['from', d.church], d.scriptures.length && ['based on', d.scriptures.join(' and ')]].filter(Boolean);
    return `${this.bars(d, d.church ? 'Sunday message' : '', 0)}${grain(.3, 'overlay')}${frame('', `
${d.parts.lead ? `<div class="cn-l1" data-fitw="30">${esc(d.parts.lead)}</div>` : ''}<div class="cn-l2" data-fitw="80">${accentLine(d)}</div>
${d.hook ? `<p class="cn-hook">${rich(d.hook)}</p>` : ''}${bill.length ? `<div class="cn-bill">${bill.map(([word, name]) => `<small>${word}</small> ${esc(name)}`).join(' ')}</div>` : ''}`, '')}`;
  },
  key(d, i) {
    const k = d.keys[i];
    return `${this.bars(d, `${i + 1} / ${d.keys.length}`, i + 1)}${grain(.3, 'overlay')}${frame('', `
<div class="cn-kicker">Key ${i + 1} of ${d.keys.length}</div><div class="cn-h" data-fith="440">${rich(k.statement)}</div>${k.line ? `<p class="cn-line">${esc(k.line)}</p>` : ''}`, k.refs.length ? `<div class="cn-sub">${dots(k.refs)}</div>` : '')}`;
  },
  week(d) {
    return `${this.bars(d, 'This week', d.keys.length + 1)}${grain(.3, 'overlay')}${frame('', `
<div class="cn-kicker">This week</div><div class="cn-h" data-fith="300">${rich(d.week.statement)}</div>
<div class="cn-scenes">${d.week.actions.map((action, n) => `<div><span>Scene ${n + 1}</span><b>${esc(action)}</b></div>`).join('')}</div>
${d.week.refs.length ? `<div style="padding:4px 0 26px;font:600 27px/1.45 ${M};opacity:.85">${dots(d.week.refs)}</div>` : ''}
${d.cta.title ? `<div class="cn-play">${I.play}<div style="min-width:0"><b>${esc(d.cta.title)}</b>${d.cta.detail ? `<small>${esc(d.cta.detail)}</small>` : ''}</div></div>` : ''}`, '')}`;
  },
  scriptures(d) {
    return `${this.bars(d, one(d) ? 'Scripture' : 'Scriptures', d.total - 1)}${grain(.3, 'overlay')}${frame('', `<div class="cn-verses">${one(d) ? `<div style="font:italic 400 44px/1.3 ${SERIF};color:${d.c.pop}">${esc(d.verses.plain)}</div>` : `<div class="cn-h" data-fith="230" style="margin:0;font-size:88px">${rich(d.verses.title)}</div>`}${verses(d)}</div>`, '')}`;
  },
};
