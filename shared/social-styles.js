// The Social set's card designs. Each style lays its cards out in a flexible
// column, so any text length and every shape (portrait, square, story) fits:
// the document shrinks a card's content until it fits (see shared/social.js).
// Decoration is drawn on art layers behind the frame and never measured.
import { ICONS as I, alpha, cork, escapeHTML as esc, grain, noise, pen, pictureLayer, pushpin, roughCheckbox, roughCircle, spark, squiggles, sticker, tape } from './social-art.js';
import { churchLogo, frame, named, one, two, verses } from './social-layout.js';
import { hookLines, richText as rich } from './social-text.js';
import { FONT_STACKS as F } from './render-fonts.js';
import { bento, blocks, cinema, groove } from './social-styles-bold.js';
import { botanical, frontpage, glass, papercut } from './social-styles-crafted.js';

const M = F.montserrat, SERIF = F.serif, MONO = F.mono;
// ---- The original four: colour themes on one flexible layout --------------
function classic() {
  const ring = (size, x, y) => `<div class="cl-ring" style="width:${size}px;height:${size}px;left:${x}px;top:${y}px"></div>`;
  const bar = (d, index) => `<div class="cl-bar"><div class="cl-church">${d.logo ? `<img class="cl-logo" src="${d.logo}" alt="">` : `<span class="cl-mark">${I.heart}</span>`}<span>${esc(d.church || 'Sermon notes')}</span></div><div class="cl-progress">${Array.from({ length: d.total }, (_, k) => `<i class="${k === index ? 'on' : ''}"></i>`).join('')}</div></div>`;
  const foot = (d, last) => `<div class="cl-foot"><span>${esc(d.titleText)}</span>${last ? d.credit : `<span class="cl-swipe">${d.advance} ${I.arrow}</span>`}</div>`;
  return {
    fonts: ['montserrat', 'serif'],
    css: d => { const t = d.c; return `.sheet{--ink:${t.ink};--muted:${t.muted};--pop:${t.pop};--on-pop:${t.onPop};color:var(--ink);background:${d.picture ? pictureLayer(d, `linear-gradient(180deg,${alpha(t.deep, .3)},${alpha(t.deep, .34)} 45%,${alpha(t.deep, .78)})`, t.bg) : `radial-gradient(ellipse 950px 760px at -8% 104%,${t.glowA},transparent 62%),radial-gradient(ellipse 760px 640px at 108% -6%,${t.glowB},transparent 64%),repeating-linear-gradient(115deg,transparent 0 190px,${t.stripe} 190px 232px),linear-gradient(180deg,${t.bg},${t.deep})`}}
.sheet:after{content:'';position:absolute;inset:0;background-image:${noise()};opacity:${t.grain};mix-blend-mode:${t.blend};pointer-events:none;z-index:30}
.cl-ring{position:absolute;border-radius:50%;border:2px solid var(--pop);opacity:.16;pointer-events:none}
.cl-bar,.cl-foot{display:flex;align-items:center;justify-content:space-between;gap:28px}
.cl-church{display:flex;align-items:center;gap:16px;min-width:0;font:700 22px/1.1 ${M};letter-spacing:.2em;text-transform:uppercase}.cl-church span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cl-mark{width:46px;height:46px;border-radius:50%;background:var(--pop);color:var(--on-pop);display:grid;place-items:center;flex:none}.cl-mark svg{width:22px;height:22px}
.cl-logo{height:56px;max-width:200px;object-fit:contain;object-position:left center;flex:none}
.cl-progress{display:flex;gap:8px;flex:none}.cl-progress i{width:34px;height:6px;border-radius:3px;background:var(--ink);opacity:.2}.cl-progress i.on{background:var(--pop);opacity:1}
.cl-foot{font:600 22px/1.2 ${M};color:var(--muted)}.cl-foot>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.cl-foot .credit{color:var(--ink)}
.cl-swipe{display:flex;align-items:center;gap:12px;flex:none;font:800 22px/1 ${M};letter-spacing:.2em;text-transform:uppercase;color:var(--ink)}.cl-swipe svg{width:34px;height:34px;color:var(--pop)}
.fit{gap:34px}.story .fit{gap:46px}
.sheet em{font-family:${SERIF};font-style:italic;font-weight:500;color:var(--pop);letter-spacing:-.01em;font-size:1.06em;line-height:.9}
.cl-tagrow{display:flex;align-items:center;gap:22px;flex-wrap:wrap}.cl-pill{display:inline-flex;background:var(--pop);color:var(--on-pop);font:800 22px/1 ${M};letter-spacing:.22em;text-transform:uppercase;padding:15px 24px;border-radius:999px}.cl-date{font:700 22px/1 ${M};letter-spacing:.2em;text-transform:uppercase;color:var(--muted)}
.cl-title{display:flex;flex-direction:column;gap:6px}.cl-l1{font:900 128px/.92 ${M};letter-spacing:-.025em;text-transform:uppercase}.cl-l2{font:italic 500 290px/.86 ${SERIF};letter-spacing:-.035em;color:var(--pop);margin-left:-8px;padding-bottom:18px}
.cl-hook{font:600 50px/1.2 ${M};letter-spacing:-.012em;max-width:912px;text-wrap:balance}.cl-hook em{font-size:1.12em}
.cl-byline{display:flex;align-items:center;gap:22px;padding-top:34px;border-top:2px solid color-mix(in srgb,var(--ink) 16%,transparent)}
.cl-avatar{width:84px;height:84px;border-radius:50%;flex:none;display:grid;place-items:center;background:color-mix(in srgb,var(--pop) 18%,transparent);border:2.5px solid var(--pop);color:var(--pop);font:800 28px/1 ${M};letter-spacing:.04em}
.cl-byline b{display:block;font:800 34px/1.15 ${M}}.cl-byline small{display:block;margin-top:8px;font:600 23px/1.3 ${M};color:var(--muted)}
.cl-num{align-self:flex-start;font:900 270px/.8 ${M};letter-spacing:-.05em;color:transparent;background:linear-gradient(180deg,var(--pop) 18%,color-mix(in srgb,var(--pop) 0%,transparent) 102%);-webkit-background-clip:text;background-clip:text;margin:0 0 4px -8px;padding-right:12px}
.cl-kicker{font:800 24px/1 ${M};letter-spacing:.24em;text-transform:uppercase;color:var(--pop)}
.cl-h2{font:800 104px/1.02 ${M};letter-spacing:-.03em;text-wrap:balance;overflow-wrap:break-word}.cl-h2 em{font-size:1.1em}
.cl-line{font:500 40px/1.4 ${M};color:color-mix(in srgb,var(--ink) 86%,transparent);max-width:900px;text-wrap:pretty}
.cl-refs,.cl-chips{display:flex;flex-wrap:wrap;gap:16px}
.cl-ref{display:inline-flex;align-items:center;gap:14px;border:2.5px solid var(--pop);color:var(--pop);border-radius:999px;padding:16px 30px 16px 24px;font:700 30px/1 ${M}}.cl-ref svg{width:34px;height:34px}
.cl-checks{display:flex;flex-direction:column;gap:22px}.cl-check{display:flex;align-items:center;gap:24px;font:650 44px/1.15 ${M}}.cl-check i{width:54px;height:54px;flex:none;border-radius:14px;border:3px solid var(--pop)}
.cl-label{font:800 22px/1 ${M};letter-spacing:.22em;text-transform:uppercase;color:var(--muted)}
.cl-chip{display:inline-flex;align-items:center;gap:10px;background:color-mix(in srgb,var(--pop) 14%,transparent);border:1.5px solid color-mix(in srgb,var(--pop) 34%,transparent);border-radius:16px;padding:15px 22px;font:700 28px/1 ${M}}.cl-chip svg{width:26px;height:26px;color:var(--pop)}
.cl-divider{height:2px;background:color-mix(in srgb,var(--ink) 16%,transparent)}
.cl-cta{display:flex;align-items:center;gap:22px;padding:18px 30px 18px 18px;border-radius:999px;background:var(--pop);color:var(--on-pop)}.cl-cta .play{width:68px;height:68px;border-radius:50%;background:var(--on-pop);color:var(--pop);display:grid;place-items:center;flex:none}.cl-cta .play svg{width:28px;height:28px;margin-left:4px}.cl-cta div{flex:1;min-width:0}.cl-cta b{display:block;font:800 33px/1.1 ${M}}.cl-cta span{display:block;margin-top:6px;font:600 22px/1.25 ${M};opacity:.78}.cl-cta .go{width:42px;height:42px;flex:none}
.cl-verses .cl-h2{font-size:88px}.cl-verses.one .cl-h2{font-size:58px;letter-spacing:-.02em}
.vs{gap:0}.vs>div{padding:26px 0;border-top:2px solid color-mix(in srgb,var(--ink) 16%,transparent)}.vs svg{width:44px;height:44px;flex:none;color:var(--pop);margin-top:3px}.vs b{font:800 46px/1.12 ${M};letter-spacing:-.018em}.vs small{margin-top:10px;font:500 30px/1.36 ${M};color:color-mix(in srgb,var(--ink) 78%,transparent)}
.vs-many{column-gap:40px}.vs-many>div{padding:20px 0;gap:18px;align-items:center}.vs-many svg{width:32px;height:32px;margin:0}.vs-many b{font-size:33px}
.vs-book{font:800 130px/1 ${M};letter-spacing:-.035em}.vs-place{font:italic 500 400px/.86 ${SERIF};letter-spacing:-.045em;color:var(--pop);margin-left:-10px;padding:0 .06em .08em 0}.vs-note{margin-top:38px;padding-top:38px;border-top:2px solid color-mix(in srgb,var(--ink) 16%,transparent);font:500 42px/1.4 ${M}}`; },
    cover: d => `${ring(980, d.width - 520, d.height * .18)}${ring(620, d.width - 340, d.height * .18 + 180)}${frame(bar(d, 0), `
<div class="cl-tagrow"><span class="cl-pill">Sunday message</span>${d.date ? `<span class="cl-date">${esc(d.date.long)}</span>` : ''}</div>
<div class="cl-title">${d.parts.lead ? `<span class="cl-l1" data-fitw="56">${esc(d.parts.lead)}</span>` : ''}<span class="cl-l2" data-fitw="80">${esc([d.parts.accent, d.parts.tail].filter(Boolean).join(' '))}</span></div>
${d.hook ? `<p class="cl-hook">${rich(d.hook)}</p>` : ''}
${d.preacher || d.scriptures.length ? `<div class="cl-byline">${d.initials ? `<span class="cl-avatar">${esc(d.initials)}</span>` : ''}<div>${d.preacher ? `<b>${esc(d.preacher)}</b>` : ''}${d.scriptures.length ? `<small>${d.scriptures.map(esc).join(' · ')}</small>` : ''}</div></div>` : ''}`, foot(d, false))}`,
    key: (d, i) => { const k = d.keys[i]; return `${ring(760, d.width - 380, -220)}${frame(bar(d, i + 1), `
<div class="cl-num">${two(i + 1)}</div><div class="cl-kicker">Key ${i + 1} of ${d.keys.length}</div>
<h2 class="cl-h2" data-fith="460">${rich(k.statement)}</h2>${k.line ? `<p class="cl-line">${esc(k.line)}</p>` : ''}
${k.refs.length ? `<div class="cl-refs">${k.refs.map(ref => `<span class="cl-ref">${I.book}${esc(ref)}</span>`).join('')}</div>` : ''}`, foot(d, false))}`; },
    week: d => `${ring(900, -420, d.height - 520)}${frame(bar(d, d.keys.length + 1), `
<div class="cl-kicker">This week</div><h2 class="cl-h2" data-fith="330">${rich(d.week.statement)}</h2>
<div class="cl-checks">${d.week.actions.map(action => `<div class="cl-check"><i></i>${esc(action)}</div>`).join('')}</div>
${d.week.refs.length ? `<div class="cl-divider"></div><div class="cl-label">Scriptures from the message</div><div class="cl-chips">${d.week.refs.map(ref => `<span class="cl-chip">${I.book}${esc(ref)}</span>`).join('')}</div>` : ''}
${d.cta.title ? `<div class="cl-cta"><span class="play">${I.play}</span><div><b>${esc(d.cta.title)}</b>${d.cta.detail ? `<span>${esc(d.cta.detail)}</span>` : ''}</div><span class="go">${I.arrow}</span></div>` : ''}`, foot(d, d.last === 'week'))}`,
    scriptures: d => `${ring(900, d.width - 420, d.height - 700)}${frame(bar(d, d.total - 1), `<div class="cl-verses ${d.verses.size}" style="display:grid;gap:${one(d) ? 46 : 40}px"><h2 class="cl-h2" data-fith="230">${rich(d.verses.title)}</h2>
${verses(d, () => I.book)}</div>`, foot(d, true))}`,
  };
}

