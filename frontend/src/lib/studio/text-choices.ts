import type { Component } from 'vue';
import { AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, CaseSensitive, CaseUpper, CaseLower } from 'lucide-vue-next';
import type { SceneLayer } from '../../../../shared/production';

/** A choice the Studio inspector shows as one button in a row of icons. */
export interface IconChoice<T extends string> { value: T; label: string; icon: Component }

export const TEXT_CASES: readonly IconChoice<NonNullable<SceneLayer['textTransform']>>[] = [
  { value: 'none', label: 'Original case', icon: CaseSensitive },
  { value: 'uppercase', label: 'Uppercase', icon: CaseUpper },
  { value: 'lowercase', label: 'Lowercase', icon: CaseLower },
];

export const VERTICAL_ALIGNMENTS: readonly IconChoice<NonNullable<SceneLayer['verticalAlign']>>[] = [
  { value: 'top', label: 'Align text top', icon: AlignVerticalJustifyStart },
  { value: 'middle', label: 'Align text middle', icon: AlignVerticalJustifyCenter },
  { value: 'bottom', label: 'Align text bottom', icon: AlignVerticalJustifyEnd },
];
