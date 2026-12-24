<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import { useResizeObserver } from '@vueuse/core';
import { ArrowUpRight, Download, X, Check, Monitor } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import FacetMark from './FacetMark.vue';
import ReleaseChecksum from './ReleaseChecksum.vue';
import { useAccessStore } from '@/stores/access';
const access = useAccessStore(), details = ref(false), banner = ref<HTMLElement | null>(null);
const emit = defineEmits<{ height: [number] }>();
const dismissed = ref('');
try { dismissed.value = sessionStorage.getItem('lumen-dismissed-update') || ''; } catch { /* private browsing */ }
const update = computed(() => access.status?.update);
const visible = computed(() => access.status?.managed && update.value && (update.value.required || dismissed.value !== update.value.release.version));
const blocked = computed(() => !access.status?.productionAllowed);
const title = computed(() => !update.value?.required ? 'A little brighter. A little better.' : blocked.value ? 'Update before your next service.' : 'Finish your service. Update before the next.');
function dismiss() { if (!update.value || update.value.required) return; dismissed.value = update.value.release.version; try { sessionStorage.setItem('lumen-dismissed-update', dismissed.value); } catch { /* optional */ } }
useResizeObserver(banner, () => emit('height', banner.value?.getBoundingClientRect().height || 0));
watch(visible, value => { if (!value) { emit('height', 0); details.value = false; } });
onBeforeUnmount(() => emit('height', 0));
</script>
<template>
  <section v-if="visible && update" ref="banner" class="update-banner" :class="{ 'update-banner--required':update.required }" aria-label="Lumen update">
    <img class="update-banner-art" src="/images/lumen-update-prism.webp" alt="" width="1200" height="400" decoding="async" />
    <div class="update-banner-shade" aria-hidden="true"></div>
    <FacetMark class="update-banner-mark"/>
    <div class="update-banner-copy" role="status" aria-live="polite">
      <p class="update-banner-eyebrow">{{ update.required ? 'Required update' : 'Lumen, refined' }} <span>· {{ access.status?.version }} → {{ update.release.version }}</span></p>
      <h2>{{ title }}</h2>
      <p>{{ update.required ? blocked ? 'Notes and media stay available. Install the latest version to start production.' : 'Your projection, stream and recording continue uninterrupted.' : 'Download the latest version whenever you’re ready.' }}</p>
    </div>
    <button class="update-banner-action" @click="details=true">View update <ArrowUpRight :size="16"/></button>
    <button v-if="!update.required" class="update-banner-dismiss" aria-label="Dismiss update reminder" @click="dismiss"><X :size="17"/></button>
  </section>
  <Dialog v-model:open="details">
    <DialogContent class="update-details" :workspace-controls="false">
      <div class="update-details-art" aria-hidden="true"><FacetMark/></div>
      <p class="update-banner-eyebrow">{{ update?.required ? 'Required update' : 'Available now' }} · Lumen {{ update?.release.version }}</p>
      <DialogTitle>A brighter next service.</DialogTitle>
      <DialogDescription>Download the installer from Lumen’s download page, then install it after your service.</DialogDescription>
      <div class="update-details-notes"><h3>What’s new</h3><p>{{ update?.release.notes || 'Reliability and compatibility improvements for your production station.' }}</p></div>
      <ol class="update-details-steps"><li><span>1</span>Finish streaming and recording, then stop the engine.</li><li><span>2</span>Download the installer and quit Lumen.</li><li><span>3</span>Install the new version and reopen your workspace.</li></ol>
      <p class="update-details-safe"><Check :size="15"/>Your notes, media and settings stay on this computer.</p>
      <a class="update-banner-action" :href="update?.release.download_url" target="_blank" rel="noopener noreferrer"><Download :size="16"/>Download Lumen {{ update?.release.version }} <ArrowUpRight :size="15"/></a>
      <ReleaseChecksum v-if="update" :release="update.release"/>
      <p class="update-details-foot"><Monitor :size="13"/>Manual installation · Opens your browser</p>
    </DialogContent>
  </Dialog>