// ---- Pinboard: scrapbook collage -------------------------------------------
const pinboard = {
  fonts: ['montserrat', 'marker'],
  css: ({ c }) => `.sheet{background:linear-gradient(160deg,${c.a},${c.b});color:#151515}
.pb-note{position:relative;background:linear-gradient(140deg,#fff 0%,#f8f6f1 65%,#ebe6dc 100%);box-shadow:0 34px 60px rgba(${c.shade},.45),0 4px 10px rgba(${c.shade},.22);padding:92px 74px 64px}
.pb-note:after{content:'';position:absolute;inset:0;background-image:${noise(.5)};opacity:.12;mix-blend-mode:multiply;pointer-events:none}
.pb-head{display:flex;align-items:center;gap:10px;font:700 19px/1.2 ${M};letter-spacing:.14em;text-transform:uppercase;color:${c.text};padding-right:150px}.pb-head svg{width:22px;height:22px;flex:none}.pb-head .mark{height:48px;margin:-13px 4px -13px 0}
.pb-mk{font-family:${F.marker};font-weight:700;text-transform:uppercase;color:#141414;line-height:1;letter-spacing:.01em;overflow-wrap:break-word}
.pb-mk em{font-style:normal;background:linear-gradient(100deg,transparent 0 1%,rgba(${c.mark},.95) 2% 97%,transparent 98%) 0 92%/100% 60% no-repeat;padding:0 .06em;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.pb-chev{font:900 44px/1 ${M};letter-spacing:.04em;margin-top:34px}
.pb-kicker{font:800 24px/1.1 ${M};letter-spacing:.22em;text-transform:uppercase;color:${c.text}}
.pb-line{margin-top:34px;font:500 37px/1.45 ${M};color:#2a2a2a;max-width:740px}
.pb-card{position:relative;background:#fff;border:3px solid #151515;border-radius:30px;padding:58px 42px 34px;box-shadow:0 18px 30px rgba(${c.cardShade},.28)}
.pb-tab{position:absolute;top:-31px;left:50%;transform:translateX(-50%);background:linear-gradient(180deg,${c.tabA},${c.tabB});color:#fff;font:800 25px/1 ${M};letter-spacing:.06em;text-transform:uppercase;padding:18px 34px;border-radius:7px;white-space:nowrap}
.pb-card b{display:block;font:800 38px/1.15 ${M}}.pb-card .refs{margin-top:16px;font:600 24px/1.45 ${M};color:${c.text}}
.pb-list{display:flex;flex-direction:column;gap:24px;font:600 36px/1.22 ${M}}.pb-list div{display:flex;gap:22px;align-items:flex-start}.pb-list i{width:28px;height:28px;flex:none;margin-top:5px;background:${c.bullet};border-radius:3px}
.pb-chip{display:flex;align-items:center;gap:20px;background:linear-gradient(180deg,${c.chipA},${c.chipB});color:#fff;border-radius:22px;padding:22px 28px;box-shadow:0 14px 28px rgba(${c.chipShade},.38),inset 0 1.5px 0 rgba(255,255,255,.28);font:700 27px/1.2 ${M}}
.pb-chip .ic{width:58px;height:58px;border:2.5px solid rgba(255,255,255,.85);border-radius:13px;display:grid;place-items:center;flex:none}.pb-chip .ic svg{width:31px;height:31px}.pb-chip small{display:block;font:600 21px/1.3 ${M};opacity:.82;margin-top:4px}
.pb-cover-end{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;margin-top:22px}.pb-cover-end .pb-chev{margin:0 0 30px}
.pb-anno{position:relative;width:440px;flex:none;padding:58px 56px;transform:rotate(-7deg);text-align:center;margin:0 -30px -24px 0}.pb-anno p{position:relative;font:700 29px/1.24 ${M};color:${c.text}}.pb-anno em{font-style:normal;color:${c.hot}}
.pb-numrow{display:flex;align-items:center;gap:34px}.pb-num{position:relative;width:190px;height:170px;display:grid;place-items:center;flex:none}.pb-num span{font-family:${F.marker};font-weight:700;font-size:118px;line-height:1;color:${c.num}}
.pb-refs{display:flex;flex-wrap:wrap;gap:18px;margin:-40px 0 0 54px;transform:rotate(-2deg);position:relative;z-index:3}
.pb-row{display:flex;gap:30px;align-items:stretch}.pb-row .pb-card{flex:1.6;min-width:0}.pb-chips{flex:1;display:flex;flex-direction:column;gap:22px;justify-content:center;min-width:0}
.pb-swipe{font-family:${F.marker};font-weight:700;font-size:44px;color:#fff;text-transform:uppercase;letter-spacing:.05em;transform:rotate(-3deg);text-align:right}
.pb-end{display:flex;justify-content:flex-end;color:#fff}.pb-end .credit{color:#fff}
.pb-week .pb-card{margin-top:58px}
.pb-week .vs{gap:24px}.pb-week .vs>div{gap:22px}.pb-week .vs i{width:28px;height:28px;flex:none;margin-top:8px;background:${c.bullet};border-radius:3px}.pb-week .vs b{font:800 38px/1.18 ${M};letter-spacing:-.01em}.pb-week .vs small{margin-top:6px;font:500 28px/1.36 ${M};color:#3a3a3a}
.pb-week .vs-many{gap:20px 30px}.pb-week .vs-many>div{gap:16px}.pb-week .vs-many i{width:20px;height:20px;margin-top:9px}.pb-week .vs-many b{font-size:29px}
.pb-one .vs-book{font-family:${F.marker};font-weight:700;font-size:170px;line-height:1;text-transform:uppercase;margin-top:44px}.pb-one .vs-place{position:relative;font-family:${F.marker};font-weight:700;font-size:330px;line-height:1;color:${c.num}}.pb-one .vs-note{margin-top:30px;font:600 38px/1.4 ${M};color:#2a2a2a}`,
  art: (d, seed) => d.c.cork ? cork(d, seed) : `${squiggles(d.width, d.height, seed, { color: d.c.worm })}${grain(.38, 'overlay')}`,
  cover(d, u) {
    const top = d.story ? 170 : d.square ? 26 : 40, size = d.square ? 210 : 250;
    return `${this.art(d, 11)}${sticker(`${u}s`, `right:${d.square ? 30 : 34}px;top:${top}px;width:${size}px;height:${size}px;z-index:20`, `Sunday message ✦ ${d.church || 'Sermon notes'}`, d.c.seal)}${frame('', `
<div class="pb-note" style="transform:rotate(-2.2deg);margin:${d.square ? 26 : 46}px 26px 0">
  ${pushpin(`${u}p`, 'left:50%;top:-70px;margin-left:-60px;z-index:4', d.c.pinA, d.c.pinDeep, d.c.pinRim)}
  <div class="pb-head">${churchLogo(d, I.heart)}<span>${esc(d.church || 'Sunday message')}</span></div>
  ${d.parts.lead ? `<div class="pb-mk" data-fitw="60" style="font-size:170px;margin-top:56px">${esc(d.parts.lead)}</div>` : '<div style="height:56px"></div>'}
  <div class="pb-mk" data-fitw="70" style="font-size:230px;margin-top:4px">${esc([d.parts.accent, d.parts.tail].filter(Boolean).join(' '))}</div>
  <div class="pb-cover-end"><div class="pb-chev">&gt;&gt;&gt;&gt;</div>${d.hook ? `<div class="pb-anno">${roughCircle(440, 220, d.c.tape, 7, 5.5)}<p>${rich(d.hook)}</p></div>` : ''}</div>
  ${pen(`${u}n`, 'left:-120px;bottom:-330px;transform:rotate(-36deg);z-index:4')}
</div>`, `
<div class="pb-row">${d.preacher || d.scriptures.length ? `<div class="pb-card"><div class="pb-tab">The preacher</div>${d.preacher ? `<b>${esc(d.preacher)}</b>` : ''}${d.scriptures.length ? `<div class="refs">${d.scriptures.map(esc).join(' · ')}</div>` : ''}</div>` : ''}
<div class="pb-chips"><div class="pb-chip"><span class="ic">${I.calendar}</span><div>Sunday<small>${esc(d.date?.long || 'Sunday message')}</small></div></div><div class="pb-chip"><span class="ic">${I.pin}</span><div>${esc(d.church || 'Sermon notes')}<small>${d.advance} for more</small></div></div></div></div>`)}`;
  },
  key(d, i, u) {
    const k = d.keys[i];
    return `${this.art(d, 31 + i)}${spark(70, 'right:110px;bottom:200px;color:#fff')}${spark(38, `right:70px;bottom:150px;color:${d.c.glint}`)}${frame('', `
<div class="pb-note" style="transform:rotate(${[1.6, -1.4, 1.1][i]}deg);margin:30px 10px 0">
  ${tape('left:-56px;top:6px;transform:rotate(-36deg)', d.c.tape)}${tape('right:-56px;top:0;transform:rotate(34deg)', d.c.tape)}
  <div class="pb-numrow"><div class="pb-num">${roughCircle(190, 170, d.c.tape, 40 + i, 6)}<span>${two(i + 1)}</span></div><div class="pb-kicker">Key ${i + 1} of ${d.keys.length}</div></div>
  <div class="pb-mk" data-fith="330" style="font-size:96px;margin-top:40px">${rich(k.statement)}</div>
  ${k.line ? `<p class="pb-line">${esc(k.line)}</p>` : ''}
</div>
${k.refs.length ? `<div class="pb-refs">${k.refs.map(ref => `<div class="pb-chip"><span class="ic">${I.book}</span>${esc(ref)}</div>`).join('')}</div>` : ''}`, `<div class="pb-swipe">${d.advance} &gt;&gt;&gt;</div>`)}`;
  },
  week(d, u) {
    return `${this.art(d, 51)}${frame('', `<div class="pb-week">
<div class="pb-note" style="transform:rotate(-1.8deg);margin:28px 36px 0;padding:78px 70px 52px">
  ${pushpin(`${u}p`, 'left:50%;top:-66px;margin-left:-60px;z-index:4', d.c.pinB, d.c.pinDeep, d.c.pinRim)}
  <div class="pb-kicker">This week</div>
  <div class="pb-mk" data-fith="210" style="font-size:96px;margin-top:22px">${rich(d.week.statement)}</div>
</div>
<div class="pb-card"><div class="pb-tab">What to do this week</div><div class="pb-list">${d.week.actions.map(action => `<div><i></i>${esc(action)}</div>`).join('')}</div></div>
${d.week.refs.length ? `<div class="pb-card" style="padding-top:50px"><div class="pb-tab">Read</div><div style="font:700 28px/1.45 ${M};color:${d.c.text};text-align:center">${d.week.refs.map(esc).join(' · ')}</div></div>` : ''}
${d.cta.title ? `<div class="pb-chip" style="margin-top:34px;padding:24px 30px"><span class="ic">${I.play}</span><div style="flex:1">${esc(d.cta.title)}${d.cta.detail ? `<small>${esc(d.cta.detail)}</small>` : ''}</div><span style="width:44px;height:44px;display:grid">${I.arrow}</span></div>` : ''}
</div>`, d.last === 'week' ? `<div class="pb-end">${d.credit}</div>` : `<div class="pb-swipe">${d.advance} &gt;&gt;&gt;</div>`)}`;
  },
  scriptures(d, u) {
    if (one(d)) return `${this.art(d, 71)}${spark(70, 'right:96px;bottom:150px;color:#fff')}${frame('', `
<div class="pb-note pb-one" style="transform:rotate(-1.6deg);margin:40px 14px 0">
  ${pushpin(`${u}p`, 'left:50%;top:-70px;margin-left:-60px;z-index:4', d.c.pinA, d.c.pinDeep, d.c.pinRim)}
  <div class="pb-kicker" style="line-height:1.4">${rich(d.verses.title)}</div>${verses(d)}
</div>`, `<div class="pb-end">${d.credit}</div>`)}`;
    return `${this.art(d, 71)}${frame('', `<div class="pb-week">
<div class="pb-note" style="transform:rotate(1.4deg);margin:28px 36px 0;padding:74px 70px 50px">
  ${pushpin(`${u}p`, 'left:50%;top:-66px;margin-left:-60px;z-index:4', d.c.pinA, d.c.pinDeep, d.c.pinRim)}
  <div class="pb-mk" data-fith="190" style="font-size:86px">${rich(d.verses.title)}</div>
</div>
<div class="pb-card"><div class="pb-tab">Read these</div>${verses(d, () => '<i></i>')}</div>
</div>`, `<div class="pb-end">${d.credit}</div>`)}`;
  },
};

