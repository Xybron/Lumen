import type { ProductionState, StudioOutput, StudioScene } from '../../../../shared/production';

/** Where a screen pinned to a scene stands against that scene's edits. */
export interface PinnedEdits {
  /** Updates as you edit (the default), rather than keeping a copy until Update scene. */
  follows: boolean;
  /** Shows an older copy than the scene. */
  behind: boolean;
}

/** Null when the screen follows Program, or keeps the last copy of a deleted scene. */
export function pinnedEdits(output: StudioOutput, scenes: readonly StudioScene[], saving = false): PinnedEdits | null {
  const copy = output.mode === 'scene' ? output.scene : null;
  const scene = copy && scenes.find(item => item.id === copy.id);
  if (!copy || !scene) return null;
  const follows = !output.holdEdits;
  // A following screen catches up when the save lands. The server writes the
  // scene and its copies in one order, so equal scenes serialize alike.
  const behind = !(follows && saving) && JSON.stringify(scene) !== JSON.stringify(copy);
  return { follows, behind };
}

export function pinnedEditsLabel({ follows, behind }: PinnedEdits) {
  return (follows ? 'Updates as you edit' : 'Keeps a copy') + (behind ? ' · Edits waiting' : '');
}

export interface SceneScreen extends PinnedEdits { outputId: string; name: string }

/** For each scene, the screens pinned to it, in output order. */
export function sceneScreens(state: ProductionState | null | undefined, saving = false): Map<string, SceneScreen[]> {
  const screens = new Map<string, SceneScreen[]>();
  for (const output of state?.outputs ?? []) {
    const edits = pinnedEdits(output, state!.scenes, saving);
    if (!edits) continue;
    const sceneId = output.scene!.id, list = screens.get(sceneId) ?? [];
    list.push({ outputId: output.id, name: output.name, ...edits });
    screens.set(sceneId, list);
  }
  return screens;
}
