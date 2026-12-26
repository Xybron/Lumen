// Every creative style and its backgrounds: the one list behind the picker, the
// station's checks and the renderers. A set saves only the two ids. The first
// background of a style is the look it opens with, and what a missing or unknown
// id falls back to, so a saved set never loses its design. Never rename an id.
//
// `colors` is what a style's renderer reads: the first background carries the
// full palette and the others only what they change. `picture` names a file in
// public/backgrounds. `swatch` and `ink` paint the small samples around the app; a
// style can draw its swatches from each palette with `sample` instead. Samples carry
// a title, so whatever decorates them keeps to the corners and edges.

const classic = colors => ({ grain: .13, blend: 'overlay', ...colors });
const paper = colors => ({ grain: .22, blend: 'multiply', ...colors });
const GEORGIA = 'Georgia,serif', MARKER = "'Marker Felt','Lumen Marker Lookalike','Ink Free','Segoe Print',cursive", HAND = "'Noteworthy','Lumen Hand Lookalike','Segoe Print','Ink Free',cursive";
const POSTER = "Impact,'Arial Narrow',sans-serif", FUTURA = "'Futura','Century Gothic',Impact,sans-serif", DIDOT = "Didot,'Lumen Didot Lookalike','Bodoni MT',Georgia,serif";
const SANS = "'Lumen Montserrat',Inter,Arial,sans-serif", SERIF = "'Lumen Serif',Georgia,serif", NEWS = "'Times New Roman',Times,serif";