// ---- Headline: Swiss poster ------------------------------------------------
const SHORT_WORD = /^(a|an|the|in|of|to|on|at|by|for|and|or|is|be|as|my|our|we|you|his|its|it|no)$/i;
const headline = {
  fonts: ['mono', 'poster'],
  variant: kind => kind === 'week' ? 'dark' : '',
  css: ({ c }) => `.sheet{background:${c.paper};color:${c.ink}}.sheet.dark{background:${c.deep};color:${c.onDeep}}
.hd-grid{position:absolute;inset:0;background-image:linear-gradient(90deg,currentColor 1.5px,transparent 1.5px);background-size:228px 100%;background-position:84px 0;opacity:.09;pointer-events:none}
.hd-labels{display:grid;grid-template-columns:2fr 1fr 1.2fr .5fr;border-top:4px solid currentColor;border-bottom:1.5px solid currentColor;font:600 18px/1 ${MONO};text-transform:uppercase;letter-spacing:.03em}
.hd-labels span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}.hd-labels>*{padding:16px 12px 14px;border-left:1.5px solid currentColor}.hd-labels>:first-child{border-left:0;padding-left:0;display:flex;align-items:center;gap:10px;min-width:0}.hd-labels>:last-child{text-align:right;padding-right:0}.hd-labels .mark{height:36px;max-width:110px;margin:-12px 0}
.hd-pt{font-family:${F.poster};font-weight:400;text-transform:uppercase;line-height:.86;letter-spacing:.002em;overflow-wrap:break-word}
.hd-red,.sheet em{color:${c.pop};font-style:normal}${c.deepPop === c.pop ? '' : `.dark .hd-red,.sheet.dark em{color:${c.deepPop}}`}
.hd-mid{display:flex;align-items:center;gap:22px;margin:14px 0 10px}.hd-mid i{flex:1;height:10px;background:currentColor}
.hd-mono{font:600 21px/1.35 ${MONO};text-transform:uppercase;letter-spacing:.02em}
.hd-hookrow{display:flex;align-items:center;gap:46px;margin-top:64px}.hd-block{background:${c.ink};color:${c.paper};padding:34px 38px}
.hd-hook{flex:1;font:800 42px/1.18 ${F.swiss}}.hd-circle{width:226px;height:226px;flex:none;border-radius:50%;background:${c.pop};display:grid;place-items:center;color:${c.onPop}}.hd-circle svg{width:110px;height:110px}
.hd-by{border-top:4px solid currentColor;padding-top:20px}.hd-by b{display:block;font:800 34px/1.1 ${F.swiss}}.hd-by .hd-mono{margin-top:12px}
.hd-num{font-size:520px;line-height:.8;color:${c.pop};margin-left:-10px}
.hd-line{margin-top:34px;font:500 37px/1.42 ${F.swiss};max-width:820px}
.hd-bottom{display:flex;justify-content:space-between;align-items:center;gap:20px}.hd-refs{display:flex;flex-wrap:wrap;gap:14px}
.hd-ref{background:${c.ink};color:${c.paper};padding:16px 22px;display:inline-flex;align-items:center;gap:14px}.hd-ref i{width:16px;height:16px;background:${c.pop};display:block}
.hd-swipe{display:flex;align-items:center;gap:12px;flex:none}.hd-swipe svg{width:34px;height:34px}
.hd-week{font-size:200px}.hd-week em{display:block;margin-top:10px}
.hd-actions{margin-top:46px}.hd-actions div{display:flex;gap:28px;align-items:baseline;border-top:1.5px solid ${alpha(c.onDeep, .35)};padding:22px 0}.hd-actions b{font:700 42px/1.15 ${F.swiss}}
.hd-read{border-top:1.5px solid ${alpha(c.onDeep, .35)};padding-top:22px;opacity:.75}
.hd-cta{background:${c.ctaBg};color:${c.ctaInk};padding:28px 32px;display:flex;align-items:center;justify-content:space-between;gap:24px}.hd-cta svg{width:78px;height:78px;flex:none}
.hd-end{display:flex;justify-content:flex-end;margin-top:22px}.hd-end .credit{color:${c.onDeep}}.hd-end.light .credit{color:${c.ink}}${c.blockPop ? `.sheet .hd-block em{color:${c.blockPop}}` : ''}
.hd-verses .vs{gap:0;margin-top:44px}.hd-verses .vs>div{gap:28px;align-items:baseline;border-top:1.5px solid ${alpha(c.ink, .35)};padding:20px 0}.hd-verses .vs b{font-family:${F.poster};font-weight:400;font-size:62px;line-height:1;text-transform:uppercase;letter-spacing:.004em}.hd-verses .vs small{margin-top:10px;font:500 30px/1.36 ${F.swiss}}
.hd-verses .vs-many{column-gap:44px}.hd-verses .vs-many>div{padding:15px 0;gap:18px}.hd-verses .vs-many b{font-size:38px}
.vs-book{font-family:${F.poster};text-transform:uppercase;font-size:300px;line-height:.9;margin-top:60px}.vs-place{font-family:${F.poster};font-size:640px;line-height:.86;color:${c.pop};margin-left:-10px}.vs-note{margin-top:46px;font:800 44px/1.24 ${F.swiss}}`,
  labels: (d, cells) => `<div class="hd-labels">${cells.map((cell, n) => n ? `<span>${esc(cell)}</span>` : `<div>${churchLogo(d)}<span>${esc(cell)}</span></div>`).join('')}</div>`,
  art: dark => `<div class="hd-grid"></div>${grain(dark ? .12 : .3, dark ? 'overlay' : 'multiply')}`,
  cover(d) {
    const words = d.parts.lead.split(' ').filter(Boolean), small = words.length && SHORT_WORD.test(words.at(-1)) ? words.pop() : '';
    return `${this.art(false)}${frame(this.labels(d, [d.church || 'Sermon notes', 'Sunday message', d.date?.short ?? '', `01/${two(d.total)}`]), `
${words.length ? `<div class="hd-pt" data-fitw="80" style="font-size:330px">${esc(words.join(' '))}</div>` : ''}
${small ? `<div class="hd-mid"><span class="hd-pt hd-red" style="font-size:118px">${esc(small)}</span><i></i></div>` : ''}
<div class="hd-pt hd-red" data-fitw="80" style="font-size:330px">${esc([d.parts.accent, d.parts.tail].filter(Boolean).join(' '))}</div>
${d.hook ? `<div class="hd-hookrow"><div class="hd-block hd-hook">${rich(d.hook)}</div><div class="hd-circle">${I.arrow}</div></div>` : ''}`, d.preacher || d.scriptures.length ? `<div class="hd-by">${d.preacher ? `<b>${esc(d.preacher)}</b>` : ''}${d.scriptures.length ? `<div class="hd-mono">${d.scriptures.map(esc).join(' / ')}</div>` : ''}</div>` : '')}`;
  },
  key(d, i) {
    const k = d.keys[i];
    return `${this.art(false)}${frame(this.labels(d, [d.church || 'Sermon notes', `Key ${two(i + 1)}`, d.titleText, `${two(i + 2)}/${two(d.total)}`]), `
<div class="hd-pt hd-num">${two(i + 1)}</div>
<div class="hd-pt" data-fith="360" style="font-size:150px">${rich(k.statement)}</div>
${k.line ? `<p class="hd-line">${esc(k.line)}</p>` : ''}`, `<div class="hd-bottom"><div class="hd-refs">${k.refs.map(ref => `<span class="hd-ref hd-mono"><i></i>${esc(ref)}</span>`).join('')}</div><span class="hd-mono hd-swipe">${d.advance} ${I.arrow}</span></div>`)}`;
  },
  week(d) {
    return `${this.art(true)}${frame(this.labels(d, [d.church || 'Sermon notes', 'This week', d.titleText, `${two(d.keys.length + 2)}/${two(d.total)}`]), `
<div class="hd-pt hd-week" data-fith="500">${rich(d.week.statement)}</div>
<div class="hd-actions">${d.week.actions.map((action, n) => `<div><span class="hd-mono hd-red" style="font-size:26px">${two(n + 1)}</span><b>${esc(action)}</b></div>`).join('')}</div>
${d.week.refs.length ? `<div class="hd-mono hd-read">Read / ${d.week.refs.map(esc).join(' / ')}</div>` : ''}`, `${d.cta.title ? `<div class="hd-cta"><div><div class="hd-pt" style="font-size:66px;line-height:.9">${esc(d.cta.title)}</div>${d.cta.detail ? `<div class="hd-mono" style="margin-top:10px">${esc(d.cta.detail)}</div>` : ''}</div>${I.play}</div>` : ''}<div class="hd-end">${d.last === 'week' ? d.credit : `<span class="hd-mono hd-swipe">${d.advance} ${I.arrow}</span>`}</div>`)}`;
  },
  scriptures(d) {
    const labels = this.labels(d, [d.church || 'Sermon notes', one(d) ? 'Scripture' : 'Scriptures', d.titleText, `${two(d.total)}/${two(d.total)}`]);
    return `${this.art(false)}${frame(labels, `<div class="hd-verses">${one(d) ? `<div class="hd-mono" style="font-size:26px">${rich(d.verses.title)}</div>` : `<div class="hd-pt" data-fith="300" style="font-size:150px">${rich(d.verses.title)}</div>`}
${verses(d, n => `<span class="hd-mono hd-red" style="font-size:24px">${two(n + 1)}</span>`)}</div>`, `<div class="hd-end light">${d.credit}</div>`)}`;
  },
};

