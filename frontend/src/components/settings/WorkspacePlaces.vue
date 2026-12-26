<script setup lang="ts">
import { computed } from 'vue';
import WorkspaceBrandPreview from './WorkspaceBrandPreview.vue';
import WorkspaceMark from '@/components/identity/WorkspaceMark.vue';

/** The church's name and logo in the places people meet them, as they are being edited. */
const props = defineProps<{ name: string; location: string; logo: string; tile: string | null }>();
const title = computed(() => props.name.trim() || 'Your church');
</script>

<template>
  <section class="settings-section places" aria-labelledby="settings-places-title">
    <div class="settings-section-heading"><div><h2 id="settings-places-title">Where people see it</h2><p>Changes show here as you make them.</p></div></div>
    <div class="places-grid">
      <WorkspaceBrandPreview :name="name" :logo="logo" />
      <div class="places-side" aria-hidden="true">
        <figure>
          <figcaption>Signing in</figcaption>
          <div class="place-screen"><WorkspaceMark :name="title" :logo="logo" :tile="tile" :size="46" /><strong>{{ title }}</strong><small v-if="location.trim()">{{ location }}</small><i /><i /><i data-accent /></div>
        </figure>
        <figure>
          <figcaption>Remote links on phones</figcaption>
          <div class="place-phone"><div><span><WorkspaceMark :name="title" :logo="logo" :tile="tile" :size="24" /><b>{{ title }}</b></span><p /><i /><i /></div></div>
        </figure>
      </div>
    </div>
  </section>
</template>

<style scoped>
.places-grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: 18px; align-items: stretch; }
.places-side { display: grid; grid-template-rows: 1fr 1fr; gap: 18px; min-width: 0; }
.places-side figure { display: flex; flex-direction: column; min-width: 0; min-height: 0; margin: 0; overflow: hidden; border-radius: 12px; background: var(--bg-base); }
.places-side figcaption { padding: 18px 18px 0; color: var(--text-muted); font-size: 11px; line-height: 39px; }
.place-screen { display: flex; flex: 1; flex-direction: column; align-items: center; justify-content: center; min-width: 0; padding: 4px 18px 22px; text-align: center; }
.place-screen strong { max-width: 100%; margin-top: 12px; overflow: hidden; color: var(--text-primary); font-size: 13px; font-weight: 500; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
.place-screen small { max-width: 100%; overflow: hidden; color: var(--text-muted); font-size: 11px; line-height: 16px; text-overflow: ellipsis; white-space: nowrap; }
.place-screen i { width: min(150px, 78%); height: 11px; margin-top: 7px; border-radius: 4px; background: var(--surface-3); }
.place-screen small + i, .place-screen strong + i { margin-top: 14px; }
.place-screen i[data-accent] { background: var(--accent); }
.place-phone { display: flex; flex: 1; align-items: flex-end; justify-content: center; min-height: 0; padding: 8px 18px 0; }
.place-phone > div { display: flex; flex-direction: column; gap: 9px; width: min(188px, 100%); padding: 12px 12px 16px; border: 1px solid var(--border-glow); border-bottom: 0; border-radius: 18px 18px 0 0; background: var(--surface-1); mask-image: linear-gradient(#000 60%, transparent); }
.place-phone span { display: flex; align-items: center; gap: 8px; min-width: 0; }
.place-phone b { overflow: hidden; color: var(--text-primary); font-size: 11px; font-weight: 500; line-height: 16px; text-overflow: ellipsis; white-space: nowrap; }
.place-phone p { height: 56px; margin: 0; border-radius: 8px; background: var(--surface-3); }
.place-phone i { height: 20px; border-radius: 6px; background: var(--surface-2); }
@media (max-width: 1100px) { .places-grid { grid-template-columns: minmax(0, 1fr); } .places-side { grid-template-rows: none; grid-template-columns: 1fr 1fr; } .places-side figure { min-height: 210px; } }
@media (max-width: 480px) { .places-side { grid-template-columns: minmax(0, 1fr); } }
</style>