</template>
<style>
.update-banner{position:relative;isolation:isolate;flex:none;display:flex;align-items:center;gap:18px;padding:19px 28px;min-height:94px;overflow:hidden;background:#151a14;border-bottom:1px solid #c4d68638;color:#f1f4ea;font-family:var(--font-sans,inherit)}
.update-banner-art{position:absolute;z-index:-3;right:0;top:0;width:65%;height:100%;object-fit:cover;object-position:70% 54%;pointer-events:none}.update-banner-shade{position:absolute;inset:0;z-index:-2;background:linear-gradient(90deg,#151a14 18%,#151a14f0 49%,#151a1480 78%,#151a1490)}
.update-banner .update-banner-mark{width:27px;height:27px;color:#d9f47d;flex:none}.update-banner-copy{flex:1;min-width:0}.update-banner-eyebrow{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 7px;font-size:10px;font-weight:600;line-height:1.4;letter-spacing:1.1px;text-transform:uppercase;color:#d9ed97}.update-banner-eyebrow span{color:#a6b198;letter-spacing:.4px}.update-banner--required .update-banner-eyebrow{color:#ead19a}.update-banner h2{font-size:18px;font-weight:500;letter-spacing:-.4px;line-height:1.3;margin:0 0 4px}.update-banner-copy>p:last-child{font-size:12px;line-height:1.5;margin:0;color:#b5bdac}
.update-banner-action{display:inline-flex;align-items:center;justify-content:center;gap:9px;flex:none;min-height:40px;padding:10px 16px;border:1px solid #ddf88b;border-radius:10px;background:#ddf88b;color:#202717;font-size:12px;font-weight:600;text-decoration:none;cursor:pointer;box-shadow:0 2px 5px #0002}.update-banner-action:hover{background:#e7ffa7}.update-banner-action:focus-visible,.update-banner-dismiss:focus-visible{outline:2px solid #fff;outline-offset:4px}.update-banner-dismiss{display:grid;place-items:center;width:34px;height:34px;flex:none;border-radius:8px;background:#ffffff09;color:#bbc3b1;cursor:pointer}.update-banner-dismiss:hover{background:#ffffff18}
.update-details[data-slot="dialog-content"]{max-width:520px;width:calc(100vw - 32px);padding:28px;gap:15px;overflow:auto}.update-details-art{height:92px;border-radius:12px;background:#151a14 url('/images/lumen-update-prism.webp') center 54%/cover;display:flex;align-items:center;padding:22px;margin:0 8px 4px 0}.update-details-art .facet-mark{width:30px;height:30px;color:#e0f68f}.update-details .update-banner-eyebrow{margin:0}.update-details-notes{border-block:1px solid var(--border-hair);padding:16px 0}.update-details-notes h3{margin:0 0 8px;font-size:12px;font-weight:500}.update-details-notes p{white-space:pre-line;overflow-wrap:anywhere;color:var(--text-muted);font-size:12px;line-height:1.7;margin:0}.update-details-steps{display:grid;gap:12px;margin:0;padding:0;list-style:none}.update-details-steps li{display:flex;align-items:center;gap:12px;color:var(--text-muted);font-size:12px;line-height:1.5}.update-details-steps li span{display:grid;place-items:center;width:24px;height:24px;flex:none;border:1px solid var(--border-hair);border-radius:50%;font-size:11px;color:var(--text-primary)}.update-details-safe,.update-details-foot{display:flex;align-items:center;gap:8px;font-size:11px;line-height:1.6;color:var(--text-muted);margin:0}.update-details-safe svg{flex:none;color:var(--status-success)}.update-details-foot{justify-content:center;color:var(--text-subtle)}
@media(max-width:760px){.update-banner{padding:14px 18px;gap:12px;flex-wrap:wrap}.update-banner .update-banner-mark{display:none}.update-banner-copy{flex-basis:calc(100% - 50px)}.update-banner h2{font-size:16px}.update-banner-action{min-height:40px}.update-banner-dismiss{position:absolute;right:12px;top:12px}.update-banner:not(.update-banner--required) .update-banner-copy{padding-right:30px}.update-banner-art{width:100%}.update-banner-shade{background:linear-gradient(90deg,#151a14f5,#151a14ba)} }
</style>