// ---- Glow: mesh gradients and frosted glass ---------------------------------
const BLOBS = {
  a: [[-.24, -.16, .91], [.48, .19, .83], [-.17, .61, .83], [.67, .73, .57]],
  b: [[.52, -.19, .83], [-.3, .22, .83], [.37, .64, .81], [-.19, .79, .56]],
  c: [[-.28, -.15, .83], [.46, .07, .88], [-.24, .56, .74], [.56, .73, .65]],
};
const glow = {
  fonts: ['montserrat', 'serif'],
  css: ({ c }) => `.sheet{background:${c.bg};color:#fff}
.gl-blob{position:absolute;border-radius:50%;pointer-events:none}
.gl-glass{background:rgba(255,255,255,.11);border:1.5px solid rgba(255,255,255,.28);-webkit-backdrop-filter:blur(34px) saturate(160%);backdrop-filter:blur(34px) saturate(160%);box-shadow:inset 0 1.5px 0 rgba(255,255,255,.38),0 30px 80px rgba(${c.shade},.32);border-radius:46px}
.gl-grad,.sheet em{background:linear-gradient(95deg,${c.shine[0]} 0%,${c.shine[1]} 40%,${c.shine[2]} 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
.sheet em{font-family:${SERIF};font-style:italic;font-weight:500;letter-spacing:-.01em;margin:0 -.06em 0 -.2em;padding:0 .14em 0 .2em;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.gl-pill{display:inline-flex;align-items:center;gap:12px;padding:16px 26px;border-radius:999px;font:700 22px/1 ${M};letter-spacing:.16em;text-transform:uppercase;white-space:nowrap}.gl-pill svg{width:24px;height:24px}.gl-pill .mark{height:42px;margin:-10px 2px -10px -6px}
.gl-row{display:flex;justify-content:space-between;align-items:center;gap:20px}.gl-row .gl-pill:first-child{min-width:0}.gl-row .gl-pill:first-child span{min-width:0;overflow:hidden;text-overflow:ellipsis}
.gl-h{font:800 96px/1.04 ${M};letter-spacing:-.03em;overflow-wrap:break-word}
.gl-chip{display:inline-flex;align-items:center;gap:12px;padding:16px 24px;border-radius:999px;font:700 28px/1 ${M}}.gl-chip svg{width:30px;height:30px}
.gl-title{text-align:center}.gl-l1{font:800 120px/1 ${M};letter-spacing:-.035em;margin-top:44px}.gl-l2{font:italic 500 300px/.95 ${SERIF};padding:0 18px .3em;margin:0 -18px calc(24px - .3em)}
.gl-hook{font:600 42px/1.25 ${M}}.gl-hook em{font-size:1.1em}
.gl-by{display:flex;align-items:center;gap:22px;margin-top:34px}.gl-avatar{width:84px;height:84px;border-radius:50%;padding:4px;background:linear-gradient(135deg,${c.one},${c.two},${c.three});flex:none}.gl-avatar span{display:grid;place-items:center;width:100%;height:100%;border-radius:50%;background:${c.core};font:800 28px/1 ${M}}
.gl-by b{display:block;font:800 32px/1.2 ${M}}.gl-by small{display:block;font:600 22px/1.4 ${M};opacity:.75;margin-top:6px}
.gl-badge{width:130px;height:130px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,${c.one},${c.two});font:900 72px/1 ${M};box-shadow:0 18px 40px rgba(${c.beam},.45);flex:none}
.gl-line{margin-top:36px;font:500 38px/1.45 ${M};color:rgba(255,255,255,.84)}
.gl-dots{display:flex;gap:10px}.gl-dots i{display:block;width:14px;height:14px;border-radius:7px;background:rgba(255,255,255,.35)}.gl-dots i.on{width:46px;background:linear-gradient(90deg,${c.one},${c.two})}
.gl-checks{padding:40px 46px;display:flex;flex-direction:column;gap:26px;margin-top:46px}.gl-checks div{display:flex;align-items:center;gap:24px;font:650 40px/1.2 ${M}}.gl-checks span{width:58px;height:58px;flex:none;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,${c.one},${c.two})}.gl-checks svg{width:30px;height:30px}
.gl-cta{border-radius:999px;padding:22px 34px 22px 22px;display:flex;align-items:center;gap:24px;background:linear-gradient(95deg,${c.one},${c.two});box-shadow:0 24px 60px rgba(${c.beam},.45);margin-top:46px}.gl-cta .play{width:84px;height:84px;border-radius:50%;background:#fff;color:${c.play};display:grid;place-items:center;flex:none}.gl-cta .play svg{width:40px;height:40px;margin-left:6px}.gl-cta b{display:block;font:800 38px/1.1 ${M}}.gl-cta small{display:block;font:600 23px/1.3 ${M};opacity:.9;margin-top:6px}
.gl-verses{padding:20px 48px;margin-top:44px}.gl-verses .vs{gap:0}.gl-verses .vs>div{padding:26px 0;border-top:1.5px solid rgba(255,255,255,.2)}.gl-verses .vs-few>div:first-child,.gl-verses .vs-many>div:nth-child(-n+2){border-top:0}.gl-verses .vs i{width:52px;height:52px;flex:none;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,${c.one},${c.two});color:${c.onOne};font-style:normal}.gl-verses .vs i svg{width:28px;height:28px}.gl-verses .vs b{font:800 43px/1.18 ${M};letter-spacing:-.018em}.gl-verses .vs small{margin-top:8px;font:500 29px/1.38 ${M};opacity:.84}
.gl-verses .vs-many{column-gap:36px}.gl-verses .vs-many>div{padding:19px 0;gap:16px;align-items:center}.gl-verses .vs-many i{width:16px;height:16px}.gl-verses .vs-many i svg{display:none}.gl-verses .vs-many b{font-size:31px}
.vs-one{text-align:center}.vs-book{font:800 130px/1 ${M};letter-spacing:-.035em}.vs-place{font:italic 500 380px/.95 ${SERIF};padding:0 18px 30px;background:linear-gradient(95deg,${c.shine[0]} 0%,${c.shine[1]} 40%,${c.shine[2]} 100%);-webkit-background-clip:text;background-clip:text;color:transparent}.vs-note{padding:36px 44px;border-radius:36px;font:600 38px/1.36 ${M};background:rgba(255,255,255,.12);border:1.5px solid rgba(255,255,255,.26)}
.gl-end{display:flex;justify-content:flex-end}.gl-end .credit{color:#fff}${c.onOne === '#fff' ? '' : `.gl-badge,.gl-cta,.gl-checks span{color:${c.onOne}}`}`,
  blobs: (d, set) => BLOBS[set].map(([x, y, size], n) => [d.c[set][n], x, y, size]).map(([color, x, y, size]) => `<div class="gl-blob" style="left:${Math.round(x * d.width)}px;top:${Math.round(y * d.height)}px;width:${Math.round(size * d.width)}px;height:${Math.round(size * d.width)}px;background:radial-gradient(circle at 50% 50%,${color} 0%,${color}cc 25%,${color}00 68%)"></div>`).join('') + grain(.2, 'overlay'),
  dots: (d, on) => `<div class="gl-row"><div class="gl-dots">${Array.from({ length: d.total }, (_, n) => `<i class="${n === on ? 'on' : ''}"></i>`).join('')}</div><span class="gl-glass gl-pill">${d.advance} <span style="width:26px;height:26px;display:grid">${I.arrow}</span></span></div>`,
  cover(d) {
    return `${this.blobs(d, 'a')}${spark(80, 'right:120px;top:20%;color:#fff')}${spark(40, `right:80px;top:25%;color:${d.c.spark}`)}${spark(54, 'left:110px;bottom:22%;color:#fff;opacity:.9')}${frame(`<div class="gl-row"><span class="gl-glass gl-pill">${churchLogo(d, I.heart)}<span>${esc(d.church || 'Sermon notes')}</span></span>${d.date ? `<span class="gl-glass gl-pill">${esc(d.date.long)}</span>` : ''}</div>`, `
<div class="gl-title"><span class="gl-glass gl-pill" style="background:rgba(255,255,255,.18)">Sunday message</span>
  ${d.parts.lead ? `<div class="gl-l1" data-fitw="50">${esc(d.parts.lead)}</div>` : ''}
  <div class="gl-l2 gl-grad" data-fitw="80">${esc([d.parts.accent, d.parts.tail].filter(Boolean).join(' '))}</div></div>
${d.hook || d.preacher ? `<div class="gl-glass" style="padding:44px 48px;margin-top:40px">${d.hook ? `<div class="gl-hook">${rich(d.hook)}</div>` : ''}
  ${d.preacher || d.scriptures.length ? `<div class="gl-by">${d.initials ? `<span class="gl-avatar"><span>${esc(d.initials)}</span></span>` : ''}<div>${d.preacher ? `<b>${esc(d.preacher)}</b>` : ''}${d.scriptures.length ? `<small>${d.scriptures.map(esc).join(' · ')}</small>` : ''}</div></div>` : ''}</div>` : ''}`, '')}`;
  },
  key(d, i) {
    const k = d.keys[i];
    return `${this.blobs(d, 'bca'[i])}${spark(60, 'right:80px;top:3.5%;color:#fff')}${spark(30, `right:150px;top:7%;color:${d.c.spark}`)}${frame('', `
<div class="gl-glass" style="padding:74px 70px">
  <div style="display:flex;align-items:center;gap:28px"><span class="gl-badge">${i + 1}</span><span style="font:700 24px/1 ${M};letter-spacing:.22em;text-transform:uppercase;opacity:.85">Key ${i + 1} of ${d.keys.length}</span></div>
  <div class="gl-h" data-fith="330" style="margin-top:56px">${rich(k.statement)}</div>
  ${k.line ? `<p class="gl-line">${esc(k.line)}</p>` : ''}
  ${k.refs.length ? `<div style="display:flex;flex-wrap:wrap;gap:16px;margin-top:40px">${k.refs.map(ref => `<span class="gl-glass gl-chip">${I.book}${esc(ref)}</span>`).join('')}</div>` : ''}
</div>`, this.dots(d, i + 1))}`;
  },
  week(d) {
    return `${this.blobs(d, 'a')}${spark(60, 'right:100px;top:8%;color:#fff')}${frame('', `
<div><span class="gl-glass gl-pill">This week</span></div>
<div class="gl-h" data-fith="250" style="margin-top:34px;font-size:104px">${rich(d.week.statement)}</div>
<div class="gl-glass gl-checks">${d.week.actions.map(action => `<div><span>${I.check}</span>${esc(action)}</div>`).join('')}</div>
${d.week.refs.length ? `<div style="display:flex;flex-wrap:wrap;gap:12px;margin-top:40px">${d.week.refs.map(ref => `<span class="gl-glass gl-chip" style="font-size:25px;padding:13px 20px">${esc(ref)}</span>`).join('')}</div>` : ''}
${d.cta.title ? `<div class="gl-cta"><span class="play">${I.play}</span><div style="flex:1;min-width:0"><b>${esc(d.cta.title)}</b>${d.cta.detail ? `<small>${esc(d.cta.detail)}</small>` : ''}</div><span style="width:46px;height:46px;display:grid;flex:none">${I.arrow}</span></div>` : ''}`, d.last === 'week' ? `<div class="gl-end">${d.credit}</div>` : this.dots(d, d.keys.length + 1))}`;
  },
  scriptures(d) {
    return `${this.blobs(d, 'c')}${spark(60, 'right:96px;top:7%;color:#fff')}${spark(34, `right:160px;top:10%;color:${d.c.spark}`)}${frame('', one(d)
      ? `<div style="text-align:center;margin-bottom:44px"><span class="gl-glass gl-pill">${esc(d.verses.plain)}</span></div>${verses(d)}`
      : `<div class="gl-h" data-fith="230" style="font-size:92px">${rich(d.verses.title)}</div><div class="gl-glass gl-verses">${verses(d, () => `<i>${I.book}</i>`)}</div>`, `<div class="gl-end">${d.credit}</div>`)}`;
  },
};

