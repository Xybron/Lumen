<script setup lang="ts">
import type { DialogContentEmits, DialogContentProps } from 'reka-ui'

import type { HTMLAttributes } from 'vue'
import { computed, nextTick, ref, useAttrs, watch } from 'vue'
import { reactiveOmit } from '@vueuse/core'
import { XIcon } from 'lucide-vue-next'
import {
  DialogClose,
  DialogContent,
  DialogPortal,
  useForwardPropsEmits,
  injectDialogRootContext,
} from 'reka-ui'
import { cn } from '@/lib/utils'
import { dialogReturnTargets } from '@/lib/dialog-focus'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { useDialogViewport } from '@/composables/useDialogViewport'
import { Button } from '@/components/ui/button'
import DialogOverlay from './DialogOverlay.vue'
import { useWorkspaceDockHost, workspaceDockVisible, workspaceNavigating, workspaceNavigationVersion } from '@/composables/useWorkspaceDock'
import { useMultiview } from '@/composables/useMultiview'

defineOptions({
  inheritAttrs: false,
})

const props = withDefaults(defineProps<DialogContentProps & { class?: HTMLAttributes['class'], showCloseButton?: boolean, workspaceControls?: boolean, avoidDock?: boolean, layout?: 'flow' | 'structured', position?: 'center' | 'bottom' | 'left' | 'right' | 'fullscreen' }>(), {
  showCloseButton: true,
  workspaceControls: true,
  avoidDock: true,
  position: 'center',
  layout: 'flow',
})
const emits = defineEmits<DialogContentEmits>()

const delegatedProps = reactiveOmit(props, 'class', 'showCloseButton', 'workspaceControls', 'avoidDock', 'position', 'layout')

const forwarded = useForwardPropsEmits(delegatedProps, emits)
const context = injectDialogRootContext()
const multiview = useMultiview()
const { zIndex, covered } = useOverlayLayer(() => context.open.value, 'dialog')
const viewport = useDialogViewport(() => context.open.value, () => props.avoidDock && props.position !== 'fullscreen' && props.workspaceControls && workspaceDockVisible.value)
const panelStyle = computed(() => {
  const { availableHeight, top, bottom, height, width } = viewport.value
  if (props.position === 'fullscreen') return { maxHeight: `${height}px` }
  const dockInsets = props.position === 'center' && props.workspaceControls && multiview.activeDock.value
    ? multiview.dockInsets.value
    : null
  const availableWidth = dockInsets ? Math.max(320, width - dockInsets.left - dockInsets.right) : 0
  return {
    '--workspace-dialog-available-height': `${availableHeight}px`,
    maxHeight: `${availableHeight}px`,
    top: props.position === 'bottom' ? 'auto' : `${props.position === 'center' ? (top + bottom) / 2 : top}px`,
    bottom: props.position === 'bottom' ? `${height - bottom}px` : 'auto',
    ...(dockInsets ? {
      left: `${dockInsets.left + availableWidth / 2}px`,
      maxWidth: `${Math.max(300, availableWidth - 32)}px`,
      '--workspace-dialog-available-width': `${Math.max(300, availableWidth - 32)}px`,
    } : {}),
    ...(props.position === 'left' || props.position === 'right' ? { height: `${availableHeight}px` } : {}),
  }
})
const attrs = useAttrs()
// Naming and modal semantics belong to the actual role=dialog element, while
// styling, test hooks and panel keyboard listeners stay on the visible card.
const isSemantic = (key: string) => key === 'id' || key === 'role' || key.startsWith('aria-')
const layerAttrs = () => Object.fromEntries(Object.entries(attrs).filter(([key]) => isSemantic(key)))
const panelAttrs = () => Object.fromEntries(Object.entries(attrs).filter(([key]) => !isSemantic(key)))
const dockHost = ref<HTMLElement | null>(null)
const coveredByDialog = useWorkspaceDockHost(dockHost, () => context.open.value)
let returnTargets: HTMLElement[] = [], origin = '', navigationVersion = 0
const locationKey = () => window.location.pathname + window.location.search + window.location.hash
watch(() => context.open.value, open => {
  if (!open) return
  origin = locationKey()
  navigationVersion = workspaceNavigationVersion.value
  const active = document.activeElement
  let opener = active instanceof HTMLElement && active !== document.body ? active : null
  const activeDialog = opener?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? null
  // A selected menu item disappears as its dialog opens. Return to the stable
  // menu button instead of asking the browser to focus that removed item.
  let menu = opener?.closest<HTMLElement>('[role="menu"]')
  const seen = new Set<HTMLElement>()
  while (menu && !seen.has(menu)) {
    seen.add(menu)
    const trigger = menu.getAttribute('aria-labelledby')?.split(/\s+/).map(id => document.getElementById(id)).find(element => element instanceof HTMLElement)
    if (!(trigger instanceof HTMLElement)) break
    opener = trigger
    menu = trigger.closest<HTMLElement>('[role="menu"]')
  }
  const parentDialog = opener?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? activeDialog
  // A popover, like the ⋯ menu, closes as its item opens a dialog: fall back
  // to the button that opened the popover.
  const popover = opener?.closest<HTMLElement>('[data-reka-popper-content-wrapper] > [id]')
  const popoverButton = popover ? document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(popover.id)}"]`) : null
  returnTargets = [...new Set([
    opener,
    popoverButton,
    parentDialog,
    ...(parentDialog ? dialogReturnTargets.get(parentDialog) ?? [] : []),
  ].filter((element): element is HTMLElement => element !== null))]
}, { immediate: true, flush: 'sync' })
watch([dockHost, () => context.open.value], ([host, open]) => {
  const layer = host?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]')
  if (open && layer) dialogReturnTargets.set(layer, returnTargets)
}, { flush: 'post' })
// Toasts sit above dialogs and stay clickable. A click on one is not a click
// outside the dialog, so it never closes the dialog behind it.
function interactOutside(event: DialogContentEmits['interactOutside'][0]) {
  const target = event.detail.originalEvent.target
  if (target instanceof Element && target.closest('[data-sonner-toaster]')) event.preventDefault()
  emits('interactOutside', event)
}
function restoreFocus(event: Event) {
  emits('closeAutoFocus', event)
  if (event.defaultPrevented || !returnTargets.length) return
  event.preventDefault()
  const targets = returnTargets, source = origin, version = navigationVersion
  void nextTick(() => requestAnimationFrame(() => {
    if (context.open.value || workspaceNavigating.value || workspaceNavigationVersion.value !== version || locationKey() !== source) return
    for (const element of targets) {
      if (!element?.isConnected || element.closest('[inert], [aria-hidden="true"]') || !element.getClientRects().length || element.matches(':disabled')) continue
      element.focus({ preventScroll: true })
      break
    }
  }))
}
const placement = {
  center: 'workspace-dialog-centered max-w-[calc(100%-1.5rem)] sm:max-w-sm max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] gap-4 p-4 sm:p-6 top-1/2 left-1/2 w-[calc(100%-1.5rem)] -translate-x-1/2 -translate-y-1/2 data-open:zoom-in-95 data-closed:zoom-out-95 duration-100',
  bottom: 'workspace-dialog-edge bottom-0 left-0 right-0 w-full max-w-none max-h-[85dvh] gap-3 p-4 rounded-b-none data-open:slide-in-from-bottom data-closed:slide-out-to-bottom duration-200',
  left: 'workspace-dialog-edge inset-y-0 left-0 w-[280px] max-w-[85vw] gap-2 p-2 sm:p-3 rounded-l-none data-open:slide-in-from-left data-closed:slide-out-to-left duration-200',
  right: 'workspace-dialog-edge inset-y-0 right-0 w-[320px] max-w-[88vw] gap-2 p-2 sm:p-3 rounded-r-none data-open:slide-in-from-right data-closed:slide-out-to-right duration-200',
  fullscreen: 'inset-0 w-full h-dvh max-w-none gap-0 p-0 rounded-none',
}
</script>

