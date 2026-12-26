// The study set in every creative style. The paginated study layout stays the
// same; each style brings its colours, faces and decoration. Decoration sits
// behind the text or in the page margins, so long notes stay readable in
// images and PDFs.
import { bands, blockWall, branch, glassField, hills, paperCloud, paperSun, rays, stars } from './creative-scenery.js';
import { FONT_STACKS as F } from './render-fonts.js';
import { TAPE_CLIP, alpha, corkCrumbs, mix, noise, squiggleImage, svgImage } from './social-art.js';

// Montserrat runs wider than the study set's Arial, so its body text is set a little smaller.
const layers = ctx => ({ front: 'header,main,footer{position:relative;z-index:1}', p: ctx.pdf ? .5 : 1, body: `p,.point{font-size:${(ctx.pdf ? 18 : ctx.landscape ? 40 : 36) * .92}px}` });
/** The page colour comes after the art, so it shows if a picture is missing. */
const photo = (picture, shade) => `${shade}${picture ? `,url(${picture}) var(--pan,50%) 50%/cover no-repeat` : ''}`;
const pad = ctx => ctx.pdf ? 56 : ctx.landscape ? 72 : 80;

// The original four differ only in colour. Their own looks are the ones they have always had.
const classic = look => ({ picture, ...ctx }) => {
  const { c } = ctx;
  if (ctx.own) return look;
  const art = picture ? photo(picture, `linear-gradient(180deg,${alpha(c.deep, .5)},${alpha(c.deep, .74)})`) : `radial-gradient(ellipse at -10% 100%,${c.glowA},transparent 55%),repeating-linear-gradient(115deg,transparent 0 190px,${c.stripe} 190px 230px)`;
  return { bg: c.bg, ink: c.ink, muted: c.muted, accent: c.pop, art, sans: look.sans, pan: Boolean(picture) };
};

