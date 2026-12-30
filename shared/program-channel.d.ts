import type { ProductionState, SceneLayer, StudioOutput } from './production.js';

export function programChannelLayer(state: ProductionState | null | undefined, channelId: string): SceneLayer | null;
export function programChannelVisible(state: ProductionState | null | undefined, channelId: string): boolean;
export function screensWithChannel(state: ProductionState | null | undefined, channelId: string): StudioOutput[];
