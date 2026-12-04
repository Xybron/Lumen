import type { Background } from '@/types';

export interface BackgroundPreset {
  name: string;
  group: 'Creative' | 'Gradients' | 'Essentials';
  color: string;
  gradient?: string;
}

// Use the linear-gradient vocabulary shared by CSS previews and the Program
// canvas. Keep the reading area dark, and store the complete style in the draft
// so built-in backgrounds also travel in exported presentations, without files.
export const backgroundPresets: readonly BackgroundPreset[] = [
  { name: 'Verdant', group: 'Creative', color: '#123a2b', gradient: 'linear-gradient(125deg, #34442b 0%, #173c2c 22%, #123125 66%, #34422b 100%)' },
  { name: 'Aurora', group: 'Creative', color: '#09221c', gradient: 'linear-gradient(35deg, #0c211e 0%, #234c40 22%, #376b58 38%, #17392f 54%, #0c211e 78%, #19332e 100%)' },
  { name: 'Ember', group: 'Creative', color: '#201c1a', gradient: 'linear-gradient(145deg, #73371f 0%, #4b2c21 24%, #241e1c 58%, #181717 100%)' },
  { name: 'Prism', group: 'Creative', color: '#171d2e', gradient: 'linear-gradient(125deg, #152535 0%, #1d3040 26%, #2b3c4b 26%, #1b293d 43%, #282238 43%, #342842 66%, #202431 66%, #121b27 100%)' },
  { name: 'Nocturne', group: 'Creative', color: '#151629', gradient: 'linear-gradient(115deg, #121c30 0%, #29213c 30%, #382743 46%, #201b30 65%, #0f1825 100%)' },
  { name: 'Editorial', group: 'Creative', color: '#242820', gradient: 'linear-gradient(125deg, #30362a 0%, #252a22 34%, #20241e 34%, #171c18 100%)' },
  { name: 'Iridescence', group: 'Creative', color: '#182434', gradient: 'linear-gradient(118deg, #0c1726 0%, #254653 17%, #3e4262 30%, #243044 42%, #162332 62%, #344a47 82%, #151e2e 100%)' },
  { name: 'Stained Glass', group: 'Creative', color: '#17212d', gradient: 'linear-gradient(128deg, #122e34 0%, #28505a 19%, #152836 19%, #203e50 35%, #172131 35%, #201d30 64%, #49364d 64%, #302439 82%, #161d2a 82%, #1d2e3a 100%)' },
  { name: 'Gilded', group: 'Creative', color: '#24211d', gradient: 'linear-gradient(132deg, #191b1c 0%, #403b2b 16%, #675a39 23%, #39352a 31%, #1b2020 44%, #1a1d1e 73%, #3f392b 90%, #24231f 100%)' },
  { name: 'Sapphire', group: 'Creative', color: '#13243c', gradient: 'linear-gradient(145deg, #0c1427 0%, #1d3658 22%, #335473 22%, #203b5b 28%, #13243d 28%, #162945 62%, #254762 62%, #193147 78%, #0e192d 100%)' },
  { name: 'Velvet', group: 'Creative', color: '#2b1b30', gradient: 'linear-gradient(105deg, #1c1928 0%, #472d43 18%, #32233b 30%, #211c2e 49%, #36243c 67%, #57334a 82%, #241b2d 100%)' },
  { name: 'Forest Light', group: 'Creative', color: '#172b26', gradient: 'linear-gradient(120deg, #0d201f 0%, #2a4938 19%, #46543b 26%, #233b2d 37%, #142824 54%, #1c3530 76%, #34483a 91%, #132521 100%)' },
  { name: 'Canyon', group: 'Creative', color: '#322328', gradient: 'linear-gradient(155deg, #61402f 0%, #4a3230 22%, #332731 22%, #47303c 43%, #282432 43%, #302737 68%, #1d2230 68%, #141c27 100%)' },
  { name: 'Polar Ribbon', group: 'Creative', color: '#152b36', gradient: 'linear-gradient(32deg, #101c2d 0%, #192b40 24%, #2b4b59 34%, #416263 40%, #294955 47%, #162b3e 58%, #1e3146 81%, #14202f 100%)' },
  { name: 'Obsidian', group: 'Creative', color: '#1c2026', gradient: 'linear-gradient(125deg, #111519 0%, #282d35 24%, #3b414a 25%, #212731 27%, #191e27 48%, #30343b 49%, #1c222a 51%, #141920 77%, #282d34 100%)' },
  { name: 'Rose Quartz', group: 'Creative', color: '#312632', gradient: 'linear-gradient(138deg, #2e2737 0%, #59414d 21%, #6b4e56 28%, #43313f 36%, #292331 54%, #343242 73%, #4c414b 85%, #221f2e 100%)' },
  { name: 'Ocean', group: 'Gradients', color: '#123541', gradient: 'linear-gradient(135deg, #164653 0%, #102834 55%, #0b1826 100%)' },
  { name: 'Dusk', group: 'Gradients', color: '#352137', gradient: 'linear-gradient(135deg, #553149 0%, #32243d 48%, #171b2e 100%)' },
  { name: 'Copper', group: 'Gradients', color: '#432e24', gradient: 'linear-gradient(135deg, #61412b 0%, #382b24 45%, #1d1b1c 100%)' },
  { name: 'Indigo', group: 'Gradients', color: '#252f54', gradient: 'linear-gradient(145deg, #35446b 0%, #24284c 48%, #14172a 100%)' },
  { name: 'Moss', group: 'Gradients', color: '#273a2e', gradient: 'linear-gradient(135deg, #40513a 0%, #26372b 45%, #131f1c 100%)' },
  { name: 'Rosewood', group: 'Gradients', color: '#462a35', gradient: 'linear-gradient(135deg, #653b43 0%, #3e2836 48%, #211b29 100%)' },
  // Preserve the original definitions so saved drafts still match their names.
  { name: 'Midnight', group: 'Essentials', color: '#172438', gradient: 'linear-gradient(135deg, #182b45 0%, #0b111e 100%)' },
  { name: 'Royal', group: 'Essentials', color: '#312e81', gradient: 'linear-gradient(135deg, #37306b 0%, #161428 100%)' },
  { name: 'Emerald', group: 'Essentials', color: '#064e3b' },
  { name: 'Burgundy', group: 'Essentials', color: '#5b213d', gradient: 'linear-gradient(135deg, #64233e 0%, #25141e 100%)' },
  { name: 'Slate', group: 'Essentials', color: '#29313c' },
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