export const STUDY_THEMES = {
  verdant: classic({ bg: '#123a2b', ink: '#f1f1d8', muted: '#c2d4ae', accent: '#ddeb9b', art: 'radial-gradient(ellipse at -10% 100%,#76874388,transparent 55%),repeating-linear-gradient(115deg,transparent 0 190px,#a8b85412 190px 230px)' }),
  aurora: classic({ bg: '#09221c', ink: '#eef4e5', muted: '#b7ccbf', accent: '#bae2cb', art: 'radial-gradient(ellipse at 90% 100%,#82c2a588,transparent 60%),repeating-linear-gradient(90deg,transparent 0 90px,#87bc9b16 100px 160px)' }),
  ember: classic({ bg: '#201c1a', ink: '#fff2df', muted: '#dbbeb1', accent: '#ffbd89', art: 'radial-gradient(ellipse at 0% 0%,#a3462599,transparent 58%),radial-gradient(#ee683e55 1.5px,transparent 2px)', size: 'background-size:auto,9px 9px;', sans: true }),
  editorial: classic({ bg: '#f3eee2', ink: '#302e24', muted: '#696957', accent: '#526347', art: 'linear-gradient(135deg,#e1e6ce66,transparent 60%)' }),
  luxe: ctx => {
    const { p, body } = layers(ctx), { c } = ctx;
    return {
      bg: c.dark, ink: c.ink, muted: c.soft, accent: c.gold, fonts: ['didot', 'montserrat'], pan: Boolean(ctx.picture),
      art: ctx.picture ? photo(ctx.picture, `linear-gradient(${alpha(c.dark, .72)},${alpha(c.dark, .78)})`) : `radial-gradient(ellipse at 50% 35%,${c.light},${c.dark} 72%)`,
      css: `${body}.sheet{font-family:${F.montserrat}}
.sheet:before,.sheet:after{content:'';position:absolute;pointer-events:none;border:1.5px solid rgba(207,174,106,.6);inset:${44 * p}px}.sheet:after{inset:${54 * p}px;border-width:1px;border-color:rgba(207,174,106,.3)}
.kicker{color:${c.gold};letter-spacing:.3em;font-weight:600}h1,h2{font-family:${F.didot};font-weight:400;letter-spacing:0}h1{color:#e9cf8f;line-height:1.04}
.cover .copy{text-align:center;align-items:center}.point:before{content:'✦';font-size:.55em;top:.5em;color:${c.gold}}
.byline{text-transform:uppercase;letter-spacing:.2em;color:${c.ink}}.cover-scripture{font-family:${F.didot};color:${c.gold}}
header{letter-spacing:.24em;text-transform:uppercase;color:${c.gold}}footer{border-top-color:rgba(207,174,106,.4)}.credit{color:#d8ccb2}`,
    };
  },
  bento: ctx => {
    const { p, body } = layers(ctx), { c } = ctx, r = 46 * p, inset = ctx.pdf ? '26px 30px' : '50px 54px';
    return {
      bg: c.bg, ink: c.ink, muted: c.ink, accent: c.pop, fonts: ['montserrat', 'serif'], art: 'linear-gradient(transparent,transparent)',
      css: `${body}.sheet{font-family:${F.montserrat};padding:${ctx.pdf ? 40 : 56}px}.copy{background:${c.tile};border-radius:${r}px;padding:${inset}}.cover .copy{background:radial-gradient(circle at 104% -6%,${alpha(c.heroPop, .24)} 0 ${ctx.width * .28}px,transparent ${ctx.width * .28 + 1}px),${c.hero};color:${c.onHero}}
.kicker{align-self:flex-start;background:${c.pop};color:${c.onPop};padding:${12 * p}px ${22 * p}px;border-radius:99px;text-transform:none;letter-spacing:0;font-weight:700}h1,h2{font-family:${F.montserrat};font-weight:750;letter-spacing:-.04em}h1{font-family:${F.serif};font-style:italic;font-weight:500;color:${c.heroPop};letter-spacing:-.035em}
.point:before{content:'';top:.52em;width:.5em;height:.5em;border-radius:50%;background:${mix(c.pop, c.tile, .1)}}.byline{color:inherit;font-weight:700}.cover-scripture{color:${c.heroPop};font-style:normal;font-weight:600}
header{font-weight:700;padding:0 ${20 * p}px}.series{text-transform:none;letter-spacing:0;font-size:1em}footer{border-top:0;padding:0 ${20 * p}px;font-weight:600}`,
    };
  },
  headline: ctx => {
    const { p } = layers(ctx), { c } = ctx;
    return {
      bg: c.paper, ink: ctx.own ? '#111111' : c.ink, muted: ctx.own ? '#4f4c45' : c.ink, accent: c.pop, fonts: ['poster', 'mono'],
      art: `linear-gradient(90deg,${ctx.own ? 'rgba(17,17,17,.08)' : alpha(c.ink, .08)} 1.5px,transparent 1.5px) ${84 * p}px 0/${228 * p}px 100%`,
      css: `.sheet{font-family:${F.swiss}}
header{border-top:${4 * p + 1}px solid ${c.ink};border-bottom:1.5px solid ${c.ink};padding:${14 * p}px 0;font-family:${F.mono};text-transform:uppercase;color:${c.ink}}
.kicker{font-family:${F.mono};color:${c.pop};letter-spacing:.06em}h1,h2{font-family:${F.poster};font-weight:400;text-transform:uppercase;letter-spacing:.004em;color:${c.ink}}h1{line-height:.92}h2{line-height:.98}
.point:before{content:'';top:.5em;width:.5em;height:.5em;background:${c.pop}}.byline{color:${c.ink};font-weight:800}
.cover-scripture{color:${c.pop};font-style:normal;font-family:${F.mono};text-transform:uppercase}
footer{border-top:${4 * p + 1}px solid ${c.ink};color:${c.ink};font-family:${F.mono};text-transform:uppercase}`,
    };
  },
  glow: ctx => {
    const { p, body } = layers(ctx), { c } = ctx, [one, two, three, four] = c.a;
    return {
      bg: c.bg, ink: '#ffffff', muted: c.muted, accent: ctx.own ? '#ff8fc8' : c.shine[2], fonts: ['montserrat', 'serif'],
      art: `radial-gradient(circle at 0% 0%,${one}cc,transparent 46%),radial-gradient(circle at 100% 32%,${two}aa,transparent 42%),radial-gradient(circle at 8% 92%,${three}99,transparent 40%),radial-gradient(circle at 96% 100%,${four}88,transparent 38%)`,
      css: `${body}.sheet{font-family:${F.montserrat}}
.copy{background:${ctx.own ? 'rgba(255,255,255,.09)' : `linear-gradient(rgba(255,255,255,.08),rgba(255,255,255,.08)),rgba(${c.shade},.3)`};border:1.5px solid rgba(255,255,255,.24);border-radius:${44 * p}px;padding:${ctx.pdf ? '22px 26px' : '44px 50px'};box-shadow:inset 0 1.5px 0 rgba(255,255,255,.3),0 ${30 * p}px ${80 * p}px rgba(${c.shade},.3)}
.kicker{color:${ctx.own ? '#ffb3dc' : c.shine[1]};font-weight:700}h1,h2{font-family:${F.montserrat};font-weight:800;letter-spacing:-.03em}h1{font-family:${F.serif};font-style:italic;font-weight:500;color:${c.shine[1]};letter-spacing:-.02em}
.byline{color:#fff;font-weight:700}.cover-scripture{color:${c.shine[2]}}footer{border-top-color:rgba(255,255,255,.22)}`,
    };
  },
  riso: ctx => {
    const { p, front, body } = layers(ctx), { c } = ctx;
    return {
      bg: c.paper, ink: c.ink, muted: c.soft, accent: c.warmText, fonts: ['condensed', 'mono', 'montserrat', 'futura'], art: 'linear-gradient(transparent,transparent)',
      css: `${front}${body}.sheet{font-family:${F.montserrat}}.series{background:${c.paper};padding:${4 * p}px ${10 * p}px}
.sheet:before{content:'';position:absolute;z-index:0;right:${-ctx.width * .2}px;top:${-ctx.width * .16}px;width:${ctx.width * .5}px;height:${ctx.width * .5}px;border-radius:50%;background:radial-gradient(circle,${c.warm} 0 44%,transparent 47%) 0 0/${19 * p}px ${19 * p}px;mix-blend-mode:multiply;opacity:.7}
.sheet:after{content:'';position:absolute;z-index:0;left:0;right:0;top:0;height:${10 * p}px;background:${c.cool}}
.kicker{font-family:${F.mono};color:${c.warmText}}h1,h2{font-family:${F.condensed};font-weight:800;text-transform:uppercase;letter-spacing:.005em;color:${c.cool};text-shadow:${7 * p}px ${5 * p}px 0 ${alpha(c.warm, .8)}}h1{line-height:.95}h2{line-height:1}
.point:before{content:'';top:.4em;width:.55em;height:.55em;border:${4 * p}px solid ${c.warm}}
.byline{font-family:${F.futura};font-weight:700;color:${c.cool}}.cover-scripture{font-family:${F.mono};font-style:normal;color:${c.warmText};text-transform:uppercase}
header,footer{font-family:${F.mono};text-transform:uppercase;color:${c.cool}}footer{border-top-color:${alpha(c.cool, .35)}}.credit{color:${c.cool}}`,
    };
  },
  blocks: ctx => {
    const { front, body } = layers(ctx), { c } = ctx, columns = ctx.landscape ? 16 : 12, size = ctx.width / columns;
    return {
      bg: c.paper, ink: c.ink, muted: c.ink, accent: c.pop, fonts: ['futura', 'montserrat'], art: `${svgImage(ctx.width, size, blockWall(0, 0, columns, 1, size, c.tiles, c.seed))} 0 0/100% ${size}px no-repeat`,
      css: `${front}${body}.sheet{font-family:${F.montserrat};padding-top:${size + (ctx.pdf ? 34 : 50)}px}
.kicker{color:${c.pop};text-transform:none;letter-spacing:0;font-weight:800}h1,h2{font-family:${F.futura};font-weight:700;letter-spacing:-.03em}h1{color:${c.pop};line-height:.98}h2{line-height:1.04}
.point:before{content:'';top:.44em;width:.56em;height:.56em;background:${c.pop}}.point:nth-of-type(3n+1):before{border-radius:50%}.point:nth-of-type(3n+2):before{border-radius:0 100% 0 0}.byline{color:${c.ink};font-weight:800}.cover-scripture{font-style:normal;font-weight:700;color:${c.ink}}
header{font-weight:700}.series{text-transform:none;letter-spacing:0;font-size:1em}footer{border-top:${ctx.pdf ? 3 : 6}px solid ${c.ink};font-weight:600}`,
    };
  },
  groove: ctx => {
    const { p, front, body } = layers(ctx), { c } = ctx, band = 15 * p + 1, stripes = c.bands.map((color, i) => `${color} ${i * band}px ${(i + 1) * band}px`).join(','), corner = ctx.width * (ctx.landscape ? .16 : .26);
    return {
      bg: c.bg, ink: c.ink, muted: c.ink, accent: c.pop, fonts: ['serif', 'montserrat'],
      art: `linear-gradient(180deg,${stripes},transparent ${c.bands.length * band}px),${svgImage(ctx.width, ctx.height, `${rays(ctx.width, ctx.height, Math.hypot(ctx.width, ctx.height) * 1.1, 34, c.ray, c.rayFade)}${bands(ctx.width, ctx.height, corner, corner / 9, c.bands, c.bg)}`)}`,
      css: `${front}${body}.sheet{font-family:${F.montserrat};padding-top:${c.bands.length * band + (ctx.pdf ? 34 : 50)}px}
.kicker{color:${c.pop};text-transform:none;letter-spacing:0;font-weight:800}h1,h2{font-family:${F.serif};font-style:italic;font-weight:900;letter-spacing:-.04em}h1{color:${c.pop};line-height:.96}h2{line-height:1.02}
.point:before{content:'';top:.52em;width:.5em;height:.5em;border-radius:50%;background:${c.pop}}.byline{color:${c.ink};font-weight:800}.cover-scripture{font-family:${F.serif};font-weight:500}
header{font-weight:700}.series{text-transform:none;letter-spacing:0;font-size:1em}footer{border-top:0;font-weight:600;padding-right:${corner * .9}px}`,
    };
  },
  cinema: ctx => {
    const { body } = layers(ctx), { c } = ctx, bar = ctx.pdf ? 62 : ctx.landscape ? 92 : 108, side = ctx.pdf ? 56 : ctx.landscape ? 110 : 80;
    return {
      bg: c.deep, ink: '#ffffff', muted: 'rgba(255,255,255,.86)', line: '#ffffff', accent: c.pop, fonts: ['montserrat', 'serif'], pan: true,
      art: photo(ctx.picture, `linear-gradient(${alpha(c.deep, .58)},${alpha(c.deep, .74)})`),
      css: `${body}.sheet{font-family:${F.montserrat};padding:0 ${side}px;gap:0}.copy{padding:${ctx.pdf ? 30 : 52}px 0}header,footer{margin:0 -${side}px;padding:0 ${side}px;background:#050506;height:${bar}px}footer{border-top:0;align-content:center;height:auto;min-height:${bar}px;padding-top:${ctx.pdf ? 12 : 20}px;padding-bottom:${ctx.pdf ? 12 : 20}px}
header{letter-spacing:.14em;text-transform:uppercase;font-weight:600}.kicker{letter-spacing:.24em;font-weight:700}h1,h2{font-family:${F.montserrat};letter-spacing:-.035em}h1{font-weight:800;text-transform:uppercase;letter-spacing:-.01em}h2{font-weight:300}
.byline{color:#fff;font-weight:600}.cover-scripture{font-family:${F.serif};font-weight:400}`,
    };
  },
  pinboard: ctx => {
    const { p, front, body } = layers(ctx), { c } = ctx, copyTop = ctx.pdf ? 116 : ctx.landscape ? 166 : 174;
    const tape = side => `content:'';position:absolute;z-index:2;top:${copyTop - 26 * p}px;${side}:${(ctx.pdf ? 34 : 52)}px;width:${200 * p}px;height:${54 * p}px;background-color:rgba(${c.tapeRGB},.8);background-image:repeating-linear-gradient(90deg,rgba(255,255,255,.22) 0 9px,transparent 9px 18px);clip-path:${TAPE_CLIP};transform:rotate(${side === 'left' ? -24 : 22}deg)`;
    const board = c.cork ? svgImage(ctx.width, ctx.height, corkCrumbs(ctx.width, ctx.height, 11)) : squiggleImage(ctx.width, ctx.height, 11, { color: c.worm, stroke: 64 * ctx.width / 1080, count: Math.round(40 * ctx.height / 1350) }), onBoard = c.cork ? '#3a1f0c' : '#fff';
    return {
      bg: ctx.own ? '#5f17b4' : c.b, ink: ctx.own ? '#ffffff' : onBoard, muted: c.cork ? onBoard : c.soft, accent: ctx.own ? '#ffe040' : c.text, fonts: ['montserrat', 'marker'],
      art: `${board},linear-gradient(160deg,${c.a},${c.b})`,
      css: `${front}${body}.sheet{font-family:${F.montserrat}}.sheet:before{${tape('left')}}.sheet:after{${tape('right')}}
.copy{background:linear-gradient(140deg,#fff,#f8f6f1 65%,#ebe6dc);color:#151515;padding:${ctx.pdf ? '24px 26px' : '46px 50px'};box-shadow:0 ${28 * p}px ${56 * p}px rgba(${c.shade},.42);border-radius:3px}
.kicker{color:${c.text};font-weight:800}h1,h2{font-family:${F.marker};font-weight:700;text-transform:uppercase;letter-spacing:.005em;color:#141414}h1{line-height:1.02;font-size:${ctx.pdf ? 50 : ctx.landscape ? 112 : 96}px}h2{line-height:1.08}
p,.point{color:#2a2a2a}.point:before{content:'';top:.55em;width:.42em;height:.42em;background:${c.bullet};border-radius:2px}
.byline{color:${c.text};font-weight:700}.cover-scripture{color:${c.hot};font-style:normal;font-weight:700}
header{color:${onBoard};font-weight:700}footer{color:${c.cork ? onBoard : c.soft};border-top-color:${c.cork ? 'rgba(58,31,12,.35)' : 'rgba(255,255,255,.3)'}}.credit{color:${onBoard}}`,
    };
  },
  notebook: ctx => {
    const { p, body } = layers(ctx), { c } = ctx, pitch = 64 * p, margin = ctx.pdf ? 70 : 130, hole = 24 * p, holeX = ctx.pdf ? 32 : 56;
    const holes = [.185, .5, .815].map(y => `radial-gradient(circle at ${holeX}px ${Math.round(y * ctx.height)}px,${c.hole} 0 ${hole}px,transparent ${hole + 1}px)`).join(',');
    const rules = c.lines === 'plain' ? noise(.6, .7) : c.lines === 'grid' ? `repeating-linear-gradient(180deg,transparent 0 ${pitch / 2 - 2}px,${c.rule} ${pitch / 2 - 2}px ${pitch / 2}px),repeating-linear-gradient(90deg,transparent 0 ${pitch / 2 - 2}px,${c.rule} ${pitch / 2 - 2}px ${pitch / 2}px)` : `repeating-linear-gradient(180deg,transparent 0 ${pitch - 2}px,${c.rule} ${pitch - 2}px ${pitch}px)`;
    const edge = c.lines === 'legal' ? `linear-gradient(90deg,transparent ${margin - 9 * p}px,${c.margin} ${margin - 9 * p}px ${margin - 6 * p}px,transparent ${margin - 6 * p}px ${margin}px,${c.margin} ${margin}px ${margin + 3}px,transparent ${margin + 3}px)` : `linear-gradient(90deg,transparent ${margin}px,${c.margin} ${margin}px ${margin + 3}px,transparent ${margin + 3}px)`;
    return {
      bg: c.paper, ink: c.ink, muted: c.muted, accent: c.red, fonts: ['marker', 'hand', 'montserrat'],
      art: `${holes},${edge},${rules}`,
      css: `${body}.sheet{font-family:${F.montserrat};padding-left:${margin + (ctx.pdf ? 30 : 44)}px}
.kicker{font-family:${F.hand};font-weight:700;text-transform:none;letter-spacing:0;color:${c.red};font-size:${ctx.pdf ? 17 : 32}px}
h1,h2{font-family:${F.marker};font-weight:700;color:${c.marker};letter-spacing:0}h1{line-height:1.04;font-size:${ctx.pdf ? 52 : ctx.landscape ? 116 : 100}px}h2{line-height:1.1}
.point:before{color:${c.red}}.byline{font-family:${F.hand};font-weight:700;color:${c.pen}}.cover-scripture{font-family:${F.hand};font-style:normal;color:${c.redInk}}
header{font-family:${F.hand};font-weight:700;color:${c.pen}}footer{border-top-color:${c.lines === 'plain' ? alpha(c.ink, .3) : c.rule}}`,
    };
  },
  papercut: ctx => {
    const { p, front, body } = layers(ctx), { c } = ctx, w = ctx.width, h = ctx.height, ground = ctx.landscape ? .8 : .86, moon = c.dark ? .055 : .1;
    // Stars keep to the margins, off the words in the header.
    const edge = .8 * pad(ctx), night = c.stars ? stars(w, h * .3, 80, c.stars, c.seed, [edge / w, edge / (h * .3), 1 - edge / w]) : '';
    return {
      bg: c.sky[1], ink: c.ink, muted: c.ink, line: c.onHill, accent: c.tag, fonts: ['futura', 'montserrat'],
      art: `${svgImage(w, h, `${night}${paperSun('p', w * .87, h * .055, Math.max(w, h) * moon, c.sun)}${c.cloud ? paperCloud('p', w * .64, h * .012, w * .16, c.cloud) : ''}${hills('p', w, h, ground, c.hills, c.seed, { waves: c.waves })}`)} 0 0/100% 100%,linear-gradient(180deg,${c.sky[0]},${c.sky[1]} 78%)`,
      css: `${front}${body}.sheet{font-family:${F.montserrat}}.copy{background:${c.card};color:${c.onCard};border-radius:${26 * p}px;padding:${ctx.pdf ? '24px 28px' : '46px 52px'};box-shadow:0 ${20 * p}px ${34 * p}px rgba(${c.shade},.3)}
.kicker{color:${c.tag};font-weight:800;text-transform:none;letter-spacing:0}h1,h2{font-family:${F.futura};font-weight:700;letter-spacing:-.02em;text-transform:uppercase}h1{line-height:1}h2{line-height:1.05}
.point:before{content:'';top:.5em;width:.5em;height:.5em;border-radius:50%;background:${c.tag}}.byline{color:inherit;font-weight:800}.cover-scripture{font-style:normal;font-weight:700}
header{font-weight:700${c.dark ? `;padding-right:${ctx.width * .13 + Math.max(w, h) * moon - pad(ctx) + 26 * p}px` : ''}}.series{text-transform:none;letter-spacing:0;font-size:1em}footer{color:${c.onHill};border-top:0;font-weight:600;padding-top:${ctx.pdf ? 34 : 54}px}.credit{color:${c.onHill}}`,
    };
  },
  glass: ctx => {
    const { p, front, body } = layers(ctx), { c } = ctx, w = ctx.width, h = ctx.height, edge = ctx.pdf ? 22 : 38;
    return {
      bg: c.lead, ink: c.ink, muted: c.soft, accent: c.gold, fonts: ['didot', 'montserrat'],
      art: `${svgImage(w, h, glassField(w, h, w / 2, h * .42, c.glass, c.lead, c.seed, { inner: Math.min(w, h) * .4, step: 128 * (ctx.pdf ? .7 : 1), line: 9 * p + 1 }))} 0 0/100% 100%`,
      css: `${front}${body}.sheet{font-family:${F.montserrat};padding:${pad(ctx) + edge * .7}px ${pad(ctx) + edge}px}.sheet:before{content:'';position:absolute;inset:${edge}px;background:linear-gradient(180deg,${c.panel[0]},${c.panel[1]});border:${5 * p}px solid ${c.gold};box-shadow:0 0 0 ${10 * p}px ${c.lead}}.sheet:after{content:'';position:absolute;inset:${edge + 16 * p}px;border:1px solid ${alpha(c.gold, .5)};pointer-events:none}
.cover .copy{text-align:center;align-items:center}.kicker{color:${c.gold};font-weight:700}h1,h2{font-family:${F.didot};font-weight:400;letter-spacing:0}h1{color:${c.gold};line-height:1.04}h2{line-height:1.1}
.point:before{content:'✦';font-size:.55em;top:.5em}.byline{color:${c.ink};font-weight:700}.cover-scripture{font-family:${F.didot}}header{font-weight:600;color:${c.gold}}footer{border-top-color:${alpha(c.gold, .45)}}`,
    };
  },
  frontpage: ctx => {
    const { p } = layers(ctx), { c } = ctx, size = (ctx.pdf ? 18 : ctx.landscape ? 40 : 36) * 1.1;
    return {
      bg: c.paper, ink: c.ink, muted: c.ink, accent: c.pop, fonts: [], art: noise(c.grain * .4, .8),
      css: `.sheet{font-family:${F.news}}header{border-bottom:${5 * p}px double ${c.ink};padding-bottom:${14 * p}px;font-weight:700;font-size:${ctx.pdf ? 17 : 34}px}.series{text-transform:none;letter-spacing:0;font-size:.72em}
.kicker{align-self:flex-start;background:${c.ink};color:${c.paper};padding:${9 * p}px ${17 * p}px;text-transform:none;letter-spacing:0;font:700 ${ctx.pdf ? 12 : 23}px/1.2 Arial,Helvetica,sans-serif}h1,h2{font-family:${F.news};font-weight:700;letter-spacing:-.035em}h1{line-height:.94}h2{line-height:1;padding-bottom:${16 * p}px;border-bottom:${2 * p}px solid ${c.ink}}
p,.point{font-size:${size}px;line-height:1.36}.point:before{content:'';top:.46em;width:.46em;height:.46em;background:${c.pop}}.byline{color:${c.ink};font-weight:700;font-size:${ctx.pdf ? 23 : 40}px}.cover-scripture{font-size:${ctx.pdf ? 24 : 42}px}
footer{border-top:${2 * p}px solid ${c.ink};font-family:Arial,Helvetica,sans-serif}`,
    };
  },
  botanical: ctx => {
    const { p, front, body } = layers(ctx), { c } = ctx, w = ctx.width, h = ctx.height, k = ctx.pdf ? .4 : .66, [a, b, light, deep] = c.leaves;
    const corner = (x, y, angle, flip) => [[-34, 400, 'round', light, 6, 1.6, 20], [36, 380, 'round', a, 6, 1.5, -24], [-12, 440, 'fern', deep, 15, 1.1, 24], [14, 420, 'long', b, 8, 1.25, -18]].map(([turn, length, leaf, color, count, size, bend]) => branch(x, y, angle + turn * flip, length * k, { leaf, color, count, size: size * k, bend: bend * flip, opacity: .5 })).join('');
    return {
      bg: c.bg, ink: c.ink, muted: c.soft, accent: c.pop, fonts: ['montserrat', 'serif'],
      art: `${svgImage(w, h, corner(w + 40 * p, h + 40 * p, -138, 1) + corner(w + 40 * p, -52 * p, 134, -1))} 0 0/100% 100%,radial-gradient(ellipse at 50% 42%,${c.light},${c.bg} 78%)`,
      css: `${front}${body}.sheet{font-family:${F.montserrat}}header,footer{padding-right:${ctx.pdf ? 92 : 168}px}
.kicker{color:${c.soft};font-weight:650}h1,h2{letter-spacing:-.03em}h1{font-family:${F.serif};font-style:italic;font-weight:350;color:${c.pop};letter-spacing:-.045em}h2{font-family:${F.montserrat};font-weight:500}
.point:before{content:'';top:.5em;width:.5em;height:.5em;border-radius:0 100% 0 100%;background:${c.pop}}.byline{color:${c.ink};font-weight:700}.cover-scripture{font-family:${F.serif};font-weight:400}footer{border-top-color:${alpha(c.ink, .2)}}`,
    };
  },
};
