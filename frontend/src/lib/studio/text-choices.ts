import type { Component } from 'vue';
import { AlignCenter, AlignLeft, AlignRight, AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, CaseLower, CaseSensitive, CaseUpper, Minus } from 'lucide-vue-next';
import type { SceneLayer } from '../../../../shared/production';

/** A choice the Studio inspector shows as one button in a row of icons. */
export interface IconChoice<T extends string> { value: T; label: string; icon: Component }

export const TEXT_CASES: readonly IconChoice<NonNullable<SceneLayer['textTransform']>>[] = [
  { value: 'none', label: 'As typed', icon: Minus },
  { value: 'uppercase', label: 'Uppercase', icon: CaseUpper },
  { value: 'lowercase', label: 'Lowercase', icon: CaseLower },
  { value: 'capitalize', label: 'Capitalize each word', icon: CaseSensitive },
];

export const TEXT_ALIGNMENTS: readonly IconChoice<SceneLayer['align']>[] = [
  { value: 'left', label: 'Align text left', icon: AlignLeft },
  { value: 'center', label: 'Align text center', icon: AlignCenter },
  { value: 'right', label: 'Align text right', icon: AlignRight },
];

export const VERTICAL_ALIGNMENTS: readonly IconChoice<NonNullable<SceneLayer['verticalAlign']>>[] = [
  { value: 'top', label: 'Align text top', icon: AlignVerticalJustifyStart },
  { value: 'middle', label: 'Align text middle', icon: AlignVerticalJustifyCenter },
  { value: 'bottom', label: 'Align text bottom', icon: AlignVerticalJustifyEnd },
];
