<script setup lang="ts">
import { Camera, Images, BookOpen, Music2, FileText, Presentation, Timer, Monitor, Type } from 'lucide-vue-next';
import { backgroundCss } from '@/lib/background-art';
import type { SceneTemplate, TemplatePreviewZone } from '@/lib/studio/scene-templates';

const props = withDefaults(defineProps<{
  template: SceneTemplate;
  showExample?: boolean;
  cameraStill?: string;
  secondaryCameraStill?: string;
  screenStill?: string;
  slideshowStill?: string;
}>(), {
  showExample: false,
});

function zoneStyle(zone: TemplatePreviewZone) {
  const radius = zone.shape === 'ellipse'
    ? '50%'
    : zone.radius ? `${(zone.radius / 19.2).toFixed(2)}cqw` : '0';
  return {
    left: `${zone.x}%`,
    top: `${zone.y}%`,
    width: `${zone.width}%`,
    height: `${zone.height}%`,
    borderRadius: radius,
  };
}

function roleIcon(role: TemplatePreviewZone['role']) {
  if (role === 'camera' || role === 'camera2') return Camera;
  if (role === 'screen') return Monitor;
  if (role === 'slideshow') return Images;
  if (role === 'scripture') return BookOpen;
  if (role === 'lyrics') return Music2;
  if (role === 'notes') return FileText;
  if (role === 'presentation') return Presentation;
  if (role === 'timer') return Timer;
  return Type;
}

function stillFor(zone: TemplatePreviewZone) {
  if (zone.role === 'camera') return props.cameraStill;
  if (zone.role === 'camera2') return props.secondaryCameraStill ?? props.cameraStill;
  if (zone.role === 'screen') return props.screenStill;
  if (zone.role === 'slideshow') return props.slideshowStill;
  return undefined;
}
</script>

