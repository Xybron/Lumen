<script setup lang="ts">
import { computed,nextTick,ref,shallowRef,watch } from 'vue';
import { useRoute } from 'vue-router';
import { BookOpen,CircleHelp,File,Film,Image,Layers,Library,Monitor,Music2,NotebookPen,Presentation,Radio,Scissors,Timer,Trash2,Users,Video,X } from 'lucide-vue-next';
import { Dialog,DialogContent,DialogTitle,DialogDescription } from '@/components/ui/dialog';
import { currentConfirmation,settleConfirmation,type ConfirmationItem } from '@/composables/useConfirmation';
import { useIdentityStore } from '@/stores/identity';

const route=useRoute(),identity=useIdentityStore(),cancelButton=ref<HTMLButtonElement>();
// Retain text through the closing animation rather than removing the accessible
// title/description while the portaled modal is still on screen.
const displayed=shallowRef(currentConfirmation.value);
const icon=computed(()=>displayed.value?.tone==='danger'?Trash2:displayed.value?.tone==='live'?Radio:CircleHelp);
const itemIcons={presentation:Presentation,scripture:BookOpen,lyrics:Music2,notes:NotebookPen,timer:Timer,scene:Layers,source:Video,media:Image,recording:Film,project:Scissors,export:File,output:Monitor,device:Video,preset:Library,member:Users};
function itemIcon(item:ConfirmationItem){return item.kind?itemIcons[item.kind]:File;}
let originRoute=route.fullPath;
watch(currentConfirmation,value=>{if(value){displayed.value=value;originRoute=route.fullPath;}},{flush:'sync'});
function close(accepted=false){if(displayed.value)settleConfirmation(displayed.value.id,accepted);}
watch(()=>route.fullPath,()=>close());
watch(()=>identity.me?.id,()=>close());
function opening(event:Event){event.preventDefault();cancelButton.value?.focus({preventScroll:true});}
function closing(event:Event){
  event.preventDefault();const target=displayed.value?.returnFocus,sourceRoute=originRoute;
  void nextTick(()=>requestAnimationFrame(()=>{
    if(!currentConfirmation.value&&route.fullPath===sourceRoute&&target?.isConnected&&!target.closest('[inert],[aria-hidden="true"]'))target.focus({preventScroll:true});
  }));
}
function keys(event:KeyboardEvent){
  // App publication chords must never become native button activation here.
  if(event.key==='Enter'&&(event.ctrlKey||event.metaKey||event.altKey)||event.isComposing){event.preventDefault();event.stopPropagation();}
}
</script>

<template>
  <Dialog :open="!!currentConfirmation" @update:open="open=>{if(!open)close();}">
    <DialogContent v-if="displayed" :key="displayed.id" class="lumen-confirmation" :class="`confirmation-${displayed.tone??'default'}`" :show-close-button="false" :workspace-controls="false" @open-auto-focus="opening" @close-auto-focus="closing" @keydown.capture="keys">
      <div class="confirmation-heading">
        <span class="confirmation-icon"><component :is="icon" :size="17" :stroke-width="1.7" aria-hidden="true" /></span>
        <DialogTitle>{{displayed.title}}</DialogTitle>
        <button type="button" class="confirmation-close" aria-label="Cancel confirmation" @click="close()"><X :size="17" aria-hidden="true" /></button>
      </div>
      <ul v-if="displayed.items?.length" class="confirmation-items" aria-label="Affected items">
        <li v-for="(item,index) in displayed.items" :key="index" class="confirmation-item">
          <component :is="itemIcon(item)" :size="17" :stroke-width="1.7" aria-hidden="true" />
          <div><span class="confirmation-item-name">{{item.name}}</span><span v-if="item.description" class="confirmation-item-description">{{item.description}}</span></div>
        </li>
      </ul>
      <div class="confirmation-copy">
        <DialogDescription>{{displayed.description}}</DialogDescription>
        <p v-if="displayed.note" class="confirmation-note">{{displayed.note}}</p>
      </div>
      <ul v-if="displayed.details?.length" class="confirmation-details"><li v-for="detail in displayed.details" :key="detail">{{detail}}</li></ul>
      <div v-if="displayed.warning" class="confirmation-warning"><Radio :size="15" aria-hidden="true" /><div><strong>{{displayed.warning.title}}</strong><p>{{displayed.warning.description}}</p></div></div>
      <div class="confirmation-actions"><button ref="cancelButton" type="button" class="confirmation-button confirmation-cancel" @click="close()">{{displayed.cancelLabel??'Cancel'}}</button><button type="button" class="confirmation-button confirmation-accept" :disabled="currentConfirmation?.id!==displayed.id" @click="close(true)">{{displayed.confirmLabel}}</button></div>
    </DialogContent>
  </Dialog>
</template>
