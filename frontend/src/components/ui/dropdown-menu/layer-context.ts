import { createContext } from 'reka-ui'
import type { useOverlayLayer } from '@/composables/useOverlayLayer'

export const [injectDropdownSubLayer, provideDropdownSubLayer] =
  createContext<ReturnType<typeof useOverlayLayer>>('LumenDropdownSubLayer')