<template>
  <div class="tpl-preview" :class="{ 'is-example-forced': showExample }" aria-hidden="true">
    <!-- Layer 1: Architectural wireframe (default at rest) -->
    <div class="tpl-layer tpl-wireframe">
      <div
        v-for="zone in template.zones"
        :key="`wire-${zone.id}`"
        :class="['wf-zone', `wf-role-${zone.role}`, zone.shape === 'ellipse' ? 'is-ellipse' : '', (zone.height <= 24 || zone.width <= 38) ? 'is-compact' : '']"
        :style="zoneStyle(zone)"
      >
        <span class="wf-tag">
          <component :is="roleIcon(zone.role)" class="wf-icon" />
          <b>{{ zone.label }}</b>
          <i v-if="zone.sublabel && zone.height > 24 && zone.width > 30">{{ zone.sublabel }}</i>
        </span>
      </div>
    </div>

    <!-- Layer 2: Simulated live production preview (revealed on hover/focus or Example toggle) -->
    <div
      class="tpl-layer tpl-production"
      :style="{ background: backgroundCss(template.backgroundGradient, true) ?? template.background }"
    >
      <div
        v-for="zone in template.zones"
        :key="`prod-${zone.id}`"
        :class="['pr-zone', `pr-role-${zone.role}`, `pr-var-${zone.variant ?? 'card'}`, zone.shape === 'ellipse' ? 'is-ellipse' : '']"
        :style="zoneStyle(zone)"
      >
        <!-- Camera / Camera 2 production visual -->
        <template v-if="zone.role === 'camera' || zone.role === 'camera2'">
          <img v-if="stillFor(zone)" :src="stillFor(zone)" class="pr-camera-still" alt="" />
          <div v-else :class="['pr-stage', zone.role === 'camera2' ? 'is-alt' : '']">
            <span class="pr-stage-beam pr-beam-a" />
            <span class="pr-stage-beam pr-beam-b" />
            <svg class="pr-speaker" viewBox="0 0 120 120" preserveAspectRatio="xMidYMax meet">
              <circle cx="60" cy="40" r="15" />
              <path d="M30 116 C30 78, 43 64, 60 64 C77 64, 90 78, 90 116 Z" />
            </svg>
            <span class="pr-stage-floor" />
          </div>
        </template>

        <!-- Screen share production visual -->
        <template v-else-if="zone.role === 'screen'">
          <img v-if="stillFor(zone)" :src="stillFor(zone)" class="pr-camera-still" alt="" />
          <div v-else class="pr-screen-mock">
            <div class="pr-screen-bar"><i /><i /><i /></div>
            <div class="pr-screen-body">
              <div class="pr-screen-side"><span /><span /><span /></div>
              <div class="pr-screen-main">
                <div class="pr-screen-hero" />
                <div class="pr-screen-bars"><span /><span /><span /></div>
              </div>
            </div>
          </div>
        </template>

        <!-- Image Slideshow production visual (Netflix + Apple Grow preview) -->
        <template v-else-if="zone.role === 'slideshow'">
          <div class="pr-slideshow">
            <img v-if="stillFor(zone)" :src="stillFor(zone)" class="pr-camera-still" alt="" />
            <div v-else class="pr-slideshow-art">
              <span class="pr-ss-orb pr-ss-orb-a" />
              <span class="pr-ss-orb pr-ss-orb-b" />
              <span class="pr-ss-beam" />
            </div>
            <div class="pr-slideshow-scrim" />
            <div v-if="zone.sampleTitle" class="pr-slideshow-caption">
              <small v-if="zone.sampleEyebrow">{{ zone.sampleEyebrow }}</small>
              <strong>{{ zone.sampleTitle }}</strong>
              <span v-if="zone.sampleMeta">{{ zone.sampleMeta }}</span>
            </div>
            <span class="pr-slideshow-progress"><i /></span>
          </div>
        </template>

        <!-- Scripture production visual -->
        <template v-else-if="zone.role === 'scripture'">
          <div v-if="zone.variant === 'lower-third'" class="pr-scripture-split">
            <div class="pr-scripture-refcol">
              <small>{{ zone.sampleMeta ?? 'KJV' }}</small>
              <strong>{{ zone.sampleRef ?? 'John 3:16' }}</strong>
            </div>
            <p>{{ zone.sampleBody }}</p>
          </div>
          <div v-else :class="['pr-scripture-box', zone.variant === 'hero' ? 'is-hero' : '']">
            <small>{{ zone.sampleMeta ?? 'KJV' }}</small>
            <strong>{{ zone.sampleRef ?? 'Psalm 23:1' }}</strong>
            <p>{{ zone.sampleBody }}</p>
          </div>
        </template>

        <!-- Lyrics production visual -->
        <template v-else-if="zone.role === 'lyrics'">
          <div :class="['pr-lyrics-box', `is-${zone.variant ?? 'lower-third'}`]">
            <small v-if="zone.sampleMeta">{{ zone.sampleMeta }}</small>
            <p>{{ zone.sampleBody }}</p>
          </div>
        </template>

        <!-- Notes production visual -->
        <template v-else-if="zone.role === 'notes'">
          <div :class="['pr-notes-box', zone.variant === 'lower-third' ? 'is-strip' : '']">
            <strong>{{ zone.sampleTitle ?? 'Sermon Notes' }}</strong>
            <p>{{ zone.sampleBody }}</p>
          </div>
        </template>

        <!-- Presentation production visual -->
        <template v-else-if="zone.role === 'presentation'">
          <div class="pr-pres-box">
            <small v-if="zone.sampleEyebrow">{{ zone.sampleEyebrow }}</small>
            <strong>{{ zone.sampleTitle ?? 'Presentation' }}</strong>
            <span class="pr-pres-rule" />
            <p v-if="zone.sampleBody">{{ zone.sampleBody }}</p>
          </div>
        </template>

        <!-- Timer production visual -->
        <template v-else-if="zone.role === 'timer'">
          <div :class="['pr-timer-box', `is-${zone.variant ?? 'card'}`]">
            <small v-if="zone.sampleEyebrow">{{ zone.sampleEyebrow }}</small>
            <strong>{{ zone.sampleTitle ?? '05:00' }}</strong>
          </div>
        </template>

        <!-- Nameplate / editorial text production visual -->
        <template v-else>
          <div v-if="zone.variant === 'nameplate'" class="pr-nameplate">
            <span class="pr-nameplate-bar" />
            <div>
              <strong>{{ zone.sampleTitle }}</strong>
              <small>{{ zone.sampleMeta }}</small>
            </div>
          </div>
          <div v-else class="pr-editorial">
            <small v-if="zone.sampleEyebrow">{{ zone.sampleEyebrow }}</small>
            <strong v-if="zone.sampleTitle">{{ zone.sampleTitle }}</strong>
            <span v-if="zone.sampleMeta">{{ zone.sampleMeta }}</span>
            <i v-if="zone.sampleTitle" class="pr-editorial-rule" />
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tpl-preview {
  position: relative;
  aspect-ratio: 16 / 9;
  width: 100%;
  container-type: inline-size;
  overflow: hidden;
  border-radius: 7px;
  background: #13151a;
  border: 1px solid var(--border-hair);
}
.tpl-layer {
  position: absolute;
  inset: 0;
  transition: opacity 220ms ease;
}

