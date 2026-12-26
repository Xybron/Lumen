<script setup lang="ts">
import { computed, ref } from 'vue';
import { FileText, Images } from 'lucide-vue-next';
import RecapDesignPreview from '@/components/channel/RecapDesignPreview.vue';
import { defaultRecapDesign } from '../../../../shared/recap.js';
import type { RecapContent } from '../../../../shared/recap.js';
import '@/styles/notes-recap.css';
import { Notice } from '@/components/ui/notice';

const props=defineProps<{name:string;logo:string}>();
const format=ref<'images'|'pdf'>('images'),pageIndex=ref(0),error=ref('');
const brand=computed(()=>({name:props.name.trim()||'Your church',logo:props.logo}));
const design=computed(()=>({...defaultRecapDesign,theme:format.value==='pdf'?'editorial' as const:'verdant' as const}));
const sample:RecapContent={title:'DOMINION',preacher:'Rev. Dr. Isaac Quaye',mainScripture:'Joshua 1',serviceDate:'',reviewNotes:[],sections:[{kind:'lesson',heading:'Develop the spirit of courage',paragraphs:['Courage is remaining steadfast in the face of adversity. Stand firm in God’s promises, even when you feel afraid.'],points:[]}]};
</script>
<template>
  <section class="settings-brand-preview" aria-label="Notes branding preview">
    <div class="settings-preview-toolbar"><span>Notes you share</span><div class="settings-preview-switch" role="group" aria-label="Preview format"><button type="button" :aria-pressed="format==='images'" @click="format='images'"><Images :size="14" />Images</button><button type="button" :aria-pressed="format==='pdf'" @click="format='pdf'"><FileText :size="14" />PDF</button></div></div>
    <RecapDesignPreview v-model:page-index="pageIndex" :content="sample" :design="design" :brand="brand" :format="format" @error="error=$event" />
    <Notice v-if="error" class="settings-logo-error" :message="error" />
    <div class="settings-preview-toolbar"><div class="settings-preview-switch" role="group" aria-label="Preview page"><button type="button" :aria-pressed="pageIndex===0" @click="pageIndex=0">Cover</button><button type="button" :aria-pressed="pageIndex===1" @click="pageIndex=1">Teaching</button></div><span>Sample content</span></div>
  </section>
</template>
