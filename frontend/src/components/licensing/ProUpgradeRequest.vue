<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { ArrowUpRight, Check, Clock3, LoaderCircle, Sparkles } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useAccessStore } from '@/stores/access';
import type { UpgradeRequest, UpgradeRequestResult } from '../../../../shared/distribution';
import { Notice } from '@/components/ui/notice';
import WorkspaceMark from '@/components/identity/WorkspaceMark.vue';
import { useWorkspaceBrandStore } from '@/stores/workspace-brand';
const access = useAccessStore(), church = useWorkspaceBrandStore();
church.start();
/** A new name shows here at once; the license follows it. */
const workspace = computed(() => church.brand.name || access.status?.workspace?.name);
const open = ref(false), loading = ref(false), loaded = ref(false), submitting = ref(false), error = ref('');
const request = ref<UpgradeRequest | null>(null);
const doneButton = ref<HTMLButtonElement | null>(null);
const pending = computed(() => request.value?.status === 'pending');
const requestDate = computed(() => request.value ? new Date(request.value.requestedAt).toLocaleDateString(undefined, { dateStyle: 'long' }) : '');
watch(pending, async value => {
  if (value && open.value) {
    await nextTick();
    doneButton.value?.focus({ preventScroll: true });
  }
});
async function load() {
  if (!access.status?.managed) return;
  loading.value = true; error.value = '';
  try { const result = await access.action('upgrade-status') as UpgradeRequestResult; request.value = result.request; loaded.value = true; }
  catch (cause) { loaded.value = false; error.value = (cause as Error).message; }
  finally { loading.value = false; }
}
async function show() { open.value = true; await load(); }
async function submit() {
  if (!loaded.value || loading.value || submitting.value || pending.value) return;
  submitting.value = true; error.value = '';
  try {
    const result = await access.action('upgrade-request', { confirmed: true }) as UpgradeRequestResult;
    if (result.alreadyPro) { await access.action('check'); open.value = false; }
    else if (result.request) request.value = result.request;
    else throw new Error('Your request could not be confirmed. Please try again.');
  } catch (cause) { error.value = (cause as Error).message; }
  finally { submitting.value = false; }
}
onMounted(() => void load());
</script>
<template>
  <div>
    <p v-if="pending" class="upgrade-pending" role="status"><Check :size="14"/>Your upgrade request is pending review.</p>
    <button type="button" class="settings-button settings-button-primary upgrade-button" @click="show">{{ pending ? 'View upgrade request' : 'Upgrade to Pro' }}<ArrowUpRight :size="15"/></button>
    <Dialog :open="open" @update:open="!submitting && (open=$event)">
      <DialogContent class="concierge-upgrade-dialog" :class="{ 'is-received': pending }" :workspace-controls="false" :avoid-dock="false">
        <template v-if="pending">
          <div class="upgrade-success-hero">
            <span class="upgrade-brand"><Sparkles :size="13"/>LUMEN PRO</span>
            <div class="upgrade-success-art" aria-hidden="true">
              <div class="upgrade-glass-back" />
              <div class="upgrade-glass-check"><Check :size="40" :stroke-width="2.4" /></div>
            </div>
            <div role="status">
              <DialogTitle class="upgrade-success-title">Request received.</DialogTitle>
            </div>
            <DialogDescription class="upgrade-success-description">Your Pro upgrade request is with our team.<br />We’ll review it and arrange the next steps.</DialogDescription>
          </div>
          <div class="upgrade-receipt">
            <div class="upgrade-receipt-workspace">
              <WorkspaceMark v-if="church.brand.logo" :name="church.name" :logo="church.brand.logo" :tile="church.brand.tile" :size="38" />
              <div><span class="upgrade-receipt-label">YOUR WORKSPACE</span><strong>{{ workspace }}</strong></div>
              <span class="upgrade-receipt-plan">PRO</span>
            </div>
            <ol class="upgrade-progress" aria-label="Upgrade progress">
              <li class="is-complete"><span class="upgrade-step-icon"><Check :size="13" /></span><div><strong>Request sent</strong><span>{{ requestDate }}</span></div></li>
              <li><span class="upgrade-step-icon"><Clock3 :size="13" /></span><div><strong>Pending review</strong><span>We’ll take it from here.</span></div></li>
            </ol>
          </div>
          <p class="upgrade-success-next">Keep creating with Free. Once approved, select <strong>Refresh license</strong> in Account &amp; billing to activate Pro.</p>
        </template>
        <template v-else>
          <span class="upgrade-brand"><Sparkles :size="16"/>LUMEN PRO</span>
          <DialogTitle>Upgrade your workspace to Pro.</DialogTitle>
          <DialogDescription>Send a request to the Lumen team. We’ll review it and arrange your upgrade personally.</DialogDescription>
          <dl class="upgrade-summary"><div><dt>Workspace</dt><dd>{{ workspace }}</dd></div><div><dt>Account</dt><dd>{{ access.status?.account?.email }}</dd></div><div><dt>Requested plan</dt><dd class="upgrade-plan">Lumen Pro</dd></div></dl>
        </template>
        <p v-if="loading" role="status" class="upgrade-note"><LoaderCircle :size="14" class="animate-spin"/>Checking your request…</p>
        <p v-else-if="!pending" class="upgrade-note">No payment is taken here. Your workspace stays on Free until the upgrade is approved and activated.</p>
        <Notice v-if="error" class="upgrade-error" :message="error" />
        <div class="upgrade-actions">
          <button v-if="pending" ref="doneButton" type="button" class="settings-button upgrade-success-done" @click="open=false">Done<Check :size="15" /></button>
          <button v-else type="button" class="settings-button" :disabled="submitting" @click="open=false">Not now</button>
          <button v-if="!loaded && !loading" type="button" class="settings-button settings-button-primary" @click="load">Try again</button>
          <button v-else-if="!pending" type="button" class="settings-button settings-button-primary" :disabled="loading || submitting || !loaded" @click="submit"><LoaderCircle v-if="submitting" :size="14" class="animate-spin"/>{{ submitting ? 'Sending request…' : 'Confirm upgrade request' }}</button>
        </div>
      </DialogContent>
    </Dialog>
  </div>
