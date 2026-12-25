<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { AudioLines, Smartphone, Share2, Sparkles, ArrowRight } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useAccessStore } from '@/stores/access';
import { navigateWorkspace } from '@/composables/useWorkspaceDock';
const access = useAccessStore(), router = useRouter();
const features = {
  listen: { name: 'Lumen Listen', title: 'Stay with the message.', icon: AudioLines, description: 'Live transcription and Scripture assistance, so you can stay focused on the service.' },
  remote: { name: 'Remote Control', title: 'Lead from where you are.', icon: Smartphone, description: 'Share a link, and your team can run scenes, Scripture, lyrics and notes from their own phones.' },
  'create-share': { name: 'Create & Share', title: 'Let the message travel further.', icon: Share2, description: 'Turn sermon notes into thoughtful recaps and designs your community can share.' },
  'ai-writing': { name: 'AI writing assistance', title: 'Give your words a little clarity.', icon: Sparkles, description: 'Refine notes and organize lyrics while keeping your meaning and original draft.' },
};
const base = computed(() => features[access.proPrompt ?? 'listen']);
// Free plans that have used their Pro time are told so, not offered Pro as if new.
const feature = computed(() => access.status?.proTime && access.status.proTime.remainingSeconds <= 0
  ? { ...base.value, title: 'Your free Pro time is used.', description: `${base.value.name} is part of Lumen Pro. Upgrade to keep using it and every other Pro tool.` } : base.value);
async function settings() {
  if (await navigateWorkspace(() => router.push({ name: 'settings', query: { section: 'license' } }))) access.proPrompt = null;
}
</script>
<template>
  <Dialog :open="!!access.proPrompt" @update:open="!$event && (access.proPrompt = null)">
    <DialogContent class="pro-upgrade-dialog" :workspace-controls="false" :avoid-dock="false">
      <span class="pro-upgrade-label"><Sparkles :size="14" aria-hidden="true"/>LUMEN PRO</span>
      <div class="pro-upgrade-art" aria-hidden="true">
        <div class="pro-upgrade-glass-back" />
        <div class="pro-upgrade-glass-icon"><component :is="feature.icon" :size="36" :stroke-width="1.7" /></div>
      </div>
      <DialogTitle class="pro-upgrade-title">{{ feature.title }}</DialogTitle>
      <DialogDescription class="pro-upgrade-description">{{ feature.description }}</DialogDescription>
      <section class="pro-upgrade-includes" aria-label="Features included with Lumen Pro">
        <div class="pro-upgrade-includes-label">INCLUDED WITH PRO<span>For your church workspace</span></div>
        <ul class="pro-upgrade-features">
          <li v-for="(item, key) in features" :key="key" :class="{ 'is-current': key === access.proPrompt }">
            <component :is="item.icon" :size="15" aria-hidden="true"/>
            <span><span v-if="key === access.proPrompt" class="sr-only">Selected feature: </span>{{ item.name }}</span>
          </li>
        </ul>
      </section>
      <div class="pro-upgrade-actions">
        <Button class="pro-upgrade-primary" @click="settings">View plan in Settings<ArrowRight :size="16" aria-hidden="true"/></Button>
        <Button variant="ghost" class="pro-upgrade-secondary" @click="access.proPrompt=null">Maybe later</Button>
      </div>
      <p class="pro-upgrade-note">Your core production tools stay free.</p>
    </DialogContent>
  </Dialog>
