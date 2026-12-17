import type { SceneLayer } from '../../../../shared/production';
import { layerPreset, type LayerPreset } from './layer-layout';

/** Placement only moves the layer. Its look (the Notes slide design, or this
 * scene's own styling) is chosen separately, so it never changes underneath
 * the operator. Full screen also drops card corners and cropping. */
export function notesLayerPreset(layer: SceneLayer, preset: LayerPreset): Partial<SceneLayer> {
  if (preset === 'full') return { ...layerPreset(layer, preset), radius: 0, crop: null };
  if (preset === 'lower-third' || preset === 'upper-third') return { x: 5, y: preset === 'lower-third' ? 68 : 6, width: 90, height: 26 };
  return layerPreset(layer, preset);
}

export function notesLayerPlacement(layer: SceneLayer): 'full' | 'bottom' | 'top' | null {
  if (layer.x === 0 && layer.y === 0 && layer.width === 100 && layer.height === 100) return 'full';
  if (layer.x !== 5 || layer.width !== 90 || layer.height !== 26) return null;
  return layer.y === 68 ? 'bottom' : layer.y === 6 ? 'top' : null;
}

/** Notes design follows Slide appearance in Notes; Custom is styled per scene. */
export type NotesLook = 'design' | 'custom';
export function notesLook(layer: SceneLayer): NotesLook { return layer.channelStyle === 'overlay' ? 'custom' : 'design'; }
export function notesLookPatch(look: NotesLook): Partial<SceneLayer> { return { channelStyle: look === 'custom' ? 'overlay' : 'slide' }; }