</template>
<style scoped>
.upgrade-button { width:100%; justify-content:center; }
.upgrade-pending { display:flex; align-items:center; gap:7px; color:#c5a0ff; font-size:12px; margin:0 0 12px; }
.upgrade-brand { display:flex; align-items:center; gap:8px; color:#c5a0ff; font-size:11px; letter-spacing:1px; margin-bottom:10px; }
.upgrade-summary { padding:3px 0; margin:6px 0; border-block:1px solid var(--border-hair); }
.upgrade-summary>div { display:flex; justify-content:space-between; gap:16px; padding:12px 0; font-size:12px; line-height:1.5; }
.upgrade-summary dt { color:var(--text-muted); }
.upgrade-summary dd { text-align:right; margin:0; overflow-wrap:anywhere; max-width:65%; }
.upgrade-plan { color:#c5a0ff; }
.upgrade-note { display:flex; gap:8px; color:var(--text-muted); font-size:12px; line-height:1.7; }
.upgrade-note svg { flex-shrink:0; margin-top:3px; }
.upgrade-actions { display:flex; justify-content:flex-end; gap:8px; margin-top:8px; }
.upgrade-error { font-size:12px; line-height:1.6; color:#f5a3a3; }
:global(.concierge-upgrade-dialog.panel[data-slot="dialog-content"]) { width:min(490px,calc(100vw - 32px)); max-width:490px; padding:28px; border-radius:18px; }
:global(.concierge-upgrade-dialog [data-slot=dialog-description]) { line-height:1.7; }
:global(.concierge-upgrade-dialog.is-received.panel[data-slot="dialog-content"]) {
  gap:0; padding:30px; border-color:#c7a3ff30;
  background:radial-gradient(ellipse 75% 48% at 50% 0%,#49366945,transparent),#17191c;
  box-shadow:0 24px 100px #0008,inset 0 1px #ffffff0a;
}
:global(.concierge-upgrade-dialog.is-received.panel[data-slot="dialog-content"] > *) { flex-shrink:0; }
.upgrade-success-hero { text-align:center; }
.upgrade-success-hero .upgrade-brand { justify-content:center; font-size:10px; letter-spacing:1.7px; margin:0; }
.upgrade-success-art { position:relative; display:grid; place-items:center; width:180px; height:148px; margin:0 auto; }
.upgrade-success-art::before { content:""; position:absolute; width:150px; height:110px; border-radius:50%; background:radial-gradient(ellipse,#ae78ff30,transparent 68%); filter:blur(10px); }
.upgrade-success-art::after { content:""; position:absolute; bottom:20px; width:84px; height:8px; border-radius:50%; background:#9d76dd1f; filter:blur(7px); }
.upgrade-glass-back { position:absolute; width:76px; height:76px; border-radius:23px; transform:translate(14px,-3px) rotate(12deg); border:1px solid #b99ce34d; background:linear-gradient(140deg,#cda7ff36,#7162870a 60%,#a782e52e); box-shadow:inset 0 1px 1px #fff3; }
.upgrade-glass-check {
  position:relative; display:grid; place-items:center; width:86px; height:86px; border-radius:26px; transform:rotate(-9deg); color:#f1e8ff;
  border:1px solid #d8bdff80;
  background:linear-gradient(135deg,#eee2ff46,#bd8dff24 25%,#7b45ae30 55%,#d8b5ff55),url('/images/lumen-pro-glass.webp') 70% 29% / 210px auto;
  box-shadow:inset 1px 1px 1px #ffffff75,inset -1px -1px 2px #9d64e680,0 12px 24px #0005,0 0 22px #bd8dff16;
  animation:upgrade-glass-arrive 650ms cubic-bezier(.16,1,.3,1) both;
}
.upgrade-glass-check::before { content:""; position:absolute; inset:5px; border-radius:21px; border:1px solid #e8d4ff26; background:linear-gradient(120deg,transparent 35%,#f5eaff17 36%,#f5eaff06 48%,transparent 49%); }
.upgrade-glass-check svg { transform:rotate(9deg); filter:drop-shadow(0 2px 5px #e4bfff55); }
.upgrade-glass-check :deep(polyline) { stroke-dasharray:28; stroke-dashoffset:0; animation:upgrade-check-draw 480ms ease-out 180ms both; }
.upgrade-success-title { font-size:28px; line-height:1.2; letter-spacing:-.8px; margin:0 0 12px; }
.upgrade-success-description { font-size:12px; color:#b7b5c2; margin:0; }
.upgrade-receipt { margin-top:25px; padding:18px; border:1px solid #d0b5ff1c; border-radius:12px; background:linear-gradient(135deg,#b68bff09,transparent),#ffffff02; }
.upgrade-receipt-workspace > div { flex:1; min-width:0; }
.upgrade-receipt-workspace { display:flex; align-items:center; justify-content:space-between; gap:16px; padding-bottom:17px; border-bottom:1px solid #ffffff0c; }
.upgrade-receipt-label { display:block; color:#93909f; font-size:9px; letter-spacing:1.1px; margin-bottom:6px; }
.upgrade-receipt-workspace strong { display:block; color:#e9e7ef; font-size:13px; font-weight:500; overflow-wrap:anywhere; }
.upgrade-receipt-plan { flex:none; padding:4px 7px; border:1px solid #c5a0ff30; border-radius:5px; color:#d2b4ff; background:#b68bff0d; font-size:10px; letter-spacing:.8px; }
.upgrade-progress { list-style:none; display:grid; grid-template-columns:1fr 1fr; gap:14px; margin:17px 0 0; padding:0; }
.upgrade-progress li { display:flex; gap:9px; align-items:flex-start; min-width:0; }
.upgrade-step-icon { flex:none; display:grid; place-items:center; width:23px; height:23px; border:1px solid #c5a0ff30; border-radius:50%; color:#c6a8ee; background:#b68bff0a; }
.upgrade-progress .is-complete .upgrade-step-icon { background:#c5a0ff; color:#2d203e; border-color:#d6baff; }
.upgrade-progress strong { display:block; font-size:11px; font-weight:500; color:#d3c4e8; line-height:23px; }
.upgrade-progress .is-complete strong { color:#e5e0ee; }
.upgrade-progress li>div>span { display:block; font-size:10px; color:#9b97a7; line-height:1.5; margin-top:3px; }
.upgrade-success-next { font-size:11px; line-height:1.7; color:#9f9ba9; text-align:center; margin:20px 8px; }
.upgrade-success-next strong { font-weight:400; color:#d1c7e0; }
.is-received .upgrade-actions { margin:0; }
.upgrade-success-done.settings-button { width:100%; min-height:40px; flex:none; color:#261a39; font-weight:600; border-color:#d6b9ff; background:#cfb0fb; box-shadow:inset 0 1px #ffffff50; }
.upgrade-success-done.settings-button:hover { background:#ddc5ff; border-color:#e1ccff; }
.upgrade-success-done.settings-button:focus-visible { outline:2px solid #e1ccff; outline-offset:4px; }
@keyframes upgrade-glass-arrive { from { opacity:0; transform:translateY(9px) rotate(-15deg) scale(.9); } to { opacity:1; transform:translateY(0) rotate(-9deg) scale(1); } }
@keyframes upgrade-check-draw { from { stroke-dashoffset:28; } to { stroke-dashoffset:0; } }
@media(prefers-reduced-motion:reduce) { .upgrade-glass-check,.upgrade-glass-check :deep(polyline) { animation:none; } }
@media(max-width:420px) {
  :global(.concierge-upgrade-dialog.panel[data-slot="dialog-content"]),:global(.concierge-upgrade-dialog.is-received.panel[data-slot="dialog-content"]) { padding:24px 20px; }
  .upgrade-success-art { height:130px; }
  .upgrade-success-title { font-size:26px; }
  .upgrade-receipt { padding:15px; margin-top:21px; }
  .upgrade-progress { gap:10px; }
  .upgrade-success-next { margin:18px 0; }
}
</style>