</template>
<style>
.pro-upgrade-dialog.panel[data-slot="dialog-content"] {
  width:min(490px,calc(100vw - 32px)); max-width:490px; padding:30px; gap:0;
  border-radius:20px; border-color:#c7a3ff30; text-align:center;
  background:radial-gradient(ellipse 75% 42% at 50% 0%,#49366948,transparent),#17191c;
  box-shadow:0 18px 50px #0003,inset 0 1px #ffffff0a;
}
.pro-upgrade-dialog.panel[data-slot="dialog-content"] > * { flex-shrink:0; }
.pro-upgrade-label { display:flex; align-items:center; justify-content:center; gap:8px; color:#c5a0ff; font-size:10px; line-height:1.5; font-weight:500; letter-spacing:1.7px; margin:0; }
.pro-upgrade-art { position:relative; display:grid; place-items:center; width:166px; height:136px; margin:0 auto; }
.pro-upgrade-art::before { content:""; position:absolute; inset:15px 0; background:radial-gradient(ellipse,#c5a0ff,transparent 66%); opacity:.28; filter:blur(12px); }
.pro-upgrade-glass-back { position:absolute; width:72px; height:72px; border-radius:22px; transform:translate(14px,-3px) rotate(12deg); border:1px solid #b99ce34d; background:linear-gradient(140deg,#cda7ff36,#7162870a 60%,#a782e52e); box-shadow:inset 0 1px 1px #fff3; }
.pro-upgrade-glass-icon {
  position:relative; display:grid; place-items:center; width:84px; height:84px; border-radius:25px; transform:rotate(-9deg);
  color:#f2e8ff; border:1px solid #d8bdff80;
  background:linear-gradient(135deg,#eee2ff46,#bd8dff24 25%,#7b45ae30 55%,#d8b5ff55),url('/images/lumen-pro-glass.webp') 70% 29% / 210px auto;
  box-shadow:inset 1px 1px 1px #ffffff75,inset -1px -1px 2px #9d64e680,0 12px 24px #0005,0 0 22px #bd8dff16;
}
.pro-upgrade-glass-icon::before { content:""; position:absolute; inset:5px; border-radius:20px; border:1px solid #e8d4ff26; background:linear-gradient(120deg,transparent 35%,#f5eaff17 36%,#f5eaff06 48%,transparent 49%); }
.pro-upgrade-glass-icon svg { transform:rotate(9deg); filter:drop-shadow(0 2px 5px #e4bfff55); }
.pro-upgrade-dialog .pro-upgrade-title { font-size:28px; line-height:1.2; font-weight:500; letter-spacing:-.9px; margin:0 auto 13px; max-width:390px; text-wrap:balance; color:#f0eef5; }
.pro-upgrade-dialog .pro-upgrade-description { font-size:12px; line-height:1.75; font-weight:400; color:#b8b3c3; margin:0 auto; max-width:350px; text-wrap:pretty; }
.pro-upgrade-includes { padding:16px 17px; margin-top:24px; border:1px solid #d0b5ff1c; border-radius:12px; background:linear-gradient(135deg,#b68bff08,transparent),#ffffff02; text-align:left; }
.pro-upgrade-includes-label { display:flex; align-items:center; justify-content:space-between; gap:12px; margin:0 0 14px; font-size:9px; font-weight:500; line-height:1.5; letter-spacing:1.2px; color:#a39bac; }
.pro-upgrade-includes-label > span { color:#898491; font-size:10px; letter-spacing:0; font-weight:400; }
.pro-upgrade-features { display:grid; grid-template-columns:1fr 1fr; gap:16px 18px; margin:0; padding:0; list-style:none; }
.pro-upgrade-features li { display:flex; gap:8px; align-items:center; min-width:0; font-size:11px; line-height:1.5; color:#aaa4b5; }
.pro-upgrade-features svg { flex:none; color:#a496b5; }
.pro-upgrade-features li.is-current { color:#e9dcff; }
.pro-upgrade-features li.is-current svg { color:#c5a0ff; }
.pro-upgrade-actions { display:flex; flex-direction:column; gap:5px; margin-top:23px; }
.pro-upgrade-actions > button { width:100%; flex:none; font-size:12px; line-height:1.5; border-radius:8px; }
.pro-upgrade-actions > .pro-upgrade-primary { min-height:41px; padding:10px 14px; gap:10px; color:#281b3b; background:#cfb0fb; border:1px solid #d6b9ff; font-weight:500; box-shadow:inset 0 1px #ffffff50; }
.pro-upgrade-actions > .pro-upgrade-primary:hover { background:#ddc5ff; }
.pro-upgrade-actions > .pro-upgrade-secondary { min-height:37px; padding:8px 12px; border:0; background:transparent; color:#b9b2c3; font-weight:400; }
.pro-upgrade-actions > .pro-upgrade-secondary:hover { background:#ffffff04; color:#ece5f6; }
.pro-upgrade-note { margin:12px 0 0; font-size:10px; line-height:1.6; color:#8f899b; }
@media(max-width:420px) {
  .pro-upgrade-dialog.panel[data-slot="dialog-content"] { padding:25px 20px; border-radius:17px; }
  .pro-upgrade-dialog .pro-upgrade-title { font-size:26px; }
  .pro-upgrade-art { height:128px; }
  .pro-upgrade-includes { padding:15px 13px; }
  .pro-upgrade-includes-label > span { display:none; }
  .pro-upgrade-features { gap:15px 10px; }
  .pro-upgrade-features li { gap:7px; }
}
</style>
