import type { Channel, ChannelKind } from '@/types';
import type { ProductionState, StudioScene, StudioSource } from '../../../../shared/production';
import { channelProgramScene, channelSceneName, sceneHasChannel } from '../../../../shared/channel-scenes.js';
import { SCENE_TEMPLATES, buildSceneFromTemplate } from './scene-templates';

// Channels with a Lumen full-screen template start from it. Presentations and
// timers use the station's plain full-canvas scene, as they always have.
const FULL_SCREEN_TEMPLATES: Partial<Record<ChannelKind, string>> = {
  scripture: 'preaching-scripture-full',
  lyrics: 'worship-fullscreen',
  notes: 'preaching-notes-full',
};

export function channelSceneTemplateName(kind: ChannelKind): string | undefined {
  return SCENE_TEMPLATES.find(template => template.id === FULL_SCREEN_TEMPLATES[kind])?.name;
}

/** The scene Send to Program makes when no scene shows the channel yet. The
 * station uses it only if it still has to make one when the request arrives. */
export function channelSceneFallback(channel: Channel, state: ProductionState, channels: readonly Channel[]): { scene: StudioScene; sources: StudioSource[] } | undefined {
  const template = SCENE_TEMPLATES.find(item => item.id === FULL_SCREEN_TEMPLATES[channel.kind]);
  if (!template) return undefined;
  const source = state.sources.find(item => item.kind === 'channel' && item.channelId === channel.id);
  const bindings = Object.fromEntries(template.slots.map(slot => [slot.key, source ? `src:${source.id}` : `ch:${channel.id}`]));
  const built = buildSceneFromTemplate(template, bindings, state.sources, channels, channelSceneName(channel.name));
  return { scene: built.scene, sources: built.newSources };
}

export interface SceneProgramLink { channelId: string; name: string; linked: boolean }

/** For each scene, the channels whose Send to Program sends it, linked first. */
export function sceneProgramLinks(state: ProductionState | null | undefined, channels: readonly Channel[]): Map<string, SceneProgramLink[]> {
  const links = new Map<string, SceneProgramLink[]>();
  if (!state) return links;
  for (const channel of channels) {
    const target = channelProgramScene(state, channel.id);
    if (!target) continue;
    const list = links.get(target.scene.id) ?? [];
    list.push({ channelId: channel.id, name: channel.name, linked: target.linked });
    links.set(target.scene.id, list.sort((a, b) => Number(b.linked) - Number(a.linked)));
  }
  return links;
}

/** The channels a scene shows, for its “Use for … Send to Program” menu items. */
export function sceneLinkOptions(state: ProductionState | null | undefined, scene: StudioScene, channels: readonly Channel[]): SceneProgramLink[] {
  if (!state) return [];
  return channels.filter(channel => sceneHasChannel(state, scene, channel.id)).map(channel => ({ channelId: channel.id, name: channel.name,
    linked: !!state.channelScenes?.some(link => link.channelId === channel.id && link.sceneId === scene.id) }));
}
