import type { ProductionState } from '../../shared/production.js';
import type { Channel, Item } from './schema.js';
import type { RelayHandle } from './ws.js';

/** What timers and workflows share: both switch Program and the screens without anybody there. */

/** What Program (null) or one screen shows. The token changes whenever anyone changes that, so whoever switches by
 * itself can tell that someone else has the word there. `run` is the id of this showing, as the engine knows it. */
export function showingAt(state: ProductionState, outputId: string | null): { name: string; token: string; run: string | null } {
  if (!outputId) {
    const run = state.programTransition?.id ?? null;
    return { name: 'Program', run, token: `${run ?? ''}:${state.program?.id ?? ''}:${state.channelInsert?.id ?? ''}` };
  }
  const output = state.outputs.find(output => output.id === outputId);
  return { name: output?.name ?? 'A screen', run: output?.sceneRunId ?? null, token: output ? `${output.mode}:${output.sceneRunId ?? ''}:${output.scene?.id ?? ''}` : 'removed' };
}
export const hasSlides = (channel: Channel | undefined): channel is Channel => !!channel && ['presentation', 'prayer', 'announcement', 'notes'].includes(channel.kind);
/** Puts a presentation on one of its slides, wherever it shows. */
export function sendSlide(relay: RelayHandle, channel: Channel, items: readonly Item[], index: number) {
  const payload = { channelId: channel.id, playlistId: channel.playlistId, index, itemId: items[index].id, mode: 'manual', playing: false,
    blanked: false, startedAt: null, elapsedMs: 0, durationMs: items[index].durationMs, listeningManual: true };
  for (const t of ['state', 'mobile-channel-state']) relay.injectRemote({ t, channel: channel.id, payload });
}
