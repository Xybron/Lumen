import type { ProductionState, StudioScene } from './production.js';

type ScenesState = Pick<ProductionState, 'scenes' | 'sources' | 'channelScenes'>;

export function channelLayerArea(state: Pick<ProductionState, 'sources'>, scene: StudioScene, channelId: string): number;
export function sceneHasChannel(state: Pick<ProductionState, 'sources'>, scene: StudioScene, channelId: string): boolean;
export function channelScenes(state: ScenesState | null | undefined, channelId: string): StudioScene[];
export function linkedChannelScene(state: ScenesState | null | undefined, channelId: string): StudioScene | null;
export function channelFullScreenScene(state: ScenesState | null | undefined, channelId: string): StudioScene | null;
export function channelProgramScene(state: ScenesState | null | undefined, channelId: string): { scene: StudioScene; linked: boolean } | null;
export function channelSceneName(channelName: string): string;
export function fullScreenChannelScene(channel: { name: string }, sourceId: string, id: (prefix: string) => string): StudioScene;