const SAMPLES = {
  bento: c => `radial-gradient(circle at 100% 0,${c.pop} 0 17%,transparent 17.5%),${c.hero}`,
  riso: c => `radial-gradient(circle at 94% 5%,${c.warm} 0 14%,transparent 14.5%),radial-gradient(circle at 5% 100%,${c.cool} 0 15%,transparent 15.5%),${c.paper}`,
  blocks: c => `linear-gradient(${c.tiles[0]} 0 25%,${c.tiles[2]} 0 50%,${c.tiles[1]} 0 75%,${c.tiles[4]} 0) 100% 0/9% 100% no-repeat,${c.paper}`,
  groove: c => `radial-gradient(circle at 100% 0,${[c.core, ...c.bands.toReversed()].map((color, n) => `${color} 0 ${6 + n * 3}%`).join(',')},transparent 21.5%),${c.bg}`,
  pinboard: c => `radial-gradient(circle at 90% 8%,${c.worm} 0 5%,transparent 5.5%),linear-gradient(160deg,${c.a},${c.b})`,
  papercut: c => `radial-gradient(ellipse 75% 12% at 20% 100%,${c.hills[0]} 0 99%,transparent),radial-gradient(ellipse 75% 17% at 90% 100%,${c.hills[1]} 0 99%,transparent),radial-gradient(circle at 94% 5%,${c.sun[1]} 0 14%,transparent 14.5%),linear-gradient(180deg,${c.sky})`,
  glass: c => `linear-gradient(${c.panel}) 50%/85% 89% no-repeat,conic-gradient(from 12deg,${[...c.glass, c.glass[0]]})`,
  frontpage: c => `linear-gradient(180deg,${c.ink} 0 3.5%,transparent 0 5%,${c.ink} 0 5.8%,transparent 0),${c.paper}`,
  botanical: c => `radial-gradient(ellipse 24% 14% at 97% 3%,${c.leaves[1]} 0 98%,transparent),radial-gradient(ellipse 18% 17% at 82% 0,${c.leaves[0]} 0 98%,transparent),radial-gradient(ellipse 22% 11% at 2% 99%,${c.leaves[3]} 0 98%,transparent),${c.light}`,
};
const STYLES = [
  // ---- Classic ---------------------------------------------------------------
  { id: 'verdant', name: 'Verdant', group: 'Classic', font: GEORGIA, backgrounds: [
    { id: 'rays', name: 'Rays', swatch: 'linear-gradient(130deg,#123a2b,#46592b)', ink: '#f1f1d8', colors: classic({ bg: '#123a2b', deep: '#0c2b1f', ink: '#f4f2da', muted: '#b9cca5', pop: '#d8f07c', onPop: '#10301f', glowA: 'rgba(118,135,67,.62)', glowB: 'rgba(216,240,124,.13)', stripe: 'rgba(168,184,84,.06)' }) },
    { id: 'palm', name: 'Palm Shade', picture: 'palm-shade', swatch: 'linear-gradient(145deg,#4d7a56,#162b1f 60%,#030b09)', ink: '#f1f6e4', colors: { bg: '#1d3525', deep: '#0b1a13', muted: '#c4d8b8' } },
    { id: 'marble', name: 'Marble', picture: 'verde', swatch: 'linear-gradient(70deg,#143d2f,#0b291f 60%,#1e4739)', ink: '#f6ecd0', colors: { bg: '#133a2d', deep: '#0a241b', ink: '#f8f1dc', muted: '#c9cfae', pop: '#efd189', onPop: '#2a1c05' } },
    { id: 'pine', name: 'Pine', swatch: 'linear-gradient(150deg,#0f3a34,#06201d)', ink: '#eaf6e6', colors: { bg: '#0d3630', deep: '#051d1a', ink: '#eff7ea', muted: '#a3c4b4', pop: '#b9f0a0', onPop: '#0b2a1f', glowA: 'rgba(56,128,108,.55)', glowB: 'rgba(185,240,160,.12)', stripe: 'rgba(120,190,160,.05)' } },
    { id: 'lime', name: 'Lime', swatch: 'linear-gradient(140deg,#e2f790,#bfe05a)', ink: '#10301f', colors: { bg: '#dcf487', deep: '#c2e25e', ink: '#10301f', muted: '#41602f', pop: '#14402a', onPop: '#e8f9ab', glowA: 'rgba(255,255,255,.55)', glowB: 'rgba(16,64,42,.12)', stripe: 'rgba(16,64,42,.045)', grain: .2, blend: 'multiply' } },
  ] },
  { id: 'aurora', name: 'Aurora', group: 'Classic', font: GEORGIA, backgrounds: [
    { id: 'mist', name: 'Mist', swatch: 'linear-gradient(130deg,#0b2a22,#5a977d 50%,#0b2a22)', ink: '#eef4e5', colors: classic({ bg: '#09221c', deep: '#061813', ink: '#eef4e5', muted: '#a9c4b6', pop: '#9ff0c8', onPop: '#062019', glowA: 'rgba(130,194,165,.5)', glowB: 'rgba(159,240,200,.12)', stripe: 'rgba(135,188,155,.06)' }) },
    { id: 'northern', name: 'Northern Lights', picture: 'aurora', swatch: 'linear-gradient(0deg,#000007,#1d5f54 30%,#070a24)', ink: '#e8fff5', colors: { bg: '#0b2d33', deep: '#04121c', ink: '#eefcf6', muted: '#a9d6c8', pop: '#8ff5cf', onPop: '#04231c' } },
    { id: 'lagoon', name: 'Lagoon', picture: 'lagoon', swatch: 'linear-gradient(130deg,#108181,#020409 55%,#063b89)', ink: '#e4fbff', colors: { bg: '#09364c', deep: '#041824', ink: '#ecfbff', muted: '#a5cfda', pop: '#7fe9e0', onPop: '#04262b' } },
    { id: 'tide', name: 'Tide', picture: 'tide', swatch: 'linear-gradient(160deg,#10516f,#07324e 55%,#051b33)', ink: '#e8f6ff', colors: { bg: '#0a3857', deep: '#04182c', ink: '#eef8ff', muted: '#a9cfe6', pop: '#9be4ff', onPop: '#05283c' } },
    { id: 'dawn', name: 'First Light', picture: 'first-light', swatch: 'linear-gradient(180deg,#080725,#0a0e44 45%,#b04fb8 92%,#412822)', ink: '#f6efff', colors: { bg: '#25174a', deep: '#0a0824', ink: '#f7f1ff', muted: '#cbb9ea', pop: '#ffb8f0', onPop: '#2d0b3c' } },
  ] },
  { id: 'ember', name: 'Ember', group: 'Classic', font: GEORGIA, backgrounds: [
    { id: 'coals', name: 'Coals', swatch: 'linear-gradient(145deg,#a34625,#201c1a 70%)', ink: '#fff2df', colors: classic({ bg: '#201c1a', deep: '#161312', ink: '#fff2df', muted: '#d6b8aa', pop: '#ff9a5c', onPop: '#2a140a', glowA: 'rgba(163,70,37,.66)', glowB: 'rgba(255,154,92,.12)', stripe: 'rgba(238,104,62,.05)' }) },
    { id: 'dunes', name: 'Dunes', picture: 'dunes', swatch: 'linear-gradient(0deg,#b06631,#33191b 55%,#070418)', ink: '#fff0dc', colors: { bg: '#502922', deep: '#1c0d12', ink: '#fff5e8', muted: '#e6c4a8', pop: '#ffbd72', onPop: '#331705' } },
    { id: 'canyon', name: 'Canyon', picture: 'canyon', swatch: 'linear-gradient(110deg,#a14e28,#140706 50%,#5d2513)', ink: '#ffeede', colors: { bg: '#37160d', deep: '#140706', ink: '#fff1e4', muted: '#dcb39c', pop: '#ffa066', onPop: '#2f1206' } },
    { id: 'silk', name: 'Silk', picture: 'silk', swatch: 'linear-gradient(125deg,#1a0306,#a83540 40%,#32070e)', ink: '#ffeceb', colors: { bg: '#4a0f17', deep: '#210408', ink: '#fff1f0', muted: '#efbcbb', pop: '#ffc9b0', onPop: '#3f0a10' } },
    { id: 'sunbeam', name: 'Sunbeam', picture: 'sunbeam', swatch: 'linear-gradient(155deg,#aa713f,#281209 60%)', ink: '#fff1da', colors: { bg: '#3b1e10', deep: '#1b0b06', ink: '#fff5e6', muted: '#e2c19b', pop: '#ffd48f', onPop: '#331c06' } },
    { id: 'candlelight', name: 'Candlelight', picture: 'candlelight', swatch: 'linear-gradient(0deg,#9a5423,#200b06 50%,#060103)', ink: '#ffeed8', colors: { bg: '#2f1509', deep: '#0c0403', ink: '#fff3e2', muted: '#dfb891', pop: '#ffc169', onPop: '#301804' } },
  ] },
  { id: 'editorial', name: 'Editorial', group: 'Classic', font: GEORGIA, backgrounds: [
    { id: 'cream', name: 'Cream', swatch: 'linear-gradient(145deg,#e1e6ce,#f3eee2 65%)', ink: '#3c4530', colors: paper({ bg: '#f3eee2', deep: '#e9e2d1', ink: '#26261d', muted: '#6a6a58', pop: '#4f6b3a', onPop: '#f6f2e6', glowA: 'rgba(196,208,160,.7)', glowB: 'rgba(79,107,58,.10)', stripe: 'rgba(82,99,71,.05)' }) },
    { id: 'blush', name: 'Blush', swatch: 'linear-gradient(145deg,#f3c9c0,#f9e9e5 65%)', ink: '#7b2239', colors: { bg: '#f9e9e5', deep: '#f0d5ce', ink: '#3a1c22', muted: '#85595f', pop: '#9c2f4a', onPop: '#fdf1ee', glowA: 'rgba(240,166,152,.55)', glowB: 'rgba(156,47,74,.10)', stripe: 'rgba(156,47,74,.045)' } },
    { id: 'sky', name: 'Sky', swatch: 'linear-gradient(145deg,#b9d3ec,#e8f0f7 65%)', ink: '#1c4686', colors: { bg: '#e8f0f7', deep: '#d3e1ee', ink: '#14233a', muted: '#53677f', pop: '#1f4f9c', onPop: '#f2f7fd', glowA: 'rgba(143,184,226,.6)', glowB: 'rgba(31,79,156,.10)', stripe: 'rgba(31,79,156,.045)' } },
    { id: 'lilac', name: 'Lilac', swatch: 'linear-gradient(145deg,#cfc3ee,#f1edfa 65%)', ink: '#4c3399', colors: { bg: '#f1edfa', deep: '#dfd8f1', ink: '#251c45', muted: '#645b87', pop: '#5a3fb0', onPop: '#f7f4ff', glowA: 'rgba(178,160,226,.55)', glowB: 'rgba(90,63,176,.10)', stripe: 'rgba(90,63,176,.045)' } },
    { id: 'stone', name: 'Stone', swatch: 'linear-gradient(145deg,#cfccc4,#efeeea 65%)', ink: '#1b1b1a', colors: { bg: '#efeeea', deep: '#dfddd7', ink: '#1b1b1a', muted: '#66645e', pop: '#1b1b1a', onPop: '#f4f3ef', glowA: 'rgba(176,170,155,.5)', glowB: 'rgba(27,27,26,.08)', stripe: 'rgba(27,27,26,.035)' } },
  ] },
  { id: 'luxe', name: 'Luxe', group: 'Classic', font: DIDOT, backgrounds: [
    { id: 'noir', name: 'Noir', swatch: 'radial-gradient(ellipse at 50% 35%,#2a251d,#0c0b09 72%)', ink: '#e9cf8f', colors: { light: '#1d1a15', dark: '#0c0b09', ink: '#f3ead8', soft: '#b9ad95', gold: '#cfae6a', goldDeep: '#9c7430', goldA: '#f8e7b8', goldB: '#d9b46a', goldC: '#a37a36', ivory: '#f3ead8', ivoryInk: '#16130f', ivorySoft: '#3d382e' } },
    { id: 'emerald', name: 'Emerald', swatch: 'radial-gradient(ellipse at 50% 35%,#14503d,#04170f 78%)', ink: '#eed79a', colors: { light: '#124a38', dark: '#051c14', soft: '#b4c2ab', ivory: '#eef1e2', ivoryInk: '#0d1f17', ivorySoft: '#33443a', goldDeep: '#7d6422' } },
    { id: 'burgundy', name: 'Burgundy', swatch: 'radial-gradient(ellipse at 50% 35%,#5a1a2f,#1b060c 78%)', ink: '#f0d6a0', colors: { light: '#55182c', dark: '#1d070d', soft: '#cfb0a6', ivory: '#f6ebe4', ivoryInk: '#250a12', ivorySoft: '#4c2f34', goldDeep: '#94602f' } },
    { id: 'midnight', name: 'Midnight', swatch: 'radial-gradient(ellipse at 50% 35%,#1d3563,#060d1d 78%)', ink: '#ecd59b', colors: { light: '#1b315c', dark: '#070f20', soft: '#adb6c9', ivory: '#eef0f3', ivoryInk: '#0c1424', ivorySoft: '#333c4e', goldDeep: '#8a6a2c' } },
    { id: 'marble', name: 'Marble', picture: 'verde', swatch: 'linear-gradient(70deg,#143d2f,#0b291f 60%,#1e4739)', ink: '#f0dca6', colors: { light: '#133a2d', dark: '#071a13', soft: '#c0ccb6', ivory: '#eef1e2', ivoryInk: '#0d1f17', ivorySoft: '#33443a', goldDeep: '#7d6422' } },
  ] },
  { id: 'bento', name: 'Bento', group: 'Classic', font: SANS, backgrounds: [
    { id: 'sand', name: 'Sand', ink: '#fbf9f4', colors: { bg: '#e7e1d3', tile: '#fbf9f4', ink: '#1f211a', hero: '#23261c', onHero: '#fbf9f4', heroPop: '#ffc266', pop: '#ffb74a', onPop: '#2a1a02', tint: '#cfdab0', onTint: '#26300f' } },
    { id: 'sky', name: 'Sky', ink: '#fff', colors: { bg: '#d9e5f6', tile: '#ffffff', ink: '#0f1c33', hero: '#1b4fe0', onHero: '#ffffff', heroPop: '#c9e2ff', pop: '#ff7d5c', onPop: '#3a0f04', tint: '#b8d1f7', onTint: '#0f2550' } },
    { id: 'mint', name: 'Mint', ink: '#e9fff1', colors: { bg: '#d6ecdf', tile: '#ffffff', ink: '#0d2a1e', hero: '#0d3b2a', onHero: '#f1fff6', heroPop: '#9df3b8', pop: '#ffd75e', onPop: '#33270a', tint: '#aee0c1', onTint: '#0c3322' } },
    { id: 'berry', name: 'Berry', ink: '#fff0f5', colors: { bg: '#f6dfe7', tile: '#fffafb', ink: '#3a0d22', hero: '#8a1749', onHero: '#fff3f7', heroPop: '#ffc2d8', pop: '#ffb48a', onPop: '#40160a', tint: '#f0b9cd', onTint: '#4a0f29' } },
    { id: 'midnight', name: 'Midnight', ink: '#fff', colors: { bg: '#0c0e15', tile: '#1b1e2a', ink: '#f3f4f8', hero: '#4a48d6', onHero: '#ffffff', heroPop: '#d6d4ff', pop: '#c7f36b', onPop: '#16210a', tint: '#2b3045', onTint: '#e6e8f5' } },
  ] },
  // ---- Bold ------------------------------------------------------------------
  { id: 'headline', name: 'Headline', group: 'Bold', font: POSTER, caps: true, backgrounds: [
    { id: 'signal', name: 'Signal', swatch: 'linear-gradient(90deg,#11111114 1px,transparent 1px) 8px 0/26px 100%,#efeadf', ink: '#111', colors: { paper: '#efeadf', ink: '#111', pop: '#ff3b1a', deep: '#111', onDeep: '#efeadf', deepPop: '#ff3b1a', onPop: '#111', ctaBg: '#ff3b1a', ctaInk: '#111' } },
    { id: 'cobalt', name: 'Cobalt', swatch: 'linear-gradient(90deg,#11111114 1px,transparent 1px) 8px 0/26px 100%,#e9edf5', ink: '#1f3fff', colors: { paper: '#eceff5', ink: '#0d1020', pop: '#1f3fff', deep: '#1a31d6', onDeep: '#f3f5ff', deepPop: '#ffd84a', onPop: '#ffffff', ctaBg: '#ffd84a', ctaInk: '#0d1020', blockPop: '#9fb0ff' } },
    { id: 'sunshine', name: 'Sunshine', swatch: 'linear-gradient(90deg,#1111111f 1px,transparent 1px) 8px 0/26px 100%,#ffcf24', ink: '#111', colors: { paper: '#ffcf24', ink: '#15120a', pop: '#d32a08', deep: '#15120a', onDeep: '#ffcf24', deepPop: '#ff7a4a', onPop: '#fff3d0', ctaBg: '#ffcf24', ctaInk: '#15120a', blockPop: '#ff8a5c' } },
    { id: 'blossom', name: 'Blossom', swatch: 'linear-gradient(90deg,#1111110f 1px,transparent 1px) 8px 0/26px 100%,#ffd3df', ink: '#d1004b', colors: { paper: '#ffd9e3', ink: '#26060f', pop: '#e0004f', deep: '#5c0a2c', onDeep: '#ffe3ea', deepPop: '#ff8fb0', onPop: '#fff1f5', ctaBg: '#ff5c8d', ctaInk: '#26060f', blockPop: '#ff8fb0' } },
    { id: 'voltage', name: 'Voltage', swatch: 'linear-gradient(90deg,#ffffff14 1px,transparent 1px) 8px 0/26px 100%,#131313', ink: '#c8ff2e', colors: { paper: '#131313', ink: '#f2f2ec', pop: '#c8ff2e', deep: '#c8ff2e', onDeep: '#131313', deepPop: '#3f5f00', onPop: '#131313', ctaBg: '#131313', ctaInk: '#c8ff2e', blockPop: '#4a6f00' } },
  ] },
  { id: 'glow', name: 'Glow', group: 'Bold', font: GEORGIA, backgrounds: [
    { id: 'candy', name: 'Candy', swatch: 'radial-gradient(circle at 18% 18%,#7c3aed,transparent 58%),radial-gradient(circle at 100% 0,#ff4fa3,transparent 48%),radial-gradient(circle at 30% 95%,#ff8a3d,transparent 55%),#0d0a26', ink: '#fff', colors: { bg: '#0d0a26', a: ['#7c3aed', '#ff4fa3', '#ff8a3d', '#22d3ee'], b: ['#3b82f6', '#a855f7', '#ff4fa3', '#ffb347'], c: ['#ff4fa3', '#7c3aed', '#22d3ee', '#ff8a3d'], one: '#ff4fa3', two: '#ff8a3d', three: '#7c3aed', onOne: '#fff', play: '#ff4fa3', shine: ['#fff', '#ffd7f3', '#ffb08a'], beam: '255,79,163', shade: '8,0,40', core: '#1a1240', spark: '#ffe1f4', muted: '#d7cff7' } },
    { id: 'ocean', name: 'Ocean', swatch: 'radial-gradient(circle at 18% 18%,#1d4ed8,transparent 58%),radial-gradient(circle at 100% 0,#06b6d4,transparent 48%),radial-gradient(circle at 30% 95%,#14b8a6,transparent 55%),#041428', ink: '#fff', colors: { bg: '#041428', a: ['#1d4ed8', '#06b6d4', '#14b8a6', '#818cf8'], b: ['#0ea5e9', '#4f46e5', '#22d3ee', '#2dd4bf'], c: ['#0891b2', '#1d4ed8', '#34d399', '#3b82f6'], one: '#22b8d9', two: '#2f7cf0', three: '#14b8a6', play: '#1583c4', shine: ['#fff', '#c9f4ff', '#7dd3fc'], beam: '34,184,217', shade: '0,12,34', core: '#06203c', spark: '#d6f6ff', muted: '#c3dcf0' } },
    { id: 'sunset', name: 'Sunset', swatch: 'radial-gradient(circle at 18% 18%,#e11d48,transparent 58%),radial-gradient(circle at 100% 0,#f59e0b,transparent 48%),radial-gradient(circle at 30% 95%,#9333ea,transparent 55%),#2a0714', ink: '#fff', colors: { bg: '#2a0714', a: ['#e11d48', '#f59e0b', '#9333ea', '#fb7185'], b: ['#f97316', '#be185d', '#fbbf24', '#e11d48'], c: ['#fb923c', '#e11d48', '#a21caf', '#facc15'], one: '#f43f5e', two: '#f59e0b', three: '#9333ea', play: '#f43f5e', shine: ['#fff', '#ffe6c2', '#ffb35c'], beam: '244,63,94', shade: '40,0,14', core: '#3a0d1f', spark: '#ffeccc', muted: '#f3cdd2' } },
    { id: 'meadow', name: 'Meadow', swatch: 'radial-gradient(circle at 18% 18%,#059669,transparent 58%),radial-gradient(circle at 100% 0,#a3e635,transparent 48%),radial-gradient(circle at 30% 95%,#0ea5a4,transparent 55%),#03150f', ink: '#fff', colors: { bg: '#03150f', a: ['#059669', '#84cc16', '#0d9488', '#22d3ee'], b: ['#0d9488', '#16a34a', '#a3e635', '#2dd4bf'], c: ['#65a30d', '#047857', '#22d3ee', '#4ade80'], one: '#4ade80', two: '#bef264', three: '#0d9488', onOne: '#05271a', play: '#0b7a4b', shine: ['#fff', '#e3ffd1', '#b7f36b'], beam: '74,222,128', shade: '0,18,12', core: '#07281d', spark: '#e6ffd9', muted: '#c6e6d6' } },
    { id: 'royal', name: 'Royal', swatch: 'radial-gradient(circle at 18% 18%,#4338ca,transparent 58%),radial-gradient(circle at 100% 0,#f0b429,transparent 48%),radial-gradient(circle at 30% 95%,#7e22ce,transparent 55%),#0b0724', ink: '#fff', colors: { bg: '#0b0724', a: ['#4338ca', '#a855f7', '#f0b429', '#2563eb'], b: ['#6d28d9', '#1d4ed8', '#eab308', '#7c3aed'], c: ['#d99a1c', '#4c1d95', '#2563eb', '#a855f7'], one: '#f2b632', two: '#f7d774', three: '#7c3aed', onOne: '#241203', play: '#6d28d9', shine: ['#fff', '#fff0c2', '#f5c451'], beam: '242,182,50', shade: '6,0,34', core: '#190f43', spark: '#fff1cc', muted: '#d2cbf2' } },
  ] },
  { id: 'riso', name: 'Riso Print', group: 'Bold', font: FUTURA, caps: true, backgrounds: [
    { id: 'pop', name: 'Pop', ink: '#1f4fd8', colors: { paper: '#f3eee2', warm: '#ff4fa3', warmText: '#ff4fa3', cool: '#1f4fd8', ink: '#22306b', soft: '#4b5694' } },
    { id: 'tangerine', name: 'Tangerine', ink: '#00737f', colors: { paper: '#f5efe0', warm: '#ff7a45', warmText: '#e0561d', cool: '#00737f', ink: '#0c4a52', soft: '#3f7078' } },
    { id: 'sunflower', name: 'Sunflower', ink: '#5b2ecb', colors: { paper: '#f6f0e2', warm: '#ffb51c', warmText: '#c07800', cool: '#5b2ecb', ink: '#35206f', soft: '#6b5a9c' } },
    { id: 'orchard', name: 'Orchard', ink: '#1c7049', colors: { paper: '#f4f0e0', warm: '#ff6258', warmText: '#e2453a', cool: '#1c7049', ink: '#16432e', soft: '#4a7361' } },
  ] },
  { id: 'blocks', name: 'Blocks', group: 'Bold', font: FUTURA, backgrounds: [
    { id: 'primary', name: 'Primary', ink: '#17171c', colors: { paper: '#f4efe4', ink: '#17171c', pop: '#d8392a', deep: '#1c4fa8', onDeep: '#fbf6ea', deepPop: '#ffc72e', tiles: ['#e0402f', '#1c4fa8', '#f4b71e', '#17171c', '#f3c6bd', '#fbf6ea'], numbers: [['#e0402f', '#fbf6ea'], ['#f4b71e', '#17171c'], ['#1c4fa8', '#fbf6ea']], marks: ['#ffc72e', '#ff6a52', '#fbf6ea'], seed: 5 } },
    { id: 'citrus', name: 'Citrus', ink: '#2c1a08', colors: { paper: '#fff5df', ink: '#2c1a08', pop: '#e2500f', deep: '#1a6b45', onDeep: '#fff5df', deepPop: '#ffd23f', tiles: ['#ff7a1a', '#ffd23f', '#1f7a4f', '#ef4e2b', '#b9dd8a', '#fff5df'], numbers: [['#ff7a1a', '#2c1a08'], ['#1f7a4f', '#fff5df'], ['#ffd23f', '#2c1a08']], marks: ['#ffd23f', '#ff9a4a', '#fff5df'], seed: 23 } },
    { id: 'berry', name: 'Berry', ink: '#360d2b', colors: { paper: '#fdeff1', ink: '#360d2b', pop: '#cc1552', deep: '#4f1a63', onDeep: '#fdeff1', deepPop: '#ffb38a', tiles: ['#d91f5c', '#ff9a6b', '#4f1a63', '#ffc3d2', '#8b2f8f', '#fff8f4'], numbers: [['#d91f5c', '#fff8f4'], ['#4f1a63', '#ffc3d2'], ['#ff9a6b', '#360d2b']], marks: ['#ffb38a', '#ff6f9c', '#fff8f4'], seed: 41 } },
    { id: 'lagoon', name: 'Lagoon', ink: '#0c2f42', colors: { paper: '#edf6f3', ink: '#0c2f42', pop: '#0b7484', deep: '#0c2f42', onDeep: '#edf6f3', deepPop: '#ffb43d', tiles: ['#0f7f92', '#ffb43d', '#0c2f42', '#ff6e55', '#9fded4', '#edf6f3'], numbers: [['#ff6e55', '#0c2f42'], ['#0f7f92', '#edf6f3'], ['#ffb43d', '#0c2f42']], marks: ['#ffb43d', '#ff8a74', '#9fded4'], seed: 58 } },
    { id: 'night', name: 'Night', ink: '#f7f3e8', colors: { paper: '#13141c', ink: '#f7f3e8', pop: '#ff7a5f', deep: '#3357f0', onDeep: '#ffffff', deepPop: '#ffdb5c', tiles: ['#ff5b3d', '#4169ff', '#ffcc33', '#2a2b3c', '#f7f3e8', '#7a4dff'], numbers: [['#4169ff', '#ffffff'], ['#ffcc33', '#13141c'], ['#ff5b3d', '#13141c']], marks: ['#ffdb5c', '#ff9b85', '#ffffff'], seed: 77 } },
  ] },
  { id: 'groove', name: 'Groove', group: 'Bold', font: SERIF, backgrounds: [
    { id: 'sunset', name: 'Sunset', ink: '#fbe7c6', colors: { bg: '#3b1a12', ink: '#fdebcd', pop: '#ffc04a', core: '#fdebcd', onCore: '#3b1a12', bands: ['#8f2525', '#c9402b', '#e8702a', '#f3a035', '#f8c85e'], ray: '#4d2418', rayFade: .9, blend: 'overlay' } },
    { id: 'cream', name: 'Cream', ink: '#8f2525', colors: { bg: '#f9ecd3', ink: '#43200f', pop: '#c2381f', core: '#43200f', onCore: '#fdebcd', onBand: '#43200f', bands: ['#7c2323', '#c43c29', '#e36f2a', '#efa23a', '#f5cb6c'], ray: '#f3dfb8', rayFade: .9, blend: 'multiply' } },
    { id: 'avocado', name: 'Avocado', ink: '#f7efcf', colors: { bg: '#36441d', ink: '#f9f1d3', pop: '#f0cf5a', core: '#f9f1d3', onCore: '#36441d', bands: ['#6a4a1f', '#a86d28', '#d3a236', '#ecca66', '#8fa444'], ray: '#435325', rayFade: .9, blend: 'overlay' } },
    { id: 'lagoon', name: 'Lagoon', ink: '#fff0d6', colors: { bg: '#0c4549', ink: '#fff2da', pop: '#ffb35c', core: '#fff2da', onCore: '#0c4549', bands: ['#1f7f7b', '#44aca2', '#f0683f', '#ffa552', '#ffd98a'], ray: '#12555a', rayFade: .9, blend: 'overlay' } },
    { id: 'plum', name: 'Plum', ink: '#ffe9dc', colors: { bg: '#421638', ink: '#ffeee3', pop: '#ff9d85', core: '#ffeee3', onCore: '#421638', bands: ['#7a2260', '#b0306b', '#e2506f', '#ff8f78', '#ffc7ab'], ray: '#521f46', rayFade: .9, blend: 'overlay' } },
  ] },
  { id: 'cinema', name: 'Cinema', group: 'Bold', font: SANS, caps: true, backgrounds: [
    { id: 'ridges', name: 'Ridges', picture: 'ridges', swatch: 'linear-gradient(180deg,#22314d,#0a0f1a)', ink: '#fff', colors: { deep: '#070b14', pop: '#ffd08a' } },
    { id: 'dunes', name: 'Dunes', picture: 'dunes', swatch: 'linear-gradient(0deg,#b06631,#33191b 55%,#070418)', ink: '#fff', colors: { deep: '#160a10', pop: '#ffc78a' } },
    { id: 'dawn', name: 'First Light', picture: 'first-light', swatch: 'linear-gradient(180deg,#080725,#0a0e44 45%,#b04fb8 92%,#412822)', ink: '#fff', colors: { deep: '#0a0722', pop: '#ffc1ec' } },
    { id: 'northern', name: 'Northern Lights', picture: 'aurora', swatch: 'linear-gradient(0deg,#000007,#1d5f54 30%,#070a24)', ink: '#fff', colors: { deep: '#03101a', pop: '#9cf7d5' } },
    { id: 'cosmos', name: 'Cosmos', picture: 'cosmos', swatch: 'radial-gradient(circle at 60% 40%,#3a2c6b,#07060f)', ink: '#fff', colors: { deep: '#07060f', pop: '#cbbcff' } },
    { id: 'tide', name: 'Tide', picture: 'tide', swatch: 'linear-gradient(160deg,#10516f,#07324e 55%,#051b33)', ink: '#fff', colors: { deep: '#03131f', pop: '#a6e6ff' } },
    { id: 'silk', name: 'Silk', picture: 'silk', swatch: 'linear-gradient(125deg,#1a0306,#a83540 40%,#32070e)', ink: '#fff', colors: { deep: '#1a0306', pop: '#ffc4b3' } },
    { id: 'palm', name: 'Palm Shade', picture: 'palm-shade', swatch: 'linear-gradient(145deg,#4d7a56,#162b1f 60%,#030b09)', ink: '#fff', colors: { deep: '#06110c', pop: '#d3f2a4' } },
    { id: 'sunbeam', name: 'Sunbeam', picture: 'sunbeam', swatch: 'linear-gradient(155deg,#aa713f,#281209 60%)', ink: '#fff', colors: { deep: '#150904', pop: '#ffd79a' } },
    { id: 'obsidian', name: 'Obsidian', picture: 'obsidian', swatch: 'linear-gradient(150deg,#2a2c33,#08090c)', ink: '#fff', colors: { deep: '#060709', pop: '#d5dcec' } },
  ] },
  // ---- Crafted ---------------------------------------------------------------
  { id: 'pinboard', name: 'Pinboard', group: 'Crafted', font: MARKER, caps: true, backgrounds: [
    { id: 'violet', name: 'Violet', ink: '#fff', colors: { a: '#7d2fd8', b: '#5410a6', worm: '#c5a6f2', shade: '35,0,70', cardShade: '30,0,60', chipShade: '20,0,50', pinDeep: '#1d2266', pinRim: '#2b3399', text: '#6a1fc2', hot: '#b31fc9', num: '#7b2cd6', bullet: '#8a2be2', tabA: '#b85cf5', tabB: '#8a2be2', chipA: '#9a40ea', chipB: '#5c13ab', tape: '#e23cf0', tapeRGB: '226,60,240', mark: '255,224,64', pinA: '#5868e8', pinB: '#e23cf0', seal: '#7b2cd6', glint: '#f6c9ff', soft: '#efe3ff' } },
    { id: 'cork', name: 'Cork', swatch: 'radial-gradient(#8a5a2f66 1px,transparent 1.5px) 0 0/7px 7px,linear-gradient(160deg,#d9ad7c,#b88552)', ink: '#3a1f0c', colors: { a: '#d6a873', b: '#b98552', cork: true, shade: '60,28,4', cardShade: '60,28,4', chipShade: '50,20,0', pinDeep: '#5e0f0a', pinRim: '#8f1f18', text: '#a3331f', hot: '#c2410c', num: '#c0392b', bullet: '#c0392b', tabA: '#e2574c', tabB: '#b92c22', chipA: '#d5493d', chipB: '#96201a', tape: '#f1e7cf', tapeRGB: '241,231,207', mark: '255,214,60', pinA: '#d63a2f', pinB: '#2f7dd6', seal: '#c0392b', glint: '#fff3dc', soft: '#fff3dc' } },
    { id: 'ocean', name: 'Ocean', ink: '#fff', colors: { a: '#2387e0', b: '#0a3f96', worm: '#9fd0ff', shade: '0,25,70', cardShade: '0,20,60', chipShade: '0,18,55', pinDeep: '#7a2606', pinRim: '#b3400f', text: '#0f5cb8', hot: '#d9481c', num: '#1466c9', bullet: '#1a6fd4', tabA: '#3fa9f5', tabB: '#1a6fd4', chipA: '#2f8ff0', chipB: '#0c4ba8', tape: '#ff8a5c', tapeRGB: '255,138,92', mark: '255,224,64', pinA: '#ff7a45', pinB: '#ffc02e', seal: '#1466c9', glint: '#cfe8ff', soft: '#e2f0ff' } },
    { id: 'coral', name: 'Coral', ink: '#fff', colors: { a: '#ff7f5c', b: '#d53a62', worm: '#ffd0bd', shade: '80,10,20', cardShade: '80,10,20', chipShade: '70,4,20', pinDeep: '#152a66', pinRim: '#2a4c9c', text: '#c02a52', hot: '#c2410c', num: '#d53a62', bullet: '#e0426b', tabA: '#ff8d61', tabB: '#dc3d69', chipA: '#ec5a76', chipB: '#ac1f4b', tape: '#ffc23a', tapeRGB: '255,194,58', mark: '255,224,64', pinA: '#3f7be0', pinB: '#ffc23a', seal: '#d53a62', glint: '#ffe6d6', soft: '#ffece4' } },
    { id: 'forest', name: 'Forest', ink: '#fff', colors: { a: '#2f945e', b: '#0f4f36', worm: '#a5dcb8', shade: '0,40,22', cardShade: '0,36,20', chipShade: '0,32,18', pinDeep: '#6d140c', pinRim: '#a3281c', text: '#14694a', hot: '#a15c07', num: '#1c7a50', bullet: '#1f7d52', tabA: '#49b87a', tabB: '#1f7d52', chipA: '#2c9562', chipB: '#0f5138', tape: '#ffd24a', tapeRGB: '255,210,74', mark: '203,245,96', pinA: '#e8493a', pinB: '#ffd24a', seal: '#1c7a50', glint: '#dcffe6', soft: '#e2f7e8' } },
    { id: 'midnight', name: 'Midnight', ink: '#fff', colors: { a: '#262e59', b: '#0c1130', worm: '#5966c2', shade: '0,2,24', cardShade: '0,2,24', chipShade: '0,0,20', pinDeep: '#4d6606', pinRim: '#7fa312', text: '#3a43a8', hot: '#5b2bd0', num: '#4650c8', bullet: '#4a56d8', tabA: '#6f7cf7', tabB: '#3f49c8', chipA: '#4a56d8', chipB: '#232c86', tape: '#c6f53d', tapeRGB: '198,245,61', mark: '208,250,80', pinA: '#c6f53d', pinB: '#ff6f91', seal: '#4650c8', glint: '#d7dcff', soft: '#dfe3ff' } },
  ] },
  { id: 'notebook', name: 'Notebook', group: 'Crafted', font: HAND, backgrounds: [
    { id: 'lined', name: 'Lined', swatch: 'linear-gradient(90deg,transparent 8px,#f3a1a1 8px 9px,transparent 9px),repeating-linear-gradient(180deg,transparent 0 12px,#cfe0f4 12px 13px),#fffdf5', ink: '#1f2a44', colors: { paper: '#fffdf5', rule: '#cfe0f4', margin: '#f3a1a1', hole: '#e7e1d3', ink: '#1f2a44', pen: '#1d3a8f', body: '#24304d', soft: '#3c4a6b', muted: '#55607d', red: '#e0453a', redInk: '#d23c3c', marker: '#161616', markA: '255,232,50', markB: '120,240,160', markC: '255,170,214', onMark: '#161616', lines: 'ruled', grain: 'multiply' } },
    { id: 'grid', name: 'Grid', swatch: 'linear-gradient(#cfdcee 1px,transparent 1px) 0 0/10px 10px,linear-gradient(90deg,#cfdcee 1px,transparent 1px) 0 0/10px 10px,#fcfdff', ink: '#1d3a8f', colors: { paper: '#fcfdff', rule: '#d3e0f1', margin: '#c3d4ea', hole: '#dde4ee', lines: 'grid' } },
    { id: 'legal', name: 'Legal Pad', swatch: 'linear-gradient(90deg,transparent 5px,#e58a7d 5px 6px,transparent 6px 8px,#e58a7d 8px 9px,transparent 9px),repeating-linear-gradient(180deg,transparent 0 12px,#a9cbe4 12px 13px),#fff3a1', ink: '#1d3a8f', colors: { paper: '#fff4a8', rule: '#abcbe0', margin: '#e58a7d', hole: '#e6d98a', markA: '255,176,196', markB: '150,232,190', markC: '168,214,255', lines: 'legal' } },
    { id: 'kraft', name: 'Kraft', swatch: 'radial-gradient(#8a5f3444 1px,transparent 1.4px) 0 0/6px 6px,#d8b58a', ink: '#3a2110', colors: { paper: '#dcbc93', rule: 'transparent', margin: 'transparent', hole: '#c39c6c', ink: '#33200f', pen: '#3b2a6b', body: '#3a2716', soft: '#5a4128', muted: '#6b5033', red: '#b3261e', redInk: '#a5231c', marker: '#20130a', markA: '255,250,236', markB: '255,226,150', markC: '255,196,180', lines: 'plain' } },
    { id: 'night', name: 'Night', swatch: 'linear-gradient(90deg,transparent 8px,#ff8a7a88 8px 9px,transparent 9px),repeating-linear-gradient(180deg,transparent 0 12px,#33405f 12px 13px),#1b2133', ink: '#cfe0ff', colors: { paper: '#1b2133', rule: '#2e3a57', margin: '#a85a5a', hole: '#0f1320', ink: '#e9eefc', pen: '#a9c6ff', body: '#dbe3f7', soft: '#b3bfdc', muted: '#9aa7c7', red: '#ff8573', redInk: '#ff9a8b', marker: '#ffffff', markA: '255,226,64', markB: '126,240,168', markC: '255,150,208', onMark: '#14182a', lines: 'ruled', grain: 'overlay' } },
  ] },
  { id: 'papercut', name: 'Paper Cut', group: 'Crafted', font: FUTURA, caps: true, backgrounds: [
    { id: 'valley', name: 'Valley', ink: '#1a4031', colors: { sky: ['#fdf1d6', '#f8d5a4'], ink: '#1a4031', pop: '#c8451f', onPop: '#fff7e6', onHill: '#f6f7e6', card: '#fffaf0', onCard: '#1a4031', tag: '#c8451f', sun: ['#ffe3a0', '#ffd27a', '#ffbf57'], onSun: '#7a2b10', cloud: '#fffdf6', hills: ['#a9cb91', '#76ae7a', '#4b8f68', '#2a6b52', '#123f33'], shade: '60,45,10', seed: 4 } },
    { id: 'sea', name: 'Sea', ink: '#0c3a5a', colors: { sky: ['#eefaf9', '#bfe6ea'], ink: '#0c3a5a', pop: '#d9481f', onPop: '#fff6ec', onHill: '#eefaff', card: '#ffffff', onCard: '#0c3a5a', tag: '#1f7fa4', sun: ['#fff1c2', '#ffe08c', '#ffcb5c'], onSun: '#7a3f06', cloud: '#ffffff', hills: ['#9ddbe0', '#5fbccb', '#2f93b4', '#16698f', '#0b3f62'], waves: true, shade: '0,45,75', seed: 9 } },
    { id: 'desert', name: 'Desert', ink: '#5c1f1b', colors: { sky: ['#fff0dc', '#ffc596'], ink: '#5c1f1b', pop: '#b62f22', onPop: '#fff2e2', onHill: '#fff0df', card: '#fffaf3', onCard: '#5c1f1b', tag: '#c1452c', sun: ['#fff3d2', '#ffe2a6', '#ffcd78'], onSun: '#8a2d17', cloud: '', hills: ['#f8b27c', '#ec8b55', '#d5623c', '#a63b2f', '#5e2023'], shade: '90,30,10', seed: 15 } },
    { id: 'night', name: 'Night', ink: '#fdf3d8', colors: { sky: ['#191c49', '#66499a'], dark: true, ink: '#fdf4df', pop: '#ffcf6b', onPop: '#2a1c4a', onHill: '#e9e4ff', card: '#fdf6e6', onCard: '#241f55', tag: '#6b4fb0', sun: ['#fdf3d6', '#fbe7b4', '#f8da92'], onSun: '#3a2a6a', cloud: '', stars: '#fff3cf', hills: ['#594a94', '#433a80', '#302b69', '#201e50', '#111233'], shade: '4,4,30', seed: 22 } },
    { id: 'blossom', name: 'Blossom', ink: '#5a1f43', colors: { sky: ['#fff4f3', '#fbcdd8'], ink: '#5a1f43', pop: '#b8265e', onPop: '#fff3f6', onHill: '#fff0f5', card: '#fffbfb', onCard: '#5a1f43', tag: '#c23b71', sun: ['#fff6e0', '#ffe6bd', '#ffd59a'], onSun: '#8f2a52', cloud: '#ffffff', hills: ['#f8bccb', '#ec97b1', '#d56a91', '#a54170', '#642449'], shade: '90,20,55', seed: 31 } },
  ] },
  { id: 'glass', name: 'Stained Glass', group: 'Crafted', font: DIDOT, backgrounds: [
    { id: 'cathedral', name: 'Cathedral', ink: '#fff', colors: { lead: '#0d0c12', panel: ['#1a1838', '#0c0b1c'], ink: '#f7f1e2', soft: '#c4bfd4', gold: '#f0c869', glass: ['#1b4fd0', '#c42032', '#e8a81c', '#0f8a6d', '#5a2bb5', '#2a86d9'], seed: 101 } },
    { id: 'emerald', name: 'Emerald', ink: '#fff', colors: { lead: '#07110d', panel: ['#0c3327', '#051a13'], ink: '#f2f5e6', soft: '#b3ccbd', gold: '#efd27c', glass: ['#0d7a55', '#d9b031', '#1aa07a', '#0a5a6b', '#7fc24a', '#0f4f3a'], seed: 204 } },
    { id: 'rose', name: 'Rose', ink: '#fff', colors: { lead: '#150810', panel: ['#3d1030', '#1d0717'], ink: '#fdeef0', soft: '#dcb6c4', gold: '#f7c98b', glass: ['#c2224f', '#f08aa6', '#7c1f6e', '#f2b35a', '#e0476f', '#4a1d66'], seed: 307 } },
    { id: 'amber', name: 'Amber', ink: '#fff', colors: { lead: '#140a04', panel: ['#3b1c0a', '#1a0b04'], ink: '#fdf0dc', soft: '#dbbd97', gold: '#ffcf70', glass: ['#e08a1a', '#b8341c', '#f4c64a', '#7a2412', '#f0a63c', '#a3621a'], seed: 409 } },
    { id: 'ice', name: 'Ice', ink: '#12305a', colors: { lead: '#1c2f4d', panel: ['#fbfdff', '#e4eef8'], ink: '#14294a', soft: '#51688a', gold: '#8a6414', glass: ['#7db9e8', '#cfe6f7', '#4a86c9', '#e9dcb0', '#a7cdea', '#2f62a8'], seed: 512 } },
  ] },
  { id: 'frontpage', name: 'Front Page', group: 'Crafted', font: NEWS, backgrounds: [
    { id: 'newsprint', name: 'Newsprint', ink: '#1a1814', colors: { paper: '#f0ebdd', ink: '#1a1814', pop: '#a8201a', grain: .5, blend: 'multiply' } },
    { id: 'salmon', name: 'Salmon', ink: '#2b1712', colors: { paper: '#fbdfc9', ink: '#2b1712', pop: '#0b5387' } },
    { id: 'crisp', name: 'Crisp', ink: '#0d0d0f', colors: { paper: '#fbfbf9', ink: '#0d0d0f', pop: '#1746d1', grain: .3 } },
    { id: 'mint', name: 'Mint', ink: '#10261c', colors: { paper: '#dcecdf', ink: '#10261c', pop: '#0b6a43' } },
    { id: 'evening', name: 'Evening', ink: '#f0e9d8', colors: { paper: '#1b1c20', ink: '#f0e9d8', pop: '#efb84a', photo: ['#f0e9d8', '#1b1c20'], grain: .3, blend: 'overlay' } },
  ] },
  { id: 'botanical', name: 'Botanical', group: 'Crafted', font: SERIF, backgrounds: [
    { id: 'sage', name: 'Sage', ink: '#2c4a39', colors: { bg: '#e6ebdb', light: '#f7f9f1', ink: '#22362b', soft: '#5b7263', pop: '#3f7151', leaves: ['#a5bd9b', '#648a6c', '#c3d3b4', '#3f6750'] } },
    { id: 'terracotta', name: 'Terracotta', ink: '#8c3f28', colors: { bg: '#f6e3d3', light: '#fdf6ee', ink: '#43221a', soft: '#85594a', pop: '#a8492c', leaves: ['#e2a686', '#c56d49', '#efcdb5', '#94472f'] } },
    { id: 'blush', name: 'Blush', ink: '#94435a', colors: { bg: '#f8e0e1', light: '#fff8f7', ink: '#46222e', soft: '#84606a', pop: '#a8425f', leaves: ['#e6b0ba', '#c4798a', '#c4cdb2', '#8c9f7c'] } },
    { id: 'eucalyptus', name: 'Eucalyptus', ink: '#244e5c', colors: { bg: '#dce9ec', light: '#f7fbfb', ink: '#1b3640', soft: '#54707a', pop: '#2c6577', leaves: ['#a3c3ca', '#5f8c99', '#c5dadd', '#386270'] } },
    { id: 'dusk', name: 'Dusk', ink: '#f0dba4', colors: { dark: true, bg: '#0f241f', light: '#1a3830', ink: '#f4f0e2', soft: '#a9c0b0', pop: '#efd596', leaves: ['#386653', '#54866b', '#2a5043', '#86a688'] } },
  ] },
];

