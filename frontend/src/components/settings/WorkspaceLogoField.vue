<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { ImageUp, LoaderCircle, Upload } from 'lucide-vue-next';
import { Notice } from '@/components/ui/notice';

const props=defineProps<{modelValue:string;disabled:boolean}>();
const emit=defineEmits<{'update:modelValue':[logo:string];busy:[value:boolean]}>();
const input=ref<HTMLInputElement|null>(null),busy=ref(false),dragging=ref(false),error=ref('');
let generation=0;
function invalidate(){generation++;busy.value=false;dragging.value=false;emit('busy',false);}
watch(()=>[props.modelValue,props.disabled],()=>{invalidate();error.value='';});
onBeforeUnmount(invalidate);
async function readLogo(file?:File){
  if(!file||props.disabled||busy.value)return;
  error.value='';
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>8_000_000){error.value='Choose a PNG, JPG or WebP image up to 8 MB.';return;}
  const token=++generation;busy.value=true;emit('busy',true);
  let bitmap:ImageBitmap|undefined;
  try{
    bitmap=await createImageBitmap(file);
    if(token!==generation||props.disabled)return;
    const scale=Math.min(1,384/bitmap.width,192/bitmap.height),canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const context=canvas.getContext('2d');if(!context)throw new Error('Image canvas unavailable');
    context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    emit('update:modelValue',canvas.toDataURL('image/png'));
  }catch{if(token===generation)error.value='This image could not be opened. Choose another logo.';}
  finally{bitmap?.close();if(token===generation){busy.value=false;emit('busy',false);}}
}
function choose(event:Event){const field=event.target as HTMLInputElement,file=field.files?.[0];field.value='';void readLogo(file);}
function drop(event:DragEvent){dragging.value=false;void readLogo(event.dataTransfer?.files[0]);}
function remove(){if(!props.disabled&&!busy.value){error.value='';emit('update:modelValue','');}}
</script>
<template>
  <div class="settings-logo-field" :aria-busy="busy">
    <span class="settings-field-label">Church logo</span>
    <button type="button" class="settings-logo-drop" :data-dragging="dragging" :disabled="disabled||busy" :aria-label="modelValue?'Replace church logo':'Upload church logo'" aria-describedby="settings-logo-help" @click="input?.click()" @dragover.prevent="dragging=!disabled&&!busy" @dragleave="dragging=false" @drop.prevent="drop">
      <LoaderCircle v-if="busy" :size="25" class="settings-logo-spinner" />
      <img v-else-if="modelValue" :src="modelValue" alt="Church logo" />
      <span v-else class="settings-logo-empty"><ImageUp :size="27" /><span>Drop your logo here</span></span>
    </button>
    <input ref="input" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Church logo image" :disabled="disabled||busy" hidden @change="choose" />
    <div class="settings-logo-actions"><button type="button" class="settings-button" :disabled="disabled||busy" @click="input?.click()"><Upload :size="14" />{{modelValue?'Replace logo':'Upload logo'}}</button><button v-if="modelValue" type="button" class="settings-button settings-button-quiet" :disabled="disabled||busy" @click="remove">Remove logo</button></div>
    <p id="settings-logo-help" class="settings-muted">PNG, JPG or WebP · Up to 8 MB<br>A transparent background works best.</p>
    <Notice v-if="error" class="settings-logo-error" :message="error" />
  </div>
</template>
