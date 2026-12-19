<script setup lang="ts">
// Top bar: Pro time left on Free (or a Pro mark on Pro). Hover or focus shows the
// plan; a click opens Account & billing, which also serves touch screens.
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { HoverCardContent, HoverCardPortal, HoverCardRoot, HoverCardTrigger } from 'reka-ui';
import { AudioLines, CalendarDays, Lock, ShieldCheck, Sparkles, WandSparkles } from 'lucide-vue-next';
import { useAccessStore } from '@/stores/access';
import { navigateWorkspace } from '@/composables/useWorkspaceDock';
import { useOverlayLayer } from '@/composables/useOverlayLayer';
import { formatClock, formatDay, formatProTime } from '@/lib/pro-time';

const LOW_SECONDS = 2 * 60 * 60, RING = 2 * Math.PI * 6;
const access = useAccessStore(), router = useRouter(), route = useRoute();
const open = ref(false);
watch(() => route.fullPath, () => { open.value = false; });
const { zIndex } = useOverlayLayer(() => open.value);
const pro = computed(() => access.plan === 'pro');
const time = computed(() => pro.value ? null : access.status?.proTime ?? null);
const fair = computed(() => pro.value ? access.status?.fairUse ?? null : null);
const visible = computed(() => !!access.status?.managed && (pro.value || !!time.value));
const tone = computed(() => {
  const t = time.value;
  if (!t) return 'pro';
  if (t.overtime || t.remainingSeconds <= 0) return 'out';
  return t.remainingSeconds <= LOW_SECONDS ? 'low' : 'ok';
});
const left = computed(() => time.value ? Math.min(1, Math.max(0, time.value.remainingSeconds / Math.max(1, time.value.allowanceSeconds))) : 0);
const used = computed(() => fair.value ? Math.min(1, fair.value.cloudListenSeconds / Math.max(1, fair.value.cloudListenLimitSeconds)) : 0);
const label = computed(() => {
  const t = time.value;
  if (!t) return 'Lumen Pro. Show plan details';
  if (tone.value === 'out') return 'Free Pro time used. Show plan details';
  return `${formatProTime(t.remainingSeconds)} of Pro time left${t.inUse ? ', counting now' : ''}. Show plan details`;
});
async function openPlan(event: MouseEvent) {
  // A click leaves focus on the badge, and focus keeps a hover card open, so the
  // card would stay over Account & billing until the next click elsewhere.
  (event.currentTarget as HTMLElement | null)?.blur();
  open.value = false;
  await navigateWorkspace(() => router.push({ name: 'settings', query: { section: 'license' } }));
}
</script>

<template>
  <HoverCardRoot v-if="visible" v-model:open="open" :open-delay="150" :close-delay="120">
    <HoverCardTrigger as-child>
      <button type="button" class="pro-badge" :class="`is-${tone}`" :aria-label="label" @click="openPlan">
        <template v-if="time && tone !== 'out'">
          <svg class="pro-badge-ring" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="6" />
            <circle cx="8" cy="8" r="6" class="pro-badge-left" :stroke-dasharray="`${(RING * left).toFixed(2)} ${RING.toFixed(2)}`" transform="rotate(-90 8 8)" />
          </svg>
          <span class="pro-badge-name">Pro time</span><strong>{{ formatProTime(time.remainingSeconds) }}</strong>
          <i v-if="time.inUse" class="pro-badge-live" aria-hidden="true" />
        </template>
        <template v-else-if="time">
          <Lock :size="13" aria-hidden="true" /><span class="pro-badge-name is-always">Pro time used</span><span class="pro-badge-upgrade">Upgrade</span>
        </template>
        <template v-else><Sparkles :size="13" aria-hidden="true" /><strong>Pro</strong></template>
      </button>
    </HoverCardTrigger>
    <HoverCardPortal>
      <HoverCardContent side="bottom" align="start" :side-offset="8" :collision-padding="12" :style="{ zIndex }"><div class="pro-card">
        <div class="pro-card-head"><strong>{{ pro ? 'Lumen Pro' : 'Lumen Free' }}</strong>
          <span v-if="time?.inUse && tone !== 'out'" class="is-live">Counting now</span>
          <span v-else>{{ pro ? (access.status?.proExpiresAt ? `Until ${formatDay(access.status.proExpiresAt)}` : 'Active') : 'Pro time' }}</span>
        </div>
        <template v-if="time && tone !== 'out'">
          <p class="pro-card-figure"><strong>{{ formatProTime(time.remainingSeconds) }}</strong><span>of {{ formatProTime(time.allowanceSeconds) }} left</span></p>
          <div class="pro-card-bar" :class="`is-${tone}`"><div :style="{ width: `${left * 100}%` }" /></div>
          <p v-if="tone === 'low'" class="pro-card-note is-low">Running low. Upgrade to keep Listen, Remote Control and AI when it runs out.</p>
          <p v-if="time.cloudPaused" class="pro-card-note">Free Cloud listening and AI are paused until {{ formatDay(time.cloudResumesAt) }}. Local listening still works.</p>
          <ul class="pro-card-list">
            <li><AudioLines :size="14" aria-hidden="true" />Runs down only while Listen or Remote Control is working</li>
            <li><WandSparkles :size="14" aria-hidden="true" />AI uses {{ time.aiQuickMinutes }} min per quick edit, {{ time.aiLongMinutes }} per recap or Short</li>
            <li><ShieldCheck :size="14" aria-hidden="true" />A service already running is never cut off</li>
          </ul>
        </template>
        <p v-else-if="time?.overtime" class="pro-card-text">Your Pro time has run out. What’s running can finish{{ time.graceEndsAt ? `, until ${formatClock(time.graceEndsAt)}` : '' }}; then Pro tools lock until you upgrade.</p>
        <p v-else-if="time" class="pro-card-text">Your free Pro time is used. Studio, Scripture, lyrics, notes, recording and streaming stay free.</p>
        <template v-else>
          <template v-if="fair">
            <p class="pro-card-caption">Cloud listening this month</p>
            <p class="pro-card-figure"><strong>{{ formatProTime(fair.cloudListenSeconds) }}</strong><span>of {{ formatProTime(fair.cloudListenLimitSeconds) }}</span></p>
            <div class="pro-card-bar is-usage"><div :style="{ width: `${used * 100}%` }" /></div>
          </template>
          <ul class="pro-card-list">
            <li><Sparkles :size="14" aria-hidden="true" />Local listening, Remote Control and AI have no time limit</li>
            <li v-if="fair"><CalendarDays :size="14" aria-hidden="true" />Cloud listening resets on {{ formatDay(fair.resetsAt) }}</li>
          </ul>
        </template>
        <button type="button" class="pro-card-action" :class="{ 'is-primary': !pro }" @click="openPlan">{{ pro ? 'Manage plan' : 'Upgrade to Pro' }}</button>
      </div></HoverCardContent>
    </HoverCardPortal>
  </HoverCardRoot>