<template>
  <DialogPortal>
    <DialogOverlay :style="{ zIndex: zIndex - 1 }" />
    <DialogContent
      v-bind="{ ...forwarded, ...layerAttrs(), onCloseAutoFocus: restoreFocus, onInteractOutside: interactOutside }"
      :aria-modal="context.modal.value ? true : undefined"
      :inert="covered || coveredByDialog || !context.open.value || undefined"
      :aria-hidden="covered || coveredByDialog || !context.open.value ? true : undefined"
      :style="{ zIndex }"
      class="workspace-dialog-layer data-closed:animate-out data-closed:fade-out-0"
      :class="position === 'center' ? 'duration-100' : 'duration-200'"
    >
    <div
      data-slot="dialog-content"
      :data-state="context.open.value ? 'open' : 'closed'"
      :data-placement="position"
      :data-has-close="showCloseButton ? '' : undefined"
      v-bind="panelAttrs()"
      :style="panelStyle"
      :class="cn('workspace-dialog-panel panel text-textprimary data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 flex flex-col text-sm fixed outline-none overflow-y-auto overscroll-contain motion-reduce:animate-none', placement[position], { 'workspace-dialog-with-dock': workspaceDockVisible && workspaceControls, 'workspace-dialog-structured': layout === 'structured', 'workspace-dialog-compact': viewport.availableHeight < 320, 'workspace-dialog-short': viewport.availableHeight < 480 }, props.class)"
    >
      <slot />

      <DialogClose
        v-if="showCloseButton"
        data-slot="dialog-close"
        as-child
      >
        <Button variant="ghost" class="absolute top-2 right-2" size="icon-sm">
          <XIcon />
          <span class="sr-only">Close</span>
        </Button>
      </DialogClose>
    </div>
    <!-- Blocking confirmations temporarily hide utility controls without
         destroying their playback state or the operator's layout. -->
    <div v-show="workspaceControls" ref="dockHost" class="workspace-dialog-dock" />
    </DialogContent>
  </DialogPortal>
</template>

<style>
.workspace-dialog-layer { position: fixed; inset: 0; z-index: 50; pointer-events: none !important; outline: none; }
.workspace-dialog-panel { pointer-events: auto; min-width: 0; box-sizing: border-box; }
.workspace-dialog-dock { pointer-events: none; }
.workspace-dialog-panel > [data-slot="dialog-header"], .workspace-dialog-panel [data-slot="dialog-footer"] { flex-shrink: 0; }
.workspace-dialog-panel [data-slot="dialog-title"], .workspace-dialog-panel [data-slot="dialog-description"] { overflow-wrap: anywhere; }
</style>
