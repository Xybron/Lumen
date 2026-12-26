<script setup lang="ts">
import ReleaseComputer from './ReleaseComputer.vue';
import { computed, ref } from 'vue';
import { AudioLines, Smartphone, Share2, Sparkles, Check, RefreshCw, Download, ShieldCheck } from 'lucide-vue-next';
import ProUpgradeRequest from '@/components/licensing/ProUpgradeRequest.vue';
import ProTimeMeter from '@/components/licensing/ProTimeMeter.vue';
import EarlyAccessBadge from '@/components/shell/EarlyAccessBadge.vue';
import ReleaseChecksum from '@/components/shell/ReleaseChecksum.vue';
import { toast } from 'vue-sonner';
import { useAccessStore } from '@/stores/access';
import { useWorkspaceBrandStore } from '@/stores/workspace-brand';
import WorkspaceMark from '@/components/identity/WorkspaceMark.vue';
const access = useAccessStore(), church = useWorkspaceBrandStore(), busy = ref(false);
const date = (value: string) => new Date(value).toLocaleDateString(undefined, { dateStyle: 'long' });
const until = computed(() => access.status?.offlineUntil ? date(access.status.offlineUntil) : 'Reconnect to renew');
const pro = computed(() => access.plan === 'pro');
const features = [
  { name: 'Lumen Listen', description: 'Live transcription and assisted Scripture.', icon: AudioLines },
  { name: 'Remote Control', description: 'Share a link and run your service from any phone.', icon: Smartphone },
  { name: 'Create & Share', description: 'Turn messages into recaps and shareable designs.', icon: Share2 },
  { name: 'AI writing assistance', description: 'Refine notes and organize lyrics.', icon: Sparkles },
];
async function check() {
  busy.value = true;
  try { await access.action('check'); toast.success('License refreshed', { description: `${pro.value ? 'Lumen Pro' : 'Lumen Free'} · Offline access through ${until.value}.` }); }
  catch(e) { toast.error((e as Error).message); }
  finally { busy.value = false; }
}
</script>
<template>
  <ProTimeMeter v-if="access.status?.managed"/>
  <div class="license-plan-grid">
    <section class="license-plan-card">
      <div class="license-card-top"><span>CURRENT PLAN</span><span class="license-active"><i/>{{ access.status?.managed === false ? 'Development' : access.status?.offlineUntil ? 'Active' : 'Renewal needed' }}</span></div>
      <h2 class="license-plan-name">Lumen {{ pro ? 'Pro' : 'Free' }}</h2>
      <p class="license-plan-description">{{ pro ? 'Your production essentials, with every Pro feature unlocked.' : 'Everything you need to prepare and present your service.' }}</p>
      <dl class="license-plan-details">
        <div><dt>License belongs to</dt><dd class="license-church"><WorkspaceMark v-if="church.brand.logo" :name="church.name" :logo="church.brand.logo" :tile="church.brand.tile" :size="24"/>{{ church.brand.name || access.status?.workspace?.name || 'Your church workspace' }}</dd></div>
        <div v-if="access.status?.account"><dt>Account</dt><dd>{{ access.status.account.email }}</dd></div>
        <div><dt>Production computer</dt><dd>This computer</dd></div>
        <div><dt>{{ pro ? 'Pro access' : 'Free plan' }}</dt><dd>{{ pro && access.status?.proExpiresAt ? `Through ${date(access.status.proExpiresAt)}` : 'No scheduled expiry' }}</dd></div>
      </dl>
      <div class="license-included"><p>Always included</p><span><Check :size="14"/>Studio &amp; presentations</span><span><Check :size="14"/>Scripture, lyrics, notes &amp; timers</span><span><Check :size="14"/>Projection, recording &amp; streaming</span></div>
    </section>
    <section class="license-pro-card">
      <div class="license-card-top"><span class="license-pro-label">LUMEN PRO</span><Sparkles :size="17"/></div>
      <h2>{{ pro ? 'Your Pro tools are ready.' : 'More time for the message.' }}</h2>
      <p class="license-plan-description">{{ pro ? 'Available to your workspace and its authorized operators.' : 'Bring listening, remote control and creative tools into your service.' }}</p>
      <div class="license-features"><div v-for="feature in features" :key="feature.name"><component :is="feature.icon" :size="18"/><div><strong>{{ feature.name }}</strong><p>{{ feature.description }}</p></div><Check v-if="pro" :size="16"/></div></div>
      <p v-if="pro" class="license-pro-ready"><Check :size="16"/>All Pro features are available.</p>
      <ProUpgradeRequest v-else/>
    </section>
  </div>
  <p class="license-content-note"><ShieldCheck :size="16"/>Your saved content stays yours. Core production remains available if Pro ends.</p>
  <div v-if="access.status?.managed" class="settings-section">
    <div class="settings-section-heading"><div><h2>License &amp; offline access</h2><p>One church workspace and one production computer.</p></div><button class="settings-button" :disabled="busy" @click="check"><RefreshCw :size="15"/>{{ busy ? 'Refreshing…' : 'Refresh license' }}</button></div>
    <div class="settings-explanation-row"><span>Offline access</span><p>Available through {{ until }}. Open Lumen online to renew your 30-day allowance. Cloud AI needs internet; local Pro tools follow your saved license.</p></div>
    <div class="settings-explanation-row"><span>Plan changes</span><p>Choose Refresh license after Lumen updates your plan. Checks also run automatically while the app is open. Plan changes do not interrupt Program, recording or streaming.</p></div>
    <p v-if="access.status.issue" class="settings-muted" role="status">{{ access.status.issue }}</p>
  </div>
  <div v-else class="settings-notice"><ShieldCheck :size="19"/><p>This source development station has Pro tools enabled for development. Installed apps use their signed workspace license.</p></div>
  <div v-if="access.status?.managed" class="settings-section"><div class="settings-section-heading"><div><h2 class="settings-release-version"><span>Lumen {{ access.status.version }}</span><EarlyAccessBadge/></h2><p>{{ access.status.update ? `Version ${access.status.update.release.version} is available.` : 'Updates are downloaded and installed manually.' }}</p></div></div><template v-if="access.status.update"><p class="settings-muted" style="white-space:pre-line">{{ access.status.update.release.notes }}</p><a class="settings-button settings-button-primary" :href="access.status.update.release.download_url" target="_blank" rel="noopener noreferrer"><Download :size="15"/>Download {{ access.status.update.release.version }}</a><p class="settings-muted" style="margin-top:12px">Finish your service, download the installer, quit Lumen and install it. Your content stays on this computer.</p><ReleaseChecksum :release="access.status.update.release"/></template><p v-if="access.status.updateError" class="settings-muted">{{ access.status.updateError }}</p></div>
  <ReleaseComputer v-if="access.status?.managed"/>