</template>

<style scoped>
.pro-badge{display:inline-flex;align-items:center;gap:7px;height:28px;padding:0 11px 0 8px;border:1px solid rgba(255,255,255,.12);border-radius:999px;background:rgba(255,255,255,.045);color:var(--text-primary);font-size:12px;line-height:1;white-space:nowrap;cursor:pointer;transition:background .15s,border-color .15s}
.pro-badge:hover,.pro-badge[data-state=open]{background:var(--bg-hover);border-color:rgba(255,255,255,.2)}
.pro-badge:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.pro-badge strong{font-weight:500}.pro-badge-name{color:var(--text-muted)}
.pro-badge-ring circle{fill:none;stroke:rgba(255,255,255,.12);stroke-width:2.2}.pro-badge-ring .pro-badge-left{stroke:#c5a0ff;stroke-linecap:round;transition:stroke-dasharray .4s ease}
.pro-badge.is-low strong{color:#f4d58d}.pro-badge.is-low .pro-badge-left{stroke:#f4d58d}
.pro-badge-live{width:6px;height:6px;border-radius:50%;background:var(--accent)}
.pro-badge.is-out{color:var(--text-muted)}.pro-badge-upgrade{padding:3px 8px;border-radius:999px;background:var(--accent);color:#1f2606;font-weight:500}
.pro-badge.is-pro{color:#c5a0ff;padding:0 11px 0 9px}
.pro-card{width:300px;max-width:calc(100vw - 24px);padding:14px 16px;border:1px solid rgba(255,255,255,.1);border-radius:12px;background:var(--surface-2);color:var(--text-primary);font-size:12px;line-height:1.5;box-shadow:0 12px 32px rgba(0,0,0,.45)}
.pro-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px}.pro-card-head strong{font-size:14px;font-weight:500}.pro-card-head span{color:var(--text-muted)}.pro-card-head .is-live{color:var(--accent)}
.pro-card-figure{display:flex;align-items:baseline;gap:6px;margin:8px 0 0}.pro-card-figure strong{font-size:20px;font-weight:500;letter-spacing:-.3px}.pro-card-figure span,.pro-card-caption{color:var(--text-muted)}
.pro-card-caption{margin:10px 0 0}
.pro-card-bar{height:5px;margin:8px 0 12px;border-radius:9px;background:rgba(255,255,255,.08);overflow:hidden}.pro-card-bar>div{height:100%;border-radius:9px;background:#c5a0ff}.pro-card-bar.is-low>div{background:#f4d58d}.pro-card-bar.is-usage>div{background:var(--accent)}
.pro-card-note{margin:0 0 10px;padding:8px 10px;border-radius:8px;background:rgba(255,255,255,.05);color:var(--text-muted)}.pro-card-note.is-low{background:#f4d58d14;color:#f4d58d}
.pro-card-text{margin:8px 0 0;color:var(--text-muted)}
.pro-card-list{display:grid;gap:6px;margin:0;padding:0;list-style:none;color:var(--text-muted)}.pro-card-list li{display:flex;gap:8px}.pro-card-list svg{flex-shrink:0;margin-top:2px;color:#c5a0ff}
.pro-card-action{width:100%;margin-top:12px;padding:7px 10px;border:1px solid rgba(255,255,255,.14);border-radius:8px;background:transparent;color:var(--text-primary);font-size:12px;cursor:pointer}.pro-card-action:hover{background:var(--bg-hover)}
.pro-card-action.is-primary{border-color:transparent;background:var(--accent);color:#1f2606;font-weight:500}.pro-card-action.is-primary:hover{filter:brightness(1.06)}
@media(max-width:900px){.pro-badge-name:not(.is-always){display:none}}
</style>