/* ── Wireframe blueprint layer ── */
.tpl-wireframe {
  background-color: #13161c;
  background-image: radial-gradient(#ffffff12 0.65px, transparent 0.65px);
  background-size: 7cqw 7cqw;
  opacity: 1;
}
.wf-zone {
  position: absolute;
  display: grid;
  place-items: center;
  border: 1px solid #ffffff24;
  background: #ffffff08;
  overflow: hidden;
  padding: 1.5cqw;
}
.wf-role-camera, .wf-role-camera2 { border-color: #cbd5e136; background: #cbd5e10c; }
.wf-role-screen { border-color: #93c5fd44; background: #93c5fd0d; }
.wf-role-slideshow { border-color: #f59e0b52; background: #f59e0b12; }
.wf-role-scripture { border-color: #ddfb7348; background: #ddfb730e; }
.wf-role-lyrics { border-color: #c4b5fd48; background: #c4b5fd0f; }
.wf-role-notes { border-color: #86efac40; background: #86efac0c; }
.wf-role-presentation { border-color: #7dd3fc42; background: #7dd3fc0d; }
.wf-role-timer { border-color: #fcd34d4a; background: #fcd34d10; }
.wf-role-text { border-color: #ffffff28; background: #ffffff09; border-style: dashed; }
.wf-tag {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1.1cqw;
  text-align: center;
  color: #e4e7ec;
  max-width: 100%;
}
.wf-icon { width: 5.5cqw; height: 5.5cqw; opacity: 0.78; flex-shrink: 0; }
.wf-tag b { font-size: 3.4cqw; font-weight: 500; line-height: 1.15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.wf-tag i { font-style: normal; font-size: 2.5cqw; color: #9ca3af; line-height: 1.1; white-space: nowrap; }

.wf-zone.is-compact { padding: 0.6cqw 1.6cqw; }
.wf-zone.is-compact .wf-tag { flex-direction: row; gap: 1.4cqw; }
.wf-zone.is-compact .wf-icon { width: 3.8cqw; height: 3.8cqw; }
.wf-zone.is-compact .wf-tag b { font-size: 2.7cqw; }

/* ── Live production example layer ── */
.tpl-production {
  opacity: 0;
  pointer-events: none;
}
.tpl-preview.is-example-forced .tpl-production {
  opacity: 1;
}
.tpl-preview.is-example-forced .tpl-wireframe {
  opacity: 0;
}

.pr-zone { position: absolute; overflow: hidden; }
.pr-camera-still { width: 100%; height: 100%; object-fit: cover; display: block; }
.pr-slideshow {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #140e0a;
}
.pr-slideshow-art {
  position: absolute;
  inset: 0;
  background: linear-gradient(135deg, #160d09 0%, #3a1f10 48%, #592e14 82%, #190e09 100%);
}
.pr-ss-orb {
  position: absolute;
  border-radius: 50%;
  filter: blur(4cqw);
}
.pr-ss-orb-a {
  width: 48cqw;
  height: 48cqw;
  top: 6%;
  left: 34%;
  background: radial-gradient(circle, #ffcb7d6e 0%, #f59e0b1c 58%, transparent 75%);
}
.pr-ss-orb-b {
  width: 34cqw;
  height: 34cqw;
  top: 28%;
  right: 8%;
  background: radial-gradient(circle, #fb923c58 0%, transparent 72%);
}
.pr-ss-beam {
  position: absolute;
  inset: -15% 24% 0;
  background: linear-gradient(180deg, #ffe4b52c 0%, transparent 78%);
  clip-path: polygon(36% 0, 64% 0, 100% 100%, 0 100%);
}
.pr-slideshow-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(6, 8, 13, 0) 34%, rgba(6, 8, 13, 0.78) 100%);
}
.pr-slideshow-caption {
  position: absolute;
  left: 5%;
  bottom: 8%;
  max-width: 64%;
  display: flex;
  flex-direction: column;
  gap: 0.7cqw;
  text-align: left;
  color: #fff;
}
.pr-slideshow-caption small {
  font-size: 2.1cqw;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #ddfb73;
  text-transform: uppercase;
}
.pr-slideshow-caption strong {
  font-size: 4.1cqw;
  font-weight: 700;
  line-height: 1.1;
  text-shadow: 0 0.4cqw 1.8cqw rgba(0, 0, 0, 0.7);
}
.pr-slideshow-caption span {
  font-size: 2.3cqw;
  color: rgba(255, 255, 255, 0.76);
}
.pr-slideshow-progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 0.75cqw;
  background: rgba(255, 255, 255, 0.16);
}
.pr-slideshow-progress i {
  display: block;
  width: 42%;
  height: 100%;
  background: rgba(255, 255, 255, 0.75);
}
.pr-stage {
  position: relative;
  width: 100%;
  height: 100%;
  background: radial-gradient(ellipse at 50% 24%, #4f3a2a 0%, #242129 48%, #101319 100%);
  overflow: hidden;
}
.pr-stage.is-alt {
  background: radial-gradient(ellipse at 52% 24%, #274252 0%, #192230 50%, #0e1218 100%);
}
.pr-stage-beam {
  position: absolute;
  top: -12%;
  width: 48%;
  height: 92%;
  background: linear-gradient(180deg, #ffdfb428 0%, transparent 85%);
  filter: blur(2px);
}
.pr-beam-a { left: 6%; transform: rotate(-14deg); }
.pr-beam-b { right: 6%; transform: rotate(14deg); background: linear-gradient(180deg, #9dd5ff20 0%, transparent 85%); }
.pr-speaker {
  position: absolute;
  left: 50%;
  bottom: 0;
  width: 62%;
  height: 76%;
  transform: translateX(-50%);
  fill: #0d1016cc;
}
.pr-stage-floor {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 18%;
  background: linear-gradient(180deg, transparent, #07090db8);
}

/* Screen share mockup */
.pr-screen-mock {
  width: 100%; height: 100%; display: flex; flex-direction: column;
  background: #141922; border: 1px solid #ffffff16;
}
.pr-screen-bar {
  display: flex; align-items: center; gap: 1.5cqw; padding: 2cqw 3cqw;
  background: #1b2230; border-bottom: 1px solid #ffffff10;
}
.pr-screen-bar i { width: 2cqw; height: 2cqw; border-radius: 50%; background: #ffffff30; }
.pr-screen-body { flex: 1; display: grid; grid-template-columns: 24% 1fr; gap: 3cqw; padding: 3cqw; }
.pr-screen-side { display: flex; flex-direction: column; gap: 2cqw; }
.pr-screen-side span { height: 2.8cqw; border-radius: 1cqw; background: #ffffff14; }
.pr-screen-main { display: flex; flex-direction: column; gap: 3cqw; }
.pr-screen-hero { flex: 1; border-radius: 2cqw; background: linear-gradient(135deg, #274863, #192638); border: 1px solid #ffffff14; }
.pr-screen-bars { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 2cqw; height: 18%; }
.pr-screen-bars span { border-radius: 1.2cqw; background: #ffffff12; }

/* Scripture */
.pr-scripture-split {
  width: 100%; height: 100%; display: grid; grid-template-columns: 26% 1fr; align-items: center; gap: 3cqw;
  padding: 2cqw 4.5cqw; background: #141820eb; border-top: 1px solid #ffffff18;
}
.pr-scripture-refcol { text-align: right; display: flex; flex-direction: column; gap: 0.6cqw; }
.pr-scripture-refcol small { font-size: 2.2cqw; font-weight: 700; color: #ed8c7b; letter-spacing: 0.08em; }
.pr-scripture-refcol strong { font-size: 3.1cqw; font-weight: 600; color: #fff; line-height: 1.1; }
.pr-scripture-split p { margin: 0; font-size: 2.9cqw; line-height: 1.3; color: #eef2f7; text-align: left; }

.pr-scripture-box {
  width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 2cqw;
  padding: 5cqw; background: linear-gradient(135deg, #182b45eb, #0b111eeb); text-align: left;
}
.pr-scripture-box.is-hero { background: transparent; text-align: center; align-items: center; }
.pr-scripture-box small { font-size: 2.3cqw; font-weight: 700; color: #ddfb73; letter-spacing: 0.12em; }
.pr-scripture-box strong { font-size: 3.6cqw; font-weight: 600; color: #fff; }
.pr-scripture-box p { margin: 0; font-family: Georgia, serif; font-size: 3.6cqw; line-height: 1.35; color: #eef2f7; }
.pr-scripture-box.is-hero p { font-size: 4.5cqw; max-width: 92%; }

/* Lyrics */
.pr-lyrics-box {
  width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 1.6cqw;
  padding: 3cqw 5cqw; text-align: center;
}
.pr-lyrics-box.is-ribbon { background: linear-gradient(110deg, #171a24e8, #342b48e8); border: 1px solid #ffffff16; }
.pr-lyrics-box.is-card { background: #141724e0; border: 1px solid #ffffff12; }
.pr-lyrics-box.is-lower-third { text-shadow: 0 1px 6px #000d; }
.pr-lyrics-box small { font-size: 2.4cqw; color: #d6c4ed; font-weight: 500; letter-spacing: 0.05em; }
.pr-lyrics-box p { margin: 0; white-space: pre-line; font-size: 3.8cqw; font-weight: 600; line-height: 1.28; color: #ffffff; }
.pr-lyrics-box.is-hero p { font-size: 5.4cqw; }

/* Notes */
.pr-notes-box {
  width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 2cqw;
  padding: 4.5cqw; background: #14181feb; text-align: left;
}
.pr-notes-box.is-strip { padding: 2.5cqw 4.5cqw; gap: 1cqw; }
.pr-notes-box strong { font-size: 3.6cqw; font-weight: 600; color: #ffffff; }
.pr-notes-box p { margin: 0; white-space: pre-line; font-size: 2.9cqw; line-height: 1.4; color: #cbd5e1; }

/* Presentation */
.pr-pres-box {
  width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; gap: 1.8cqw;
  padding: 6cqw; background: linear-gradient(135deg, #1e334a, #101925); text-align: left;
}
.pr-pres-box small { font-size: 2.2cqw; font-weight: 600; letter-spacing: 0.14em; color: #ddfb73; }
.pr-pres-box strong { font-size: 4.6cqw; font-weight: 600; color: #ffffff; line-height: 1.15; }
.pr-pres-rule { width: 14%; height: 0.9cqw; border-radius: 2px; background: #ddfb73; }
.pr-pres-box p { margin: 0; font-size: 2.9cqw; line-height: 1.35; color: #d5dfea; }

/* Timer */
.pr-timer-box {
  width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 1.4cqw;
  padding: 2cqw; text-align: center;
}
.pr-timer-box.is-corner { background: #10141ce0; border: 1px solid #ffffff1c; }
.pr-timer-box.is-card { background: #0e131ce2; border: 1px solid #ffffff16; }
.pr-timer-box small { font-size: 2.1cqw; font-weight: 600; color: #ddfb73; letter-spacing: 0.12em; }
.pr-timer-box strong { font-size: 5.5cqw; font-weight: 600; color: #ffffff; font-variant-numeric: tabular-nums; line-height: 1; }
.pr-timer-box.is-hero strong { font-size: 11cqw; }
.pr-timer-box.is-corner strong { font-size: 4.6cqw; }

/* Nameplate & editorial */
.pr-nameplate {
  width: 100%; height: 100%; display: flex; align-items: center; gap: 2.2cqw;
  padding: 2cqw 3cqw; background: #11161feb; text-align: left;
}
.pr-nameplate > div { min-width: 0; flex: 1; }
.pr-nameplate-bar { width: 1cqw; height: 62%; border-radius: 2px; background: #ddfb73; flex-shrink: 0; }
.pr-nameplate strong { display: block; font-size: 2.55cqw; font-weight: 600; color: #fff; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pr-nameplate small { display: block; font-size: 1.95cqw; color: #c4cdd8; margin-top: 0.5cqw; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.pr-editorial {
  width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.8cqw;
  text-align: center;
}
.pr-editorial small { font-size: 2.4cqw; font-weight: 600; letter-spacing: 0.16em; color: #d6e4d2; }
.pr-editorial strong { font-size: 7.4cqw; font-weight: 600; color: #ffffff; line-height: 1.05; }
.pr-editorial span { font-size: 3cqw; color: #cfd8d1; }
.pr-editorial-rule { width: 10%; height: 0.9cqw; border-radius: 2px; background: #ddfb73; margin-top: 1cqw; }

@media (prefers-reduced-motion: reduce) {
  .tpl-layer { transition: none; }
}
</style>