export const CREATIVE_GROUPS = Object.freeze(['Classic', 'Bold', 'Crafted']);
export const CREATIVE_STYLES = Object.freeze(STYLES.map(style => {
  const [own] = style.backgrounds;
  return Object.freeze({ ...style, backgrounds: Object.freeze(style.backgrounds.map(background => {
    const colors = Object.freeze({ ...own.colors, ...background.colors });
    return Object.freeze({ ...background, swatch: background.swatch ?? SAMPLES[style.id](colors), colors });
  })) });
}));
export const CREATIVE_THEMES = Object.freeze(CREATIVE_STYLES.map(style => style.id));
const byId = new Map(CREATIVE_STYLES.map(style => [style.id, style]));

export const creativeStyle = theme => byId.get(theme) ?? CREATIVE_STYLES[0];
/** The background a design uses, or its style's own look. */
export function creativeBackground(design) {
  const { backgrounds } = creativeStyle(design?.theme);
  return backgrounds.find(background => background.id === design?.background) ?? backgrounds[0];
}
/** The built-in picture a design needs, or null. */
export const creativePicture = design => creativeBackground(design).picture ?? null;
/** CSS variables for a small sample of a design (the film, the Share tab, the Notes library). */
export function creativeSample(design) {
  const style = creativeStyle(design?.theme), background = creativeBackground(design);
  return {
    '--sample-bg': `${background.picture ? `url("/backgrounds/small/${background.picture}.jpg") center/cover no-repeat,` : ''}${background.swatch}`,
    '--sample-ink': background.ink, '--sample-font': style.font, '--sample-case': style.caps ? 'uppercase' : 'none',
  };
}
