// The study set in the six expressive creative styles. The paginated study
// layout stays the same; each style brings its colours, faces and decoration.
// Decoration sits behind the text or in the page margins, so long notes stay
// readable in images and PDFs.
import { FONT_STACKS as F } from './render-fonts.js';
import { TAPE_CLIP, squiggleImage } from './social-art.js';

// Montserrat runs wider than the study set's Arial, so its body text is set a little smaller.
const layers = ctx => ({ front: 'header,main,footer{position:relative;z-index:1}', p: ctx.pdf ? .5 : 1, body: `p,.point{font-size:${(ctx.pdf ? 18 : ctx.landscape ? 40 : 36) * .92}px}` });

export const STUDY_THEMES = {
  pinboard: ctx => {
    const { p, front, body } = layers(ctx), copyTop = ctx.pdf ? 116 : ctx.landscape ? 166 : 174;
    const tape = side => `content:'';position:absolute;z-index:2;top:${copyTop - 26 * p}px;${side}:${(ctx.pdf ? 34 : 52)}px;width:${200 * p}px;height:${54 * p}px;background-color:rgba(226,60,240,.8);background-image:repeating-linear-gradient(90deg,rgba(255,255,255,.22) 0 9px,transparent 9px 18px);clip-path:${TAPE_CLIP};transform:rotate(${side === 'left' ? -24 : 22}deg)`;
    return {
      bg: '#5f17b4', ink: '#ffffff', muted: '#efe3ff', accent: '#ffe040', fonts: ['montserrat', 'marker'],
      art: `${squiggleImage(ctx.width, ctx.height, 11, { stroke: 64 * ctx.width / 1080, count: Math.round(40 * ctx.height / 1350) })},linear-gradient(160deg,#7d2fd8,#5410a6)`,
      css: `${front}${body}.sheet{font-family:${F.montserrat}}.sheet:before{${tape('left')}}.sheet:after{${tape('right')}}
.copy{background:linear-gradient(140deg,#fff,#f8f6f1 65%,#ebe6dc);color:#151515;padding:${ctx.pdf ? '24px 26px' : '46px 50px'};box-shadow:0 ${28 * p}px ${56 * p}px rgba(35,0,70,.42);border-radius:3px}
.kicker{color:#6a1fc2;font-weight:800}h1,h2{font-family:${F.marker};font-weight:700;text-transform:uppercase;letter-spacing:.005em;color:#141414}h1{line-height:1.02;font-size:${ctx.pdf ? 50 : ctx.landscape ? 112 : 96}px}h2{line-height:1.08}
p,.point{color:#2a2a2a}.point:before{content:'';top:.55em;width:.42em;height:.42em;background:#8a2be2;border-radius:2px}
.byline{color:#6a1fc2;font-weight:700}.cover-scripture{color:#b31fc9;font-style:normal;font-weight:700}
header{color:#fff;font-weight:700}footer{color:#efe3ff;border-top-color:rgba(255,255,255,.3)}.credit{color:#fff}`,
    };
  },
  headline: ctx => {
    const { p } = layers(ctx);
    return {
      bg: '#efeadf', ink: '#111111', muted: '#4f4c45', accent: '#ff3b1a', fonts: ['poster', 'mono'],
      art: `linear-gradient(90deg,rgba(17,17,17,.08) 1.5px,transparent 1.5px) ${84 * p}px 0/${228 * p}px 100%`,
      css: `.sheet{font-family:${F.swiss}}
header{border-top:${4 * p + 1}px solid #111;border-bottom:1.5px solid #111;padding:${14 * p}px 0;font-family:${F.mono};text-transform:uppercase;color:#111}
.kicker{font-family:${F.mono};color:#ff3b1a;letter-spacing:.06em}h1,h2{font-family:${F.poster};font-weight:400;text-transform:uppercase;letter-spacing:.004em;color:#111}h1{line-height:.92}h2{line-height:.98}
.point:before{content:'';top:.5em;width:.5em;height:.5em;background:#ff3b1a}.byline{color:#111;font-weight:800}
.cover-scripture{color:#ff3b1a;font-style:normal;font-family:${F.mono};text-transform:uppercase}
footer{border-top:${4 * p + 1}px solid #111;color:#111;font-family:${F.mono};text-transform:uppercase}`,
    };
  },
  glow: ctx => {
    const { p, body } = layers(ctx);
    return {
      bg: '#0d0a26', ink: '#ffffff', muted: '#d7cff7', accent: '#ff8fc8', fonts: ['montserrat', 'serif'],
      art: 'radial-gradient(circle at 0% 0%,#7c3aedcc,transparent 46%),radial-gradient(circle at 100% 32%,#ff4fa3aa,transparent 42%),radial-gradient(circle at 8% 92%,#ff8a3d99,transparent 40%),radial-gradient(circle at 96% 100%,#22d3ee88,transparent 38%)',
      css: `${body}.sheet{font-family:${F.montserrat}}
.copy{background:rgba(255,255,255,.09);border:1.5px solid rgba(255,255,255,.24);border-radius:${44 * p}px;padding:${ctx.pdf ? '22px 26px' : '44px 50px'};box-shadow:inset 0 1.5px 0 rgba(255,255,255,.3),0 ${30 * p}px ${80 * p}px rgba(8,0,40,.3)}
.kicker{color:#ffb3dc;font-weight:700}h1,h2{font-family:${F.montserrat};font-weight:800;letter-spacing:-.03em}h1{font-family:${F.serif};font-style:italic;font-weight:500;color:#ffd7f3;letter-spacing:-.02em}
.byline{color:#fff;font-weight:700}.cover-scripture{color:#ffb08a}footer{border-top-color:rgba(255,255,255,.22)}`,
    };
  },
  riso: ctx => {
    const { p, front, body } = layers(ctx);
    return {
      bg: '#f3eee2', ink: '#22306b', muted: '#4b5694', accent: '#ff4fa3', fonts: ['condensed', 'mono', 'montserrat', 'futura'], art: 'linear-gradient(transparent,transparent)',
      css: `${front}${body}.sheet{font-family:${F.montserrat}}.series{background:#f3eee2;padding:${4 * p}px ${10 * p}px}
.sheet:before{content:'';position:absolute;z-index:0;right:${-ctx.width * .2}px;top:${-ctx.width * .16}px;width:${ctx.width * .5}px;height:${ctx.width * .5}px;border-radius:50%;background:radial-gradient(circle,#ff4fa3 0 44%,transparent 47%) 0 0/${19 * p}px ${19 * p}px;mix-blend-mode:multiply;opacity:.7}
.sheet:after{content:'';position:absolute;z-index:0;left:0;right:0;top:0;height:${10 * p}px;background:#1f4fd8}
.kicker{font-family:${F.mono};color:#ff4fa3}h1,h2{font-family:${F.condensed};font-weight:800;text-transform:uppercase;letter-spacing:.005em;color:#1f4fd8;text-shadow:${7 * p}px ${5 * p}px 0 rgba(255,79,163,.8)}h1{line-height:.95}h2{line-height:1}
.point:before{content:'';top:.4em;width:.55em;height:.55em;border:${4 * p}px solid #ff4fa3}
.byline{font-family:${F.futura};font-weight:700;color:#1f4fd8}.cover-scripture{font-family:${F.mono};font-style:normal;color:#ff4fa3;text-transform:uppercase}
header,footer{font-family:${F.mono};text-transform:uppercase;color:#1f4fd8}footer{border-top-color:rgba(31,79,216,.35)}.credit{color:#1f4fd8}`,
    };
  },
  notebook: ctx => {
    const { p, body } = layers(ctx), pitch = 64 * p, margin = ctx.pdf ? 70 : 130, hole = 24 * p, holeX = ctx.pdf ? 32 : 56;
    const holes = [.185, .5, .815].map(y => `radial-gradient(circle at ${holeX}px ${Math.round(y * ctx.height)}px,#e7e1d3 0 ${hole}px,transparent ${hole + 1}px)`).join(',');
    return {
      bg: '#fffdf5', ink: '#1f2a44', muted: '#55607d', accent: '#e0453a', fonts: ['marker', 'hand', 'montserrat'],
      art: `${holes},linear-gradient(90deg,transparent ${margin}px,#f3a1a1 ${margin}px ${margin + 3}px,transparent ${margin + 3}px),repeating-linear-gradient(180deg,transparent 0 ${pitch - 2}px,#cfe0f4 ${pitch - 2}px ${pitch}px)`,
      css: `${body}.sheet{font-family:${F.montserrat};padding-left:${margin + (ctx.pdf ? 30 : 44)}px}
.kicker{font-family:${F.hand};font-weight:700;text-transform:none;letter-spacing:0;color:#e0453a;font-size:${ctx.pdf ? 17 : 32}px}
h1,h2{font-family:${F.marker};font-weight:700;color:#161616;letter-spacing:0}h1{line-height:1.04;font-size:${ctx.pdf ? 52 : ctx.landscape ? 116 : 100}px}h2{line-height:1.1}
.point:before{color:#e0453a}.byline{font-family:${F.hand};font-weight:700;color:#1d3a8f}.cover-scripture{font-family:${F.hand};font-style:normal;color:#d23c3c}
header{font-family:${F.hand};font-weight:700;color:#1d3a8f}footer{border-top-color:#cfe0f4}`,
    };
  },
  luxe: ctx => {
    const { p, body } = layers(ctx);
    return {
      bg: '#0c0b09', ink: '#f3ead8', muted: '#b9ad95', accent: '#cfae6a', fonts: ['didot', 'montserrat'],
      art: 'radial-gradient(ellipse at 50% 35%,#1d1a15,#0c0b09 72%)',
      css: `${body}.sheet{font-family:${F.montserrat}}
.sheet:before,.sheet:after{content:'';position:absolute;pointer-events:none;border:1.5px solid rgba(207,174,106,.6);inset:${44 * p}px}.sheet:after{inset:${54 * p}px;border-width:1px;border-color:rgba(207,174,106,.3)}
.kicker{color:#cfae6a;letter-spacing:.3em;font-weight:600}h1,h2{font-family:${F.didot};font-weight:400;letter-spacing:0}h1{color:#e9cf8f;line-height:1.04}
.cover .copy{text-align:center;align-items:center}.point:before{content:'✦';font-size:.55em;top:.5em;color:#cfae6a}
.byline{text-transform:uppercase;letter-spacing:.2em;color:#f3ead8}.cover-scripture{font-family:${F.didot};color:#cfae6a}
header{letter-spacing:.24em;text-transform:uppercase;color:#cfae6a}footer{border-top-color:rgba(207,174,106,.4)}.credit{color:#d8ccb2}`,
    };
  },
};
