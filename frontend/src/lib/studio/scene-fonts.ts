import type { ProductionState, StudioScene } from '../../../../shared/production';
import type { FontUse } from '../fonts';
import { lyricsStyle } from './lyrics-design';
import { scriptureStyle } from './scripture-design';

/** The fonts of every scene on this station, also of those not on a screen yet: a scene that is
 * taken live later finds its fonts ready. */
export function sceneFonts(state: Pick<ProductionState, 'scenes' | 'program' | 'outputs'>): FontUse[] {
  const scenes: (StudioScene | null)[] = [...state.scenes, state.program, ...state.outputs.map(output => output.scene)];
  return scenes.flatMap(scene => scene?.layers ?? []).filter(layer => layer.kind === 'text' || layer.kind === 'source').flatMap(layer => [layer,
    ...(layer.scripture ? (['body', 'reference', 'version', 'attribution'] as const).map(element => scriptureStyle(layer, element)) : []),
    ...(layer.lyrics ? (['body', 'title', 'section', 'credits'] as const).map(element => lyricsStyle(layer, element)) : []),
  ]).map(style => ({ id: style.fontFamily, weight: style.fontWeight, italic: style.italic }));
}