</template>
<style scoped>
.license-plan-grid{display:grid;grid-template-columns:1fr 1fr;gap:20px}.license-plan-card,.license-pro-card{min-width:0;padding:24px;border:1px solid var(--border-hair);border-radius:10px;background:var(--surface-1,var(--bg-panel))}.license-pro-card{background:linear-gradient(145deg,#a06bf016,transparent 65%),var(--surface-1,var(--bg-panel))}.license-card-top{display:flex;justify-content:space-between;align-items:center;gap:12px;color:var(--text-muted);font-size:10px;letter-spacing:1px}.license-active{display:flex;align-items:center;gap:6px;letter-spacing:0;font-size:11px}.license-active i{width:5px;height:5px;border-radius:50%;background:var(--accent)}.license-plan-name{font-size:30px!important;letter-spacing:-.5px;margin:28px 0 12px!important}.license-plan-description{font-size:12px;line-height:1.7;color:var(--text-muted)}.license-pro-label{color:#c5a0ff;font-weight:600}.license-pro-card>h2{font-size:21px;margin:27px 0 12px;letter-spacing:-.4px}.license-plan-details{margin:24px 0;border-top:1px solid var(--border-hair)}.license-plan-details>div{display:flex;justify-content:space-between;gap:15px;padding:13px 0;border-bottom:1px solid var(--border-hair);font-size:11px;line-height:1.5}.license-plan-details dt{color:var(--text-muted)}.license-plan-details dd{text-align:right;margin:0;overflow-wrap:anywhere;max-width:65%}.license-plan-details .license-church{display:flex;align-items:center;justify-content:flex-end;gap:9px}.license-included{display:grid;gap:14px;font-size:12px}.license-included p{color:var(--text-muted);margin:0 0 4px}.license-included span{display:flex;align-items:center;gap:8px}.license-included svg,.license-features>div>svg{color:var(--accent);flex-shrink:0}.license-features{display:grid;gap:22px;margin:26px 0}.license-features>div{display:flex;align-items:flex-start;gap:12px}.license-features>div>div{flex:1}.license-features strong{font-size:12px;font-weight:500}.license-features p{font-size:11px;line-height:1.7;color:var(--text-muted);margin:4px 0 0}.license-upgrade{width:100%;justify-content:center}.license-pro-ready{display:flex;gap:8px;align-items:center;color:var(--accent);font-size:12px}.license-content-note{display:flex;gap:8px;align-items:center;color:var(--text-muted);font-size:11px;line-height:1.6;margin:20px 0 24px}.license-content-note svg{flex-shrink:0}.license-request-details{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;font-size:12px;line-height:1.8;background:var(--surface-2);padding:14px;border-radius:8px}
@media(max-width:850px){.license-plan-grid{grid-template-columns:1fr}.license-plan-card,.license-pro-card{padding:20px}}
</style>
