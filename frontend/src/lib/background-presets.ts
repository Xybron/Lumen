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
