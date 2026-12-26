import type { Background } from '@/types';

export const BACKGROUND_GROUPS = ['Light', 'Flow', 'Glass', 'Places', 'Essentials'] as const;
export interface BackgroundPreset {
  name: string;
  group: typeof BACKGROUND_GROUPS[number];
  color: string;
  gradient?: string;
  /** Its picture in public/backgrounds. See background-art.ts. */
  art?: string;
}

// A background is saved as its gradient, never as a file. The gradient finds
// the picture, and stands in for it until it has loaded, in older versions of
// Lumen and on the phone remote. So never change one that has shipped: scenes
// saved with it would lose their picture. Use the linear-gradient vocabulary in
// shared/backgrounds.js, and keep the reading area dark enough for white text.
// The pictures are drawn by scripts/render-backgrounds.mjs.
export const backgroundPresets: readonly BackgroundPreset[] = [
  { name: 'Aurora', group: 'Light', art: 'aurora', color: '#0b2d33', gradient: 'linear-gradient(0deg, #000007 0%, #1d5f54 25%, #0a4a48 50%, #070a24 75%, #030512 100%)' },
  { name: 'First Light', group: 'Light', art: 'first-light', color: '#25174a', gradient: 'linear-gradient(175deg, #020414 0%, #080725 25%, #0a0e44 50%, #603191 75%, #412822 100%)' },
  { name: 'Halo', group: 'Light', art: 'halo', color: '#171b4b', gradient: 'linear-gradient(155deg, #000035 0%, #283e7d 25%, #010417 50%, #332675 75%, #070031 100%)' },
  { name: 'Sunbeam', group: 'Light', art: 'sunbeam', color: '#3b1e10', gradient: 'linear-gradient(155deg, #aa713f 0%, #5c3317 25%, #281209 50%, #2a120e 75%, #240c12 100%)' },
  { name: 'Candlelight', group: 'Light', art: 'candlelight', color: '#2f1509', gradient: 'linear-gradient(0deg, #7a3e19 0%, #58260d 25%, #200b06 50%, #060103 75%, #060303 100%)' },
  { name: 'Cosmos', group: 'Light', art: 'cosmos', color: '#151228', gradient: 'linear-gradient(160deg, #050a16 0%, #060612 25%, #291f3d 50%, #0a0e23 75%, #080b21 100%)' },
  { name: 'Veil', group: 'Flow', art: 'veil', color: '#221a52', gradient: 'linear-gradient(10deg, #0b031e 0%, #102257 25%, #412c83 50%, #1e062e 75%, #00020b 100%)' },
  { name: 'Silk', group: 'Flow', art: 'silk', color: '#4a0f17', gradient: 'linear-gradient(125deg, #000000 0%, #7a222a 25%, #450c16 50%, #32070e 75%, #50040f 100%)' },
  { name: 'Tide', group: 'Flow', art: 'tide', color: '#0a3857', gradient: 'linear-gradient(160deg, #05131a 0%, #10516f 25%, #07324e 50%, #07345c 75%, #051b33 100%)' },
  { name: 'Obsidian', group: 'Flow', art: 'obsidian', color: '#13171e', gradient: 'linear-gradient(165deg, #000000 0%, #262c36 25%, #0a0d13 50%, #0f1117 75%, #2e3745 100%)' },
  { name: 'Afterglow', group: 'Flow', art: 'afterglow', color: '#4a1f3e', gradient: 'linear-gradient(155deg, #1d1453 0%, #0f0b2e 25%, #2b0f43 50%, #aa4844 75%, #c14330 100%)' },
  { name: 'Verde', group: 'Flow', art: 'verde', color: '#133a2d', gradient: 'linear-gradient(70deg, #143d2f 0%, #1e4739 25%, #0b291f 50%, #103e2f 75%, #184133 100%)' },
  { name: 'Fluted', group: 'Glass', art: 'fluted', color: '#532142', gradient: 'linear-gradient(125deg, #122360 0%, #28125a 25%, #281331 50%, #b53e3c 75%, #913030 100%)' },
  { name: 'Lagoon', group: 'Glass', art: 'lagoon', color: '#09364c', gradient: 'linear-gradient(130deg, #108181 0%, #166c7f 25%, #020409 50%, #06365d 75%, #063b89 100%)' },
  { name: 'Rose Window', group: 'Glass', art: 'rose-window', color: '#1d173b', gradient: 'linear-gradient(50deg, #10081b 0%, #050722 25%, #160e2f 50%, #30255f 75%, #7a6f83 100%)' },
  { name: 'Refract', group: 'Glass', art: 'refract', color: '#142209', gradient: 'linear-gradient(130deg, #030503 0%, #050705 25%, #091108 50%, #2d4d0c 75%, #406113 100%)' },
  { name: 'Orb', group: 'Glass', art: 'orb', color: '#241232', gradient: 'linear-gradient(135deg, #0a1557 0%, #0c0d35 25%, #0e0729 50%, #6b2836 75%, #00002c 100%)' },
  { name: 'Prism', group: 'Glass', art: 'prism', color: '#28222c', gradient: 'linear-gradient(140deg, #161922 0%, #18181d 25%, #160911 50%, #5d5a65 75%, #000031 100%)' },
  { name: 'Window Light', group: 'Places', art: 'window-light', color: '#3c1e0f', gradient: 'linear-gradient(80deg, #0f0706 0%, #170a07 25%, #2c130a 50%, #834620 75%, #3d1f0e 100%)' },
  { name: 'Palm Shade', group: 'Places', art: 'palm-shade', color: '#1d3525', gradient: 'linear-gradient(145deg, #4d7a56 0%, #375b40 25%, #162b1f 50%, #0b1a13 75%, #030b09 100%)' },
  { name: 'Arches', group: 'Places', art: 'arches', color: '#2b1229', gradient: 'linear-gradient(130deg, #451f30 0%, #4a2133 25%, #1e0d28 50%, #1a0920 75%, #2d0e26 100%)' },
  { name: 'Canyon', group: 'Places', art: 'canyon', color: '#37160d', gradient: 'linear-gradient(110deg, #a14e28 0%, #3a160d 25%, #140706 50%, #35140b 75%, #5d2513 100%)' },
  { name: 'Ridges', group: 'Places', art: 'ridges', color: '#2b2a47', gradient: 'linear-gradient(0deg, #060e1d 0%, #1a284f 25%, #5c475e 50%, #343053 75%, #00041e 100%)' },
  { name: 'Dunes', group: 'Places', art: 'dunes', color: '#502922', gradient: 'linear-gradient(40deg, #b06631 0%, #90502e 25%, #33191b 50%, #381620 75%, #070418 100%)' },
  // Midnight, Royal and Burgundy keep the gradients they always had, so notes
  // and slides already on them take the new picture of the same name.
  { name: 'Midnight', group: 'Essentials', art: 'midnight', color: '#172438', gradient: 'linear-gradient(135deg, #182b45 0%, #0b111e 100%)' },
  { name: 'Royal', group: 'Essentials', art: 'royal', color: '#312e81', gradient: 'linear-gradient(135deg, #37306b 0%, #161428 100%)' },
  { name: 'Emerald', group: 'Essentials', art: 'emerald', color: '#073426', gradient: 'linear-gradient(155deg, #137b59 0%, #0b523c 25%, #05291e 50%, #042118 75%, #01100a 100%)' },
  { name: 'Burgundy', group: 'Essentials', art: 'burgundy', color: '#5b213d', gradient: 'linear-gradient(135deg, #64233e 0%, #25141e 100%)' },
  { name: 'Slate', group: 'Essentials', art: 'slate', color: '#1f252d', gradient: 'linear-gradient(155deg, #4c596a 0%, #323b47 25%, #181d24 50%, #13171d 75%, #070a0e 100%)' },
  { name: 'Black', group: 'Essentials', color: '#101113' },
];

export function matchesBackgroundPreset(background: Background | undefined, preset: BackgroundPreset) {
  return preset.gradient
    ? background?.kind === 'gradient' && background.gradient === preset.gradient
    : background?.kind === 'color' && background.color === preset.color;
}

export function backgroundPresetName(background: Background | undefined) {
  return backgroundPresets.find(preset => matchesBackgroundPreset(background, preset))?.name
    ?? (background?.kind === 'image' ? 'Image background' : background?.kind === 'video' ? 'Video background' : 'Custom background');
}

export function presetBackground(preset: BackgroundPreset): Background {
  return preset.gradient
    ? { kind: 'gradient', color: preset.color, gradient: preset.gradient, overlayOpacity: 0 }
    : { kind: 'color', color: preset.color, overlayOpacity: 0 };
}
