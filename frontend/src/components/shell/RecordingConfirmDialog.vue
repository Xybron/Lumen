<script setup lang="ts">
import { reactive, ref, toRef } from 'vue';
import { Circle, FolderOpen, LoaderCircle, Monitor, Volume2, VolumeX, X } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/notice';
import SegmentedMeter from '@/components/audio/SegmentedMeter.vue';
import ProgramSoundNotice from '@/components/audio/ProgramSoundNotice.vue';
import { useProgramSound } from '@/composables/useProgramSound';
import { audioMeterPercent } from '@/lib/studio/audio-meter';
const props=defineProps<{open:boolean;busy:boolean;programName:string;muted:boolean;blocked:string}>();
const emit=defineEmits<{'update:open':[open:boolean];confirm:[]}>();
const cancel=ref<HTMLButtonElement|null>(null);
const sound=reactive(useProgramSound(toRef(props,'open')));
function close(){if(!props.busy)emit('update:open',false);}
function opening(event:Event){event.preventDefault();cancel.value?.focus({preventScroll:true});}
function keys(event:KeyboardEvent){
  if(event.isComposing||event.key==='Enter'&&(event.metaKey||event.ctrlKey||event.altKey)){event.preventDefault();event.stopPropagation();}
}
</script>
<template>
  <Dialog :open="open" @update:open="value=>{if(!value)close();}">
    <DialogContent class="record-confirm" :show-close-button="false" :workspace-controls="false" @open-auto-focus="opening" @keydown.capture="keys" @escape-key-down="busy&&$event.preventDefault()" @interact-outside="busy&&$event.preventDefault()">
      <div class="record-confirm-art" aria-hidden="true"><img src="/images/lumen-recording-glass.webp" alt="" /></div>
      <button type="button" class="record-confirm-close" aria-label="Cancel recording" :disabled="busy" @click="close"><X :size="17"/></button>
      <div class="record-confirm-body">
        <div class="record-confirm-heading"><DialogTitle>Start recording?</DialogTitle><DialogDescription>Capture Program and its audio on this station.</DialogDescription></div>
        <div class="record-confirm-summary">
          <div><Monitor :size="16"/><span><small>Program</small><strong>{{programName}}</strong></span></div>
          <div v-if="muted"><VolumeX :size="16"/><span>Output audio is muted</span></div>
          <div v-else data-testid="record-confirm-sound"><Volume2 :size="16"/><span><small>{{sound.label}}</small><strong>{{sound.name}}</strong><SegmentedMeter v-if="sound.level!==null" :percent="audioMeterPercent(sound.level)" label="Audio level"/></span></div>
        </div>
        <ProgramSoundNotice v-if="!muted" :sound="sound" :disabled="busy"/>
        <p class="record-confirm-destination"><FolderOpen :size="15"/><span>Saved in <strong>Recordings</strong>, ready to review and edit.</span></p>
        <Notice v-if="blocked" class="record-confirm-error" :message="blocked" />
        <div class="record-confirm-actions">
          <button ref="cancel" type="button" class="record-confirm-button" :disabled="busy" @click="close">Cancel</button>
          <button type="button" class="record-confirm-button record-confirm-start" :disabled="busy||!!blocked" @click="emit('confirm')"><LoaderCircle v-if="busy" :size="15" class="animate-spin"/><Circle v-else :size="14"/>{{busy?'Starting…':'Start recording'}}</button>
        </div>
      </div>
    </DialogContent>
  </Dialog>
</template>
<style>
.record-confirm[data-slot=dialog-content]{width:440px;max-width:calc(100vw - 24px);padding:0!important;gap:0;isolation:isolate;background:var(--surface-1)}
.record-confirm-art{height:240px;min-height:120px;flex-shrink:0;overflow:hidden;background:var(--surface-1);mask-image:linear-gradient(#000 70%,transparent)}
.record-confirm-art img{width:100%;height:100%;object-fit:cover;object-position:center 40%}
.record-confirm-body{padding:4px 24px 24px;display:grid;gap:20px}
.record-confirm-heading{display:grid;gap:8px}
.record-confirm-heading [data-slot=dialog-title]{font-size:22px;line-height:1.25;letter-spacing:-.5px;font-weight:600}
.record-confirm-heading [data-slot=dialog-description]{font-size:13px;line-height:1.6;color:var(--text-muted)}
.record-confirm-summary{display:grid;gap:13px;border:1px solid var(--border-hair);border-radius:var(--radius-control);padding:14px;background:var(--surface-2);font-size:12px}
.record-confirm-summary>div{display:flex;align-items:center;gap:11px;color:var(--text-muted);min-width:0}.record-confirm-summary svg{flex-shrink:0}
.record-confirm-summary>div>span{flex:1;min-width:0}.record-confirm-summary .segmented-meter{margin-top:9px;height:7px}
.record-confirm-summary small{display:block;color:var(--text-muted);font-size:11px;margin-bottom:3px}.record-confirm-summary strong{font-weight:500;color:var(--text-primary);overflow-wrap:anywhere}
.record-confirm-destination{display:flex;gap:9px;align-items:flex-start;color:var(--text-muted);font-size:12px;line-height:1.6;margin:0}.record-confirm-destination svg{flex-shrink:0;margin-top:2px}.record-confirm-destination strong{color:var(--text-primary);font-weight:500}
.record-confirm-actions{display:flex;justify-content:flex-end;gap:8px}
.record-confirm-button{min-height:36px;display:inline-flex;align-items:center;justify-content:center;gap:var(--control-gap);padding:var(--control-padding);border:1px solid var(--border-glow);border-radius:var(--radius-control);font-size:var(--control-font-size);line-height:var(--control-line-height);background:var(--surface-2);color:var(--text-primary);white-space:nowrap}
.record-confirm-button:hover:not(:disabled){background:var(--surface-3)}.record-confirm-start{background:var(--accent);border-color:transparent;color:var(--accent-foreground);font-weight:600}.record-confirm-start:hover:not(:disabled){background:var(--accent-hover)}
.record-confirm-close{position:absolute;right:12px;top:12px;display:grid;place-items:center;width:32px;height:32px;border-radius:var(--radius-control);color:var(--text-muted);background:var(--surface-1)}.record-confirm-close:hover:not(:disabled){color:var(--text-primary);background:var(--surface-3)}
.record-confirm button:disabled{opacity:.45;cursor:not-allowed}.record-confirm-error{font-size:12px;line-height:1.5;color:var(--status-live)}
@media(max-height:650px){.record-confirm-art{height:150px}.record-confirm-body{gap:16px}}
@media(max-width:400px){.record-confirm-body{padding:4px 18px 18px}.record-confirm-actions>button{flex:1}.record-confirm-art{height:200px}}
@media(pointer:coarse){.record-confirm-button,.record-confirm-close{min-height:44px}.record-confirm-close{width:44px}}
</style>
