import type { InjectionKey } from 'vue';
import type { TilePainter } from './tiles';

export const PAINTER: InjectionKey<TilePainter> = Symbol('painter');