// ---- Riso Print: two overprinted inks ---------------------------------------
const dup = (text, cls, style = '', fit = '') => `<span class="rs-dup ${cls}"${fit} style="${style}"><span class="p" aria-hidden="true">${text}</span><span class="b" data-probe>${text}</span></span>`;
const riso = {
  fonts: ['mono', 'condensed', 'futura', 'montserrat'],
  css: ({ c }) => `.sheet{background:${c.paper};color:${c.cool}}
.rs-mul{mix-blend-mode:multiply}
.rs-cond{font-family:${F.condensed};font-weight:800;text-transform:uppercase;line-height:.9;letter-spacing:.005em}
.rs-dup{position:relative;display:block}.rs-dup>.p{position:absolute;left:9px;top:7px;width:100%;color:${c.warm};mix-blend-mode:multiply}.rs-dup>.b{position:relative;display:block;color:${c.cool};mix-blend-mode:multiply}
.rs-ht-p{background:radial-gradient(circle,${c.warm} 0 44%,transparent 47%) 0 0/19px 19px}.rs-ht-b{background:radial-gradient(circle,${c.cool} 0 40%,transparent 43%) 0 0/15px 15px}
.rs-mono{font:600 22px/1.4 ${MONO};text-transform:uppercase;letter-spacing:.04em}
.rs-row{display:flex;justify-content:space-between;gap:24px}.rs-row span{flex:none;white-space:nowrap}.rs-row .clip{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.rs-hero{position:relative;text-align:center}.rs-hero .shape{position:absolute;border-radius:50%;pointer-events:none}
.rs-hook{position:relative;margin:56px 66px 0;text-align:center;border:4px solid ${c.cool};padding:26px 30px;background:${c.paper};font:600 32px/1.35 ${MONO};color:${c.cool}}.rs-hook em{font-style:normal;color:${c.warmText}}
.rs-by{position:relative;text-align:center;width:fit-content;max-width:100%;margin:0 auto;padding:14px 30px;background:${c.paper}}.rs-by b{display:block;font:700 40px/1.1 ${F.futura};color:${c.cool}}.rs-by .rs-mono{margin-top:12px;color:${c.warmText}}
.rs-num{font-size:420px;line-height:.86}.rs-num .b{color:transparent;-webkit-text-stroke:5px ${c.cool}}
.rs-statement{font-size:150px;color:${c.cool};overflow-wrap:break-word}.rs-statement em,.rs-week em{font-style:normal;color:${c.warmText}}.sheet[data-kind=week] .rs-week .b em{color:transparent;-webkit-text-stroke:4px ${c.cool}}
.rs-line{margin-top:30px;font:500 36px/1.42 ${M};color:${c.ink};max-width:820px}
.rs-stamps{display:flex;flex-wrap:wrap;gap:16px;margin-top:38px;transform:rotate(-2deg);transform-origin:left}
.rs-stamp{display:inline-flex;align-items:center;gap:12px;border:4px solid ${c.warmText};color:${c.warmText};font:700 28px/1 ${MONO};text-transform:uppercase;padding:16px 22px;mix-blend-mode:multiply}.rs-stamp svg{width:30px;height:30px}
.rs-band{position:absolute;left:0;right:0;top:0;background:${c.warm};mix-blend-mode:multiply;pointer-events:none}.rs-band:after{content:'';position:absolute;left:0;right:0;top:100%;height:var(--fade,80px);background:radial-gradient(circle,${c.warm} 0 44%,transparent 47%) 0 0/19px 19px;-webkit-mask:linear-gradient(180deg,#000,transparent);mask:linear-gradient(180deg,#000,transparent)}
.rs-week{font-size:170px;color:${c.cool};overflow-wrap:break-word}
.rs-actions{display:flex;flex-direction:column;gap:26px;margin-top:130px}.rs-actions div{display:flex;align-items:center;gap:26px;font:700 44px/1.1 ${F.futura};color:${c.cool}}.rs-box{position:relative;width:56px;height:56px;flex:none}.rs-box i{position:absolute;inset:0;border:5px solid ${c.warm};mix-blend-mode:multiply}.rs-box i+i{transform:translate(5px,4px);border-color:${c.cool}}
.rs-read{margin-top:46px;color:${c.warmText};font-size:24px;line-height:1.6}
.rs-ticket{background:${c.cool};color:${c.paper};padding:30px 44px;display:flex;align-items:center;gap:28px;-webkit-mask:radial-gradient(circle 22px at 0 50%,transparent 98%,#000) left/51% 100% no-repeat,radial-gradient(circle 22px at 100% 50%,transparent 98%,#000) right/51% 100% no-repeat;mask:radial-gradient(circle 22px at 0 50%,transparent 98%,#000) left/51% 100% no-repeat,radial-gradient(circle 22px at 100% 50%,transparent 98%,#000) right/51% 100% no-repeat}.rs-ticket>svg{width:70px;height:70px;flex:none}
.rs-end{display:flex;justify-content:flex-end;margin-top:20px}.rs-end .credit{color:${c.cool}}
.rs-verses .vs{gap:0;margin-top:44px}.rs-verses .vs>div{gap:26px;padding:22px 0;border-top:4px solid ${c.cool}}.rs-verses .vs b{font:700 46px/1.08 ${F.futura};color:${c.cool}}.rs-verses .vs small{margin-top:10px;font:500 30px/1.38 ${M};color:${c.ink}}.rs-verses .vs .rs-box{width:40px;height:40px;margin-top:4px}.rs-verses .vs .rs-box i{border-width:4px}
.rs-verses .vs-many{column-gap:40px}.rs-verses .vs-many>div{padding:17px 0;gap:18px;align-items:center}.rs-verses .vs-many b{font-size:31px}.rs-verses .vs-many .rs-box{width:24px;height:24px;margin:0}
.vs-one{position:relative}.vs-book,.vs-place{font-family:${F.condensed};font-weight:800;text-transform:uppercase;line-height:.9;color:${c.cool};mix-blend-mode:multiply}.vs-book{font-size:230px}.vs-place{font-size:520px;line-height:.86;margin-top:10px;text-shadow:14px 11px 0 ${c.warm}}.vs-note{margin-top:46px;border:4px solid ${c.cool};background:${c.paper};padding:30px 34px;font:600 36px/1.38 ${MONO}}`,
  cover(d) {
    return `${grain(.55, 'multiply', .7)}${frame(`<div class="rs-mono rs-row">${named(d, `<span class="clip">${esc(d.church || 'Sermon notes')}</span>`)}<span>✦ Sunday message ✦</span><span>${esc(d.date?.short ?? '')}</span></div>`, `
<div class="rs-hero">
  <div class="shape rs-mul" style="left:50%;top:50%;width:800px;height:800px;margin:-470px 0 0 -400px;background:${d.c.warm}"></div>
  <div class="shape rs-mul rs-ht-b" style="left:50%;top:50%;width:560px;height:560px;margin:-40px 0 0 -100px"></div>
  ${d.parts.lead ? dup(esc(d.parts.lead), 'rs-cond', 'font-size:200px', ' data-fitw="60"') : ''}
  ${dup(esc([d.parts.accent, d.parts.tail].filter(Boolean).join(' ')), 'rs-cond', 'font-size:300px;margin-top:10px', ' data-fitw="80"')}
  ${d.hook ? `<div class="rs-hook">${rich(d.hook)}</div>` : ''}
</div>`, d.preacher || d.scriptures.length ? `<div class="rs-by">${d.preacher ? `<b>${esc(d.preacher)}</b>` : ''}${d.scriptures.length ? `<div class="rs-mono">${d.scriptures.map(esc).join(' • ')}</div>` : ''}</div>` : '')}`;
  },
  key(d, i) {
    const k = d.keys[i];
    return `<div class="art-abs rs-mul rs-ht-p" style="right:-300px;top:110px;width:600px;height:600px;border-radius:50%"></div><div class="art-abs rs-mul rs-ht-b" style="right:-130px;bottom:-130px;width:320px;height:320px;border-radius:50%"></div><div class="art-abs rs-mul" style="left:-120px;top:-120px;width:420px;height:420px;border-radius:50%;background:${d.c.cool};opacity:.9"></div>${grain(.55, 'multiply', .7)}${frame(`<div class="rs-mono rs-row" style="padding-left:280px"><span class="clip">${esc(d.church || 'Sermon notes')}</span><span>Key ${i + 1} / ${d.keys.length}</span></div>`, `
${dup(two(i + 1), 'rs-cond rs-num')}
<div class="rs-cond rs-mul rs-statement" data-fith="350" style="margin-top:24px">${rich(k.statement)}</div>
${k.line ? `<p class="rs-line">${esc(k.line)}</p>` : ''}
${k.refs.length ? `<div class="rs-stamps">${k.refs.map(ref => `<span class="rs-stamp">${I.book}${esc(ref)}</span>`).join('')}</div>` : ''}`, '')}`;
  },
  week(d, u) {
    return `<div class="rs-band" data-band="${u}e"></div>${grain(.55, 'multiply', .7)}${frame('', `
<div class="rs-mono" style="color:${d.c.cool}">✦ This week ✦</div>
<div class="rs-cond rs-week" data-fith="400" style="margin-top:20px;position:relative">${dup(rich(d.week.statement), '')}</div>
<i id="${u}e" style="display:block;height:0"></i>
<div class="rs-actions">${d.week.actions.map(action => `<div><span class="rs-box"><i></i><i></i></span>${esc(action)}</div>`).join('')}</div>
${d.week.refs.length ? `<div class="rs-mono rs-read">Read: ${d.week.refs.map(esc).join(' • ')}</div>` : ''}`, `${d.cta.title ? `<div class="rs-ticket">${I.play}<div style="min-width:0"><div class="rs-cond" style="font-size:66px;line-height:.92">${esc(d.cta.title)}</div>${d.cta.detail ? `<div class="rs-mono" style="margin-top:8px;opacity:.9">${esc(d.cta.detail)}</div>` : ''}</div></div>` : ''}<div class="rs-end">${d.last === 'week' ? d.credit : `<span class="rs-mono">${d.advance} →</span>`}</div>`)}`;
  },
  scriptures(d) {
    const mark = '<span class="rs-box"><i></i><i></i></span>';
    return `<div class="art-abs rs-mul" style="right:-190px;top:-170px;width:640px;height:640px;border-radius:50%;background:${d.c.warm}"></div><div class="art-abs rs-mul rs-ht-b" style="left:-210px;bottom:-240px;width:460px;height:460px;border-radius:50%"></div>${grain(.55, 'multiply', .7)}${frame('', `<div class="rs-verses">
${one(d) ? `<div class="rs-mono" style="font-size:26px;margin-bottom:30px;color:${d.c.cool}">✦ ${esc(d.verses.plain)} ✦</div>` : `<div class="rs-cond rs-week" data-fith="260" style="font-size:132px;position:relative">${dup(rich(d.verses.title), '')}</div>`}
${verses(d, () => mark)}</div>`, `<div class="rs-end">${d.credit}</div>`)}`;
  },
};

