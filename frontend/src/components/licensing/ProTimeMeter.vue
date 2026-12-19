<script setup lang="ts">
// Account & billing: Free plan Pro time, or Pro plan Cloud listening fair use.
import { computed } from 'vue';
import { Clock3, AudioLines } from 'lucide-vue-next';
import { useAccessStore } from '@/stores/access';
import { formatClock, formatDay, formatProTime } from '@/lib/pro-time';
const access = useAccessStore();
const time = computed(() => access.plan === 'pro' ? null : access.status?.proTime ?? null);
const fair = computed(() => access.plan === 'pro' ? access.status?.fairUse ?? null : null);
const share = (part: number, whole: number) => `${whole > 0 ? Math.min(100, Math.max(0, part / whole * 100)) : 0}%`;
const state = computed(() => {
  const t = time.value;
  if (!t) return null;
  if (t.overtime) return { tone: 'warning', text: `Your Pro time has run out. What’s running can finish${t.graceEndsAt ? `, until ${formatClock(t.graceEndsAt)}` : ''}; then Pro tools lock until you upgrade.` };
  if (t.remainingSeconds <= 0) return { tone: 'warning', text: 'Your free Pro time is used. Upgrade to Lumen Pro to keep using Listen, Remote Control and AI. Everything else stays free.' };
  if (t.cloudPaused) return { tone: 'info', text: `Free Cloud listening and AI are paused until ${formatDay(t.cloudResumesAt)}. Local listening and Remote Control still work, and your Pro time is unchanged.` };
  return null;
});
</script>
<template>
  <section v-if="time" class="pro-time-card" aria-labelledby="pro-time-heading">
    <div class="pro-time-top"><span id="pro-time-heading"><Clock3 :size="14" aria-hidden="true"/>PRO TIME</span><span v-if="time.inUse" class="pro-time-live"><i/>In use</span></div>
    <p class="pro-time-figure"><strong>{{ formatProTime(time.remainingSeconds) }}</strong><span>of {{ formatProTime(time.allowanceSeconds) }} left</span></p>
    <div class="pro-time-bar" role="meter" :aria-valuenow="time.remainingSeconds" aria-valuemin="0" :aria-valuemax="time.allowanceSeconds" :aria-valuetext="`${formatProTime(time.remainingSeconds)} of Pro time left`"><div :style="{ width: share(time.remainingSeconds, time.allowanceSeconds) }"/></div>
    <p class="pro-time-explain">Try every Pro tool on the Free plan. Pro time only runs down while Lumen Listen or Remote Control is working. AI jobs use a set amount: {{ time.aiQuickMinutes }} min for a quick edit, {{ time.aiLongMinutes }} min for a recap or Shorts. A service already running is never cut off.</p>
    <p v-if="state" class="pro-time-state" :class="`is-${state.tone}`" role="status">{{ state.text }}</p>
  </section>
  <section v-else-if="fair" class="pro-time-card" aria-labelledby="fair-use-heading">
    <div class="pro-time-top"><span id="fair-use-heading"><AudioLines :size="14" aria-hidden="true"/>CLOUD LISTENING THIS MONTH</span></div>
    <p class="pro-time-figure"><strong>{{ formatProTime(fair.cloudListenSeconds) }}</strong><span>of {{ formatProTime(fair.cloudListenLimitSeconds) }} used</span></p>
    <div class="pro-time-bar is-usage"><div :style="{ width: share(fair.cloudListenSeconds, fair.cloudListenLimitSeconds) }"/></div>
    <p class="pro-time-explain">Resets on {{ formatDay(fair.resetsAt) }}. Local listening has no limit, and a session already running always finishes.</p>
  </section>
</template>
<style scoped>
.pro-time-card{margin:0 0 20px;padding:22px 24px;border:1px solid var(--border-hair);border-radius:10px;background:linear-gradient(145deg,#a06bf012,transparent 60%),var(--surface-1,var(--bg-panel))}
.pro-time-top{display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:10px;letter-spacing:1px;color:#c5a0ff;font-weight:600}
.pro-time-top>span:first-child{display:flex;align-items:center;gap:7px}
.pro-time-live{display:flex;align-items:center;gap:6px;letter-spacing:0;font-size:11px;font-weight:400;color:var(--text-muted)}.pro-time-live i{width:6px;height:6px;border-radius:50%;background:var(--accent)}
.pro-time-figure{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 10px;margin:16px 0 12px}.pro-time-figure strong{font-size:28px;font-weight:500;letter-spacing:-.5px}.pro-time-figure span{font-size:12px;color:var(--text-muted)}
.pro-time-bar{height:6px;border-radius:3px;background:var(--surface-3,#ffffff14);overflow:hidden}.pro-time-bar>div{height:100%;border-radius:3px;background:#c5a0ff;transition:width .4s ease}.pro-time-bar.is-usage>div{background:var(--accent)}
.pro-time-explain{margin:12px 0 0;font-size:11px;line-height:1.7;color:var(--text-muted);max-width:640px}
.pro-time-state{margin:12px 0 0;padding:10px 12px;border-radius:8px;font-size:12px;line-height:1.6;background:var(--surface-2)}.pro-time-state.is-warning{color:#f4d58d;background:#f4d58d12}
</style>
