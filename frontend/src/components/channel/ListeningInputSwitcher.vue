<script setup lang="ts">
import {computed} from 'vue';
import {Mic,RefreshCw,LoaderCircle} from 'lucide-vue-next';
import {useSharedListeningStore} from '@/stores/shared-listening';
import {useListeningInput} from '@/composables/useListeningInput';
import { Notice } from '@/components/ui/notice';
const shared=useSharedListeningStore();
const {devices,refreshing,refreshDevices,deviceId,syncCaptureInfo}=useListeningInput();
const current=computed(()=>shared.inputInfo?.deviceId??'');
async function change(event:Event){
  const select=event.target as HTMLSelectElement,next=select.value;select.value=current.value;
  await shared.changeInput(next);
  if(!shared.inputError&&shared.inputInfo){deviceId.value=shared.inputInfo.deviceId;syncCaptureInfo(shared.inputInfo);}
}
</script>
<template>
  <section class="listen-input-switcher">
    <div class="input-heading"><Mic :size="15" /><span>Shared audio input</span><button type="button" aria-label="Refresh audio inputs" :disabled="refreshing||shared.inputBusy" @click="refreshDevices()"><RefreshCw :size="14" /></button></div>
    <select v-if="shared.canChangeInput" :value="current" @change="change" :disabled="shared.inputBusy" aria-label="Shared audio input">
      <option value="">System default microphone</option>
      <option v-if="current&&!devices.some(d=>d.deviceId===current)" :value="current" disabled>{{shared.inputInfo?.label||'Current input'}}</option>
      <option v-for="(device,index) in devices" :key="device.deviceId||index" :value="device.deviceId">{{device.label||`Audio input ${index+1}`}}</option>
    </select>
    <p v-else>{{shared.session?.inputLabel||'Shared audio'}} · Change on the station that started listening.</p>
    <p v-if="shared.canChangeInput" role="status"><LoaderCircle v-if="shared.inputBusy" :size="13" class="spin" />{{shared.inputBusy?'Switching input…':'Applies to all linked channels. Settings stay the same.'}}</p>
    <Notice v-if="shared.inputError" class="input-error" :message="shared.inputError" />
  </section>
</template>
<style scoped>
.listen-input-switcher{display:grid;gap:12px;min-width:0;padding:14px;border:1px solid var(--border-subtle,#ffffff14);border-radius:14px;background:var(--surface-2,#1b1e20)}
.input-heading{display:flex;align-items:center;gap:8px;color:var(--text-muted,#a4a6ad);font-size:12px}.input-heading span{flex:1}.input-heading button{display:grid;place-items:center;padding:5px;border:0;border-radius:6px;background:transparent;color:inherit;cursor:pointer}
select{width:100%;min-width:0}button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
p{display:flex;align-items:center;gap:6px;margin:0;color:var(--text-muted,#a4a6ad);font-size:11px;line-height:1.6}.input-error{color:var(--danger,#efaba2)}.spin{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
</style>
