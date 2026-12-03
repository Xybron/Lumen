<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { LoaderCircle } from 'lucide-vue-next';
import { recapHTML } from '../../../../shared/recap.js';
import type { RecapBrand, RecapContent, RecapDesign } from '../../../../shared/recap.js';

const props = defineProps<{content:RecapContent;design:RecapDesign;brand:RecapBrand;format:'images'|'pdf';pageIndex:number}>();
const emit = defineEmits<{'update:pageIndex':[index:number];ready:[count:number];error:[message:string]}>();
type Preview = {id:number;html:string;ratio:string;phase:'pending'|'active'|'outgoing';count:number;page:number;ready:boolean};
const previews = ref<Preview[]>([]), updating = ref(true), failed = ref(false);
const frames = new Map<number,HTMLIFrameElement>();
const active = computed(() => previews.value.find(preview => preview.phase === 'active'));
const state = computed(() => failed.value ? 'error' : updating.value ? active.value ? 'updating' : 'loading' : previews.value.some(preview => preview.phase === 'outgoing') ? 'transitioning' : 'ready');
let sequence = 0, disposed = false;
let debounce:ReturnType<typeof setTimeout>|undefined, deadline:ReturnType<typeof setTimeout>|undefined, transition:ReturnType<typeof setTimeout>|undefined;

function frameRef(id:number, element:unknown) {
  if(element instanceof HTMLIFrameElement) frames.set(id,element);
  else frames.delete(id);
}
function showPage(preview:Preview) {
  preview.page = Math.max(0,Math.min(preview.count-1,props.pageIndex));
  preview.ready = false;
  frames.get(preview.id)?.contentWindow?.postMessage({type:'recap-page',index:preview.page},'*');
}
function finishTransition() {
  clearTimeout(transition);transition=undefined;
  previews.value = previews.value.filter(preview => preview.phase !== 'outgoing');
  promote();
}
function promote() {
  const next = previews.value.find(preview => preview.phase === 'pending' && preview.ready);
  // Finish the visible blend before replacing its base layer. This keeps even
  // rapid successive choices opaque, with at most three isolated documents.
  if(!next || previews.value.some(preview => preview.phase === 'outgoing')) return;
  clearTimeout(deadline);
  const previous = active.value;
  if(previous) previous.phase = 'outgoing';
  next.phase = 'active';updating.value=false;
  emit('update:pageIndex',next.page);emit('ready',next.count);emit('error','');
  // Refit after the frame becomes visible too: desktop compositors can defer
  // the hidden document's viewport until its layer is promoted.
  void nextTick(() => { if(!disposed && active.value?.id === next.id) showPage(next); });
  if(previous) {
    if(matchMedia('(prefers-reduced-motion: reduce)').matches) finishTransition();
    else transition=setTimeout(finishTransition,260);
  }
}
function fail(id:number,message:string) {
  if(!previews.value.some(preview => preview.id === id && preview.phase === 'pending')) return;
  clearTimeout(deadline);
  previews.value=previews.value.filter(preview => preview.id !== id);
  updating.value=false;failed.value=true;emit('error',message);
}
function prepare() {
  if(disposed) return;
  const id=++sequence;
  try {
    const ratio=props.format === 'pdf'
      ? props.design.pdfOrientation === 'landscape' ? '1123 / 794' : '794 / 1123'
      : {portrait:'4 / 5',square:'1 / 1',story:'9 / 16',landscape:'16 / 9'}[props.design.shape];
    previews.value.push({id,html:recapHTML(props.content,props.design,props.brand,props.format,true),ratio,phase:'pending',count:0,page:0,ready:false});
    deadline=setTimeout(() => fail(id,'The preview could not be prepared. Choose another style or reopen Design.'),15000);
  } catch(cause) {
    updating.value=false;failed.value=true;emit('error',(cause as Error).message);
  }
}
function message(event:MessageEvent) {
  const preview=previews.value.find(item => frames.get(item.id)?.contentWindow === event.source);
  if(!preview || preview.phase !== 'pending') return;
  if(event.data?.type === 'recap-ready' && Number.isInteger(event.data.count) && event.data.count > 0 && event.data.count <= 100) {
    preview.count=event.data.count;showPage(preview);
  } else if(event.data?.type === 'recap-page-ready' && preview.count && event.data.index === preview.page) {
    preview.ready=true;promote();
  } else if(event.data?.type === 'recap-error') fail(preview.id,String(event.data.message));
}
watch(() => [props.content,props.design,props.brand,props.format],() => {
  clearTimeout(debounce);clearTimeout(deadline);
  previews.value=previews.value.filter(preview => preview.phase !== 'pending');
  updating.value=true;failed.value=false;emit('error','');
  debounce=setTimeout(prepare,active.value ? 90 : 0);
},{deep:true,immediate:true});
watch(() => props.pageIndex,() => {
  for(const preview of previews.value) if(preview.count && preview.phase !== 'outgoing') showPage(preview);
});
onMounted(() => window.addEventListener('message',message));
onBeforeUnmount(() => {
  disposed=true;clearTimeout(debounce);clearTimeout(deadline);clearTimeout(transition);
  window.removeEventListener('message',message);frames.clear();
});
</script>

<template>
  <div class="recap-stage" :data-preview-state="state" :aria-busy="updating">
    <iframe v-for="preview in previews" :key="preview.id" :ref="element => frameRef(preview.id,element)"
      :title="preview.phase === 'active' ? 'Designed recap preview' : preview.phase === 'pending' ? 'Preparing recap preview' : 'Previous recap preview'"
      :class="['recap-preview-frame',`recap-preview-${preview.phase}`,{'recap-preview-reveal':preview.phase === 'active' && previews.some(item => item.phase === 'outgoing')}]"
      :aria-hidden="preview.phase !== 'active' || undefined"
      :tabindex="preview.phase === 'active' ? 0 : -1" sandbox="allow-scripts" :srcdoc="preview.html" :style="{aspectRatio:preview.ratio}"
      @animationend="preview.phase === 'active' && finishTransition()" />
    <div v-if="!active&&!failed" class="recap-preview-loading" role="status" aria-label="Preparing preview"><LoaderCircle :size="20" class="recap-spin" /></div>
  </div>
</template>