// ---- Notebook: lined paper and handwriting ----------------------------------
const rule = (c, from) => `transparent ${from},${c.rule} ${from}`;
const ruling = c => c.lines === 'plain' ? 'none' : c.lines === 'grid' ? `linear-gradient(180deg,${rule(c, 'calc(50% - 2px)')} 50%,transparent 50%,${rule(c, 'calc(100% - 2px)')})` : `linear-gradient(180deg,${rule(c, 'calc(100% - 2px)')})`;
const NOTEBOOK_PAPER = {
  grid: c => `.nb-cols{position:absolute;inset:0;background:linear-gradient(90deg,${rule(c, 'calc(100% - 2px)')}) 24px 0/32px 100%;pointer-events:none}`,
  legal: c => `.nb-margin{width:13px;background:none;border:solid ${c.margin};border-width:0 3px}`,
};
const notebook = {
  fonts: ['montserrat', 'marker', 'hand'],
  css: ({ c }) => `.sheet{background:${c.paper};color:${c.ink}}
.nb-margin{position:absolute;top:0;bottom:0;left:150px;width:3px;background:${c.margin};pointer-events:none}
.nb-rules{position:absolute;inset:0;background-image:${ruling(c)};background-size:100% 64px;background-position:0 18px;pointer-events:none}
.nb-hole{position:absolute;left:50px;width:48px;height:48px;border-radius:50%;background:${c.hole};box-shadow:inset 3px 5px 7px rgba(0,0,0,.25)}
.frame{padding-left:200px!important;padding-right:76px!important}
.nb-hand{font-family:${F.hand};font-weight:700;color:${c.pen}}
.nb-mk{font-family:${F.marker};font-weight:700;color:${c.marker};line-height:1.04;overflow-wrap:break-word}
.nb-mk em{font-style:normal;background:linear-gradient(100deg,transparent 0 1%,rgba(${c.markA},.92) 2% 97%,transparent 98%) 0 85%/100% 62% no-repeat;padding:0 .08em;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.nb-mk.green em{background-image:linear-gradient(100deg,transparent 0 1%,rgba(${c.markB},.85) 2% 97%,transparent 98%)}.nb-mk.pink em{background-image:linear-gradient(100deg,transparent 0 1%,rgba(${c.markC},.85) 2% 97%,transparent 98%)}
.nb-sticky{position:relative;box-shadow:0 22px 26px rgba(60,40,0,.22),0 2px 4px rgba(0,0,0,.12);padding:44px 38px}
.nb-top{display:flex;justify-content:space-between;gap:24px;font-size:34px}.nb-top span{flex:none;white-space:nowrap}.nb-top .clip{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}.nb-top span+span{color:${c.redInk}}
.nb-body{font:500 35px/64px ${M};color:${c.body}}
.nb-numloop{position:relative;width:200px;height:190px;display:grid;place-items:center}.nb-numloop span{font-family:${F.marker};font-weight:700;font-size:140px;line-height:1;color:${c.red}}
.nb-refs{display:flex;flex-wrap:wrap;gap:30px;margin-top:56px}
.nb-checks{display:flex;flex-direction:column;gap:14px;margin-top:40px}.nb-checks div{display:flex;align-items:center;gap:26px}.nb-checks span{font-size:52px;line-height:64px}
.nb-red{color:${c.redInk}}.nb-swipe{font-size:40px;color:${c.redInk}}
.nb-end{display:flex;justify-content:flex-end;margin-top:18px}.nb-end .credit{color:${c.ink}}
.nb-verses .vs{gap:0;margin-top:34px}.nb-verses .vs>div{gap:26px}.nb-verses .vs>div>svg{width:34px;height:34px;flex:none;margin-top:17px;color:${c.red}}.nb-verses .vs b{font:700 50px/64px ${F.hand};color:${c.pen}}.nb-verses .vs small{font:500 31px/64px ${M};color:${c.body}}
.nb-verses .vs-few>div+div{margin-top:20px}.nb-verses .vs-many{column-gap:30px}.nb-verses .vs-many>div{gap:16px}.nb-verses .vs-many>div>svg{width:22px;height:22px;margin-top:22px}.nb-verses .vs-many b{font-size:36px}
.vs-one{position:relative}.vs-book{font-family:${F.marker};font-weight:700;font-size:170px;line-height:1.02;color:#161616}.vs-place{font-family:${F.marker};font-weight:700;font-size:330px;line-height:1;color:#d23c3c;margin-top:6px}.vs-note{margin-top:26px;font:700 42px/1.36 ${F.hand};color:#24304d}
.nb-end.go{color:${c.redInk};font-size:40px}${NOTEBOOK_PAPER[c.lines]?.(c) ?? ''}${c.onMark === c.marker ? '' : `.nb-mk em{color:${c.onMark};background-size:100% 100%!important}.nb-sticky .nb-mk{color:#161616}`}`,
  paper: d => `${d.c.lines === 'grid' ? '<div class="nb-cols"></div>' : ''}<div class="nb-rules" data-rules></div><div class="nb-margin"></div>${[.185, .5, .815].map(y => `<div class="nb-hole" style="top:${Math.round(y * d.height) - 24}px"></div>`).join('')}${grain(d.c.lines === 'plain' ? .5 : .18, d.c.grain)}`,
  // The first title line keeps clear of the sparkle with a margin: fitting to width ignores padding.
  cover(d, u) {
    const [first, second] = hookLines(d.hook);
    return `${this.paper(d)}${frame(`<div class="nb-hand nb-top">${named(d, `<span class="clip">${esc(d.church || 'Sermon notes')}${d.logo ? '' : ' ♥'}</span>`)}<span>Sunday notes${d.date ? ` · ${esc(d.date.day)}` : ''}</span></div>`, `
<div style="position:relative">${spark(58, `right:-10px;top:4px;color:${d.c.red}`)}
  ${d.parts.lead ? `<div class="nb-mk" data-fitw="60" style="font-size:150px;margin-right:70px">${esc(d.parts.lead)}</div>` : ''}
  <div class="nb-mk" data-fitw="70" style="font-size:250px;margin-top:4px"><em>${esc([d.parts.accent, d.parts.tail].filter(Boolean).join(' '))}</em></div></div>
${first ? `<div class="nb-hand" data-ruled style="font-size:54px;line-height:64px;margin-top:56px">${esc(first)}</div>` : ''}
${second ? `<div style="display:flex;align-items:flex-start;gap:28px;margin-top:6px"><svg style="width:150px;height:110px;flex:none;overflow:visible" viewBox="0 0 150 120" aria-hidden="true"><path d="M10 6C14 60 50 96 128 98" fill="none" stroke="${d.c.pen}" stroke-width="5" stroke-linecap="round"/><path d="M108 80 130 98 106 114" fill="none" stroke="${d.c.pen}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg><div style="padding-top:52px"><div class="nb-hand" style="font-size:54px;line-height:64px">${esc(second)}</div><svg style="display:block;width:100%;height:30px" viewBox="0 0 520 30" preserveAspectRatio="none" aria-hidden="true"><path d="M4 18C40 4 70 28 108 14S178 6 214 18 290 26 330 12 410 8 446 18 500 22 516 14" fill="none" stroke="${d.c.red}" stroke-width="5" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg></div></div>` : ''}
${d.preacher || d.scriptures.length ? `<div style="display:flex;justify-content:flex-end;margin-top:46px"><div class="nb-sticky" style="width:410px;background:linear-gradient(160deg,#fff27c,#ffe04a);transform:rotate(3.5deg)">${tape('left:120px;top:-40px;transform:rotate(-4deg)', '#bfe7ff', 170)}
  ${d.preacher ? `<div class="nb-hand" style="font-size:38px;color:#1f2a44;line-height:1.2">${esc(d.preacher)}</div>` : ''}${d.scriptures.length ? `<div class="nb-hand" style="font-size:28px;color:#3c4a6b;margin-top:16px;line-height:1.35">${d.scriptures.map(esc).join('<br>')}</div>` : ''}</div></div>` : ''}`, `<div class="nb-hand nb-swipe">${d.advance.toLowerCase()} →</div>`)}`;
  },
  key(d, i) {
    const k = d.keys[i];
    return `${this.paper(d)}${frame(`<div class="nb-hand nb-top"><span>Key ${i + 1} of ${d.keys.length}</span><span class="clip">${esc(d.titleText)}</span></div>`, `
<div class="nb-numloop">${roughCircle(200, 190, d.c.red, 70 + i, 6)}<span>${i + 1}</span></div>
<div class="nb-mk${['', ' green', ' pink'][i]}" data-fith="300" style="font-size:98px;margin-top:40px">${rich(k.statement)}</div>
${k.line ? `<p class="nb-body" data-ruled style="margin-top:44px">${esc(k.line)}</p>` : ''}
${k.refs.length ? `<div class="nb-refs">${k.refs.map((ref, n) => `<div class="nb-sticky" style="padding:34px;background:linear-gradient(160deg,${n % 2 ? '#ffc6e2,#ff9ccc' : '#c9f7d6,#9ff0bb'});transform:rotate(${n % 2 ? 3 : -3}deg)"><div class="nb-hand" style="font-size:38px;color:#1f2a44;display:flex;align-items:center;gap:12px;white-space:nowrap"><span style="width:34px;height:34px;display:grid;color:#1d3a8f">${I.book}</span>${esc(ref)}</div></div>`).join('')}</div>` : ''}`, `<div class="nb-hand nb-swipe" style="text-align:right">${d.advance.toLowerCase()} →</div>`)}`;
  },
  week(d, u) {
    return `${this.paper(d)}${frame('', `
<div class="nb-hand nb-red" style="font-size:46px">This week ✓</div>
<div class="nb-mk" data-fith="230" style="font-size:96px;margin-top:20px">${rich(d.week.statement)}</div>
<div class="nb-checks">${d.week.actions.map((action, n) => `<div>${roughCheckbox(90 + n, d.c.pen)}<span class="nb-hand"${n ? '' : ' data-ruled'}>${esc(action)}</span></div>`).join('')}</div>
${d.week.refs.length ? `<div class="nb-hand" style="margin-top:34px;font-size:34px;line-height:52px;color:${d.c.soft}"><span class="nb-red">Read:</span> ${d.week.refs.map(esc).join(', ')}</div>` : ''}
${d.cta.title ? `<div class="nb-sticky" style="margin-top:56px;background:linear-gradient(160deg,#ffd0e7,#ffa6d1);transform:rotate(-2deg);display:flex;align-items:center;gap:28px">${tape('left:40%;top:-38px;transform:rotate(3deg)', '#bfe7ff', 180)}<span style="width:96px;height:96px;flex:none;border-radius:50%;background:#1f2a44;color:#ffd0e7;display:grid;place-items:center"><span style="width:44px;height:44px;display:grid;margin-left:6px">${I.play}</span></span><div style="min-width:0"><div class="nb-mk" style="font-size:52px">${esc(d.cta.title)}</div>${d.cta.detail ? `<div class="nb-hand" style="font-size:32px;color:#3c4a6b;margin-top:8px">${esc(d.cta.detail)}</div>` : ''}</div></div>` : ''}`, d.last === 'week' ? `<div class="nb-end">${d.credit}</div>` : `<div class="nb-hand nb-end go">${d.advance.toLowerCase()} →</div>`)}`;
  },
  scriptures(d) {
    const star = '<svg viewBox="0 0 100 100" aria-hidden="true"><path fill="currentColor" d="M50 0C54 34 66 46 100 50 66 54 54 66 50 100 46 66 34 54 0 50 34 46 46 34 50 0Z"/></svg>';
    return `${this.paper(d)}${frame('', one(d) ? `
<div class="nb-hand nb-red" data-ruled style="font-size:46px;line-height:64px">${rich(d.verses.title)}</div>
<div class="nb-sticky" style="margin:64px 24px 0 6px;padding:78px 56px 60px;background:linear-gradient(160deg,#fff27c,#ffe04a);transform:rotate(-2.2deg)">${tape('left:36%;top:-34px;transform:rotate(-3deg)', '#bfe7ff', 210)}${verses(d)}</div>` : `
<div class="nb-hand nb-red" style="font-size:46px">Read these again ✎</div>
<div class="nb-mk pink" data-fith="210" style="font-size:88px;margin-top:20px">${rich(d.verses.title)}</div>
<div class="nb-verses" data-ruled>${verses(d, () => star)}</div>`, `<div class="nb-end">${d.credit}</div>`)}`;
  },
};

// ---- Luxe: editorial black, ivory and gold -----------------------------------
const luxe = {
  fonts: ['montserrat', 'didot'],
  variant: kind => kind === 'key' ? 'ivory' : '',
  css: d => { const c = d.c; return `.sheet{background:${d.picture ? pictureLayer(d, `radial-gradient(ellipse 900px 900px at 50% 40%,${alpha(c.dark, .5)} 0%,${alpha(c.dark, .72)} 78%)`, c.light) : `radial-gradient(ellipse 900px 900px at 50% 35%,${c.light} 0%,${c.dark} 72%)`};color:${c.ink}}.sheet.ivory{background:${c.ivory};color:${c.ivoryInk}}
.lx-frame{position:absolute;inset:44px;border:1.5px solid rgba(207,174,106,.6);pointer-events:none}.lx-frame:before{content:'';position:absolute;inset:10px;border:1px solid rgba(207,174,106,.32)}
.frame{padding-left:100px!important;padding-right:100px!important}
.lx-dd{font-family:${F.didot};font-weight:400;overflow-wrap:break-word}.lx-i{font-family:${F.didot};font-style:italic;font-weight:400}
.lx-gold,.sheet:not(.ivory) em{background:linear-gradient(180deg,${c.goldA} 0%,${c.goldB} 48%,${c.goldC} 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
.sheet em{font-family:${F.didot};font-style:italic;font-weight:400;margin:0 -.1em 0 -.3em;padding:0 .1em 0 .3em;-webkit-box-decoration-break:clone;box-decoration-break:clone}.sheet.ivory em,.lx-dark-gold{color:${c.goldDeep}}
.lx-caps{font:600 19px/1.2 ${M};letter-spacing:.34em;text-transform:uppercase}
.lx-top{display:flex;justify-content:space-between;gap:24px;color:${c.gold};margin-top:30px}.ivory .lx-top{color:${c.goldDeep}}.lx-top span{flex:none;white-space:nowrap}.lx-top .clip{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.lx-center{text-align:center}.lx-rule{display:flex;align-items:center;justify-content:center;gap:22px;margin:44px 0 40px;color:${c.gold}}.lx-rule i{width:120px;height:1.5px;background:currentColor;display:block}
.lx-line{margin-top:40px;font:400 36px/1.52 ${M};color:${c.ivorySoft};max-width:820px}
.lx-refs{display:flex;flex-wrap:wrap;align-items:center;gap:20px 30px;margin-top:46px}.lx-refs span{font-size:23px;color:${c.goldDeep};display:flex;align-items:center;gap:20px}.lx-refs i{width:60px;height:1.5px;background:currentColor;display:block}
.lx-list div{display:flex;align-items:baseline;gap:34px;border-top:1px solid rgba(207,174,106,.4);padding:24px 0}.lx-list b{font:400 40px/1.2 ${M}}
.lx-cta{border:1.5px solid ${c.gold};padding:30px 36px;display:flex;align-items:center;justify-content:space-between;gap:24px}.lx-cta svg{width:52px;height:52px;flex:none;color:${c.gold}}
.lx-end{display:flex;justify-content:center;margin:22px 0 10px}.lx-end .credit{color:${c.soft}}
.lx-verses .vs{gap:0;margin-top:44px}.lx-verses .vs>div{gap:34px;border-top:1px solid rgba(207,174,106,.4);padding:22px 0;align-items:baseline}.lx-verses .vs b{font:400 50px/1.12 ${F.didot}}.lx-verses .vs small{margin-top:10px;font:400 28px/1.45 ${M};color:${c.soft}}
.lx-verses .vs-many{column-gap:52px}.lx-verses .vs-many>div{padding:17px 0}.lx-verses .vs-many b{font-size:36px}
.vs-one{text-align:center}.vs-book{font:italic 400 150px/1.05 ${F.didot};margin-top:36px}.vs-place{font:400 370px/1 ${F.didot};padding:0 10px 14px;background:linear-gradient(180deg,${c.goldA} 0%,${c.goldB} 48%,${c.goldC} 100%);-webkit-background-clip:text;background-clip:text;color:transparent}.vs-note{margin:40px auto 0;max-width:760px;padding-top:40px;border-top:1.5px solid ${c.gold};font:italic 400 46px/1.32 ${F.didot}}`; },
  art: dark => `<div class="lx-frame"></div>${grain(dark ? .1 : .22, dark ? 'overlay' : 'multiply')}`,
  cover(d) {
    return `${this.art(true)}${frame(`<div class="lx-caps lx-top">${named(d, `<span class="clip">${esc(d.church || 'Sermon notes')}</span>`)}<span>${esc(d.date ? `N° ${d.date.day.split(' ')[0]} · ${d.date.month}` : 'Sunday message')}</span></div>`, `
<div class="lx-center"><div class="lx-caps" style="color:${d.c.gold}">Sunday message</div>
  ${d.parts.lead ? `<div class="lx-i" data-fitw="50" style="font-size:130px;line-height:1;margin-top:46px">${esc(d.parts.lead)}</div>` : ''}
  <div class="lx-dd lx-gold" data-fitw="70" style="font-size:230px;line-height:1.02;letter-spacing:.02em;text-transform:uppercase;margin-top:10px">${esc([d.parts.accent, d.parts.tail].filter(Boolean).join(' '))}</div>
  <div class="lx-rule"><i></i><span style="font-size:26px">✦</span><i></i></div>
  ${d.hook ? `<div class="lx-i" style="font-size:50px;line-height:1.25">${rich(d.hook)}</div>` : ''}</div>`, d.preacher || d.scriptures.length ? `<div class="lx-center" style="margin-bottom:40px">${d.preacher ? `<div class="lx-caps" style="font-size:22px">${esc(d.preacher)}</div>` : ''}${d.scriptures.length ? `<div class="lx-i" style="font-size:30px;margin-top:16px;color:${d.c.soft}">${d.scriptures.map(esc).join(' · ')}</div>` : ''}</div>` : '')}`;
  },
  key(d, i) {
    const k = d.keys[i];
    return `${this.art(false)}${frame(`<div class="lx-caps lx-top">${named(d, `<span class="clip">${esc(d.church || 'Sermon notes')}</span>`)}<span>Key ${i + 1} of ${d.keys.length}</span></div>`, `
<div class="lx-dd lx-dark-gold" style="font-size:300px;line-height:.9;margin-left:-6px">${two(i + 1)}</div>
<div class="lx-dd" data-fith="330" style="font-size:104px;line-height:1.06;margin-top:40px">${rich(k.statement)}</div>
${k.line ? `<p class="lx-line">${esc(k.line)}</p>` : ''}
${k.refs.length ? `<div class="lx-refs">${k.refs.map(ref => `<span class="lx-caps"><i></i>${esc(ref)}</span>`).join('')}</div>` : ''}`, `<div class="lx-caps" style="text-align:right;color:${d.c.goldDeep};margin-bottom:40px">${d.advance} →</div>`)}`;
  },
  week(d) {
    return `${this.art(true)}${frame(`<div class="lx-caps lx-top">${named(d, `<span class="clip">${esc(d.church || 'Sermon notes')}</span>`)}<span>This week</span></div>`, `
<div class="lx-dd" data-fith="300" style="font-size:120px;line-height:1.04">${rich(d.week.statement)}</div>
<div class="lx-list" style="margin-top:50px">${d.week.actions.map((action, n) => `<div><span class="lx-dd lx-gold" style="font-size:46px;width:60px;flex:none">${['I', 'II', 'III'][n] ?? n + 1}</span><b>${esc(action)}</b></div>`).join('')}</div>
${d.week.refs.length ? `<div class="lx-i" style="border-top:1px solid rgba(207,174,106,.4);padding-top:26px;font-size:31px;color:${d.c.soft}">${d.week.refs.map(esc).join(' · ')}</div>` : ''}`, `${d.cta.title ? `<div class="lx-cta"><div style="min-width:0"><div class="lx-caps" style="font-size:24px;color:${d.c.ink}">${esc(d.cta.title)}</div>${d.cta.detail ? `<div class="lx-i" style="font-size:28px;color:${d.c.soft};margin-top:12px">${esc(d.cta.detail)}</div>` : ''}</div>${I.arrow}</div>` : ''}<div class="lx-end">${d.last === 'week' ? d.credit : `<span class="lx-caps" style="color:${d.c.gold}">${d.advance} →</span>`}</div>`)}`;
  },
  scriptures(d) {
    return `${this.art(true)}${frame(`<div class="lx-caps lx-top">${named(d, `<span class="clip">${esc(d.church || 'Sermon notes')}</span>`)}<span>${one(d) ? 'Scripture' : 'Scriptures'}</span></div>`, one(d)
      ? `<div class="lx-center lx-i" style="font-size:44px;color:${d.c.soft}">${rich(d.verses.title)}</div>${verses(d)}`
      : `<div class="lx-verses"><div class="lx-dd" data-fith="250" style="font-size:104px;line-height:1.04">${rich(d.verses.title)}</div>${verses(d, () => `<span class="lx-dd lx-gold" style="font-size:30px;flex:none">✦</span>`)}</div>`, `<div class="lx-end">${d.credit}</div>`)}`;
  },
};

/** Every creative style. The first four keep their original names and colours. */
export const SOCIAL_STYLES = {
  verdant: classic(), aurora: classic(), ember: classic(), editorial: classic(),
  luxe, bento, headline, glow, riso, blocks, groove, cinema, pinboard, notebook,
  papercut, glass, frontpage, botanical,
};
