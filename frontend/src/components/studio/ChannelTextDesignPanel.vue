<script setup lang="ts">
import { computed, ref } from 'vue';
import { Eye, EyeOff, Type, Hash, BookOpen, Music2, Copyright, AlignLeft, AlignCenter, AlignRight, LayoutTemplate, ChevronRight, ChevronDown, Italic, Underline } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useStudioStore } from '@/stores/studio';
import { scriptureStyle, scripturePreset, scriptureBookNames, SCRIPTURE_PRESETS, type ScripturePreset } from '@/lib/studio/scripture-design';
import { lyricsStyle, lyricsPreset, LYRICS_PRESETS, type LyricsPreset } from '@/lib/studio/lyrics-design';
import ChannelPoster from './ChannelPoster.vue';
import type { Item } from '@/types';
import { FONT_FAMILIES } from '@/lib/studio/text-style';
import { TEXT_CASES } from '@/lib/studio/text-choices';
import StudioTypographyPanel from './StudioTypographyPanel.vue';
import ChannelCompositionPanel from './ChannelCompositionPanel.vue';
import StudioIconChoice from './StudioIconChoice.vue';
import StudioPropertyInput from './StudioPropertyInput.vue';
import StudioColorPicker from './StudioColorPicker.vue';
import type { SceneLayer, ScriptureElement, LayerElementTextStyle, ScriptureLayerDesign, LyricsElement, LyricsLayerDesign } from '../../../../shared/production';
const props = defineProps<{ layer: SceneLayer; sceneId: string; kind: 'scripture' | 'lyrics' }>();
type Element = ScriptureElement | LyricsElement;
const studio = useStudioStore(), selected = ref<Element>('body'), presetsOpen = ref(false), colorOpen = ref(false);
const channelLabel = computed(() => props.kind === 'lyrics' ? 'Lyrics' : 'Scripture');
const elements = computed(() => props.kind === 'lyrics' ? [
  { key: 'body', label: 'Lyric lines', icon: Type }, { key: 'title', label: 'Song title', icon: Music2 },
  { key: 'section', label: 'Section label', icon: Hash }, { key: 'credits', label: 'Credits', icon: Copyright },
] as const : [
  { key: 'body', label: 'Verse body', icon: Type }, { key: 'reference', label: 'Reference', icon: Hash }, { key: 'version', label: 'Bible version', icon: BookOpen },
] as const);
function elementStyle(layer: SceneLayer, key: Element) { return props.kind === 'lyrics' ? lyricsStyle(layer, key as LyricsElement) : scriptureStyle(layer, key as ScriptureElement); }
const style = computed(() => elementStyle(props.layer, selected.value));
const identity = computed(() => `${props.sceneId}:${props.layer.id}:${selected.value}`);
const label = computed(() => elements.value.find(element => element.key === selected.value)!.label);
const alignments = [{ value: 'left', icon: AlignLeft }, { value: 'center', icon: AlignCenter }, { value: 'right', icon: AlignRight }] as const;
const composition = computed(() => props.kind === 'lyrics' ? props.layer.lyrics : props.layer.scripture);
const layouts = computed(() => [{ value: 'stack', label: 'Stacked' }, { value: 'header', label: props.kind === 'lyrics' ? 'Title above' : 'Reference above' }, { value: 'split', label: props.kind === 'lyrics' ? 'Split details' : 'Split reference' }]);
const presetName = computed(() => layouts.value.find(layout => layout.value === (composition.value?.layout ?? 'stack'))!.label);
const presets = computed(() => props.kind === 'lyrics' ? LYRICS_PRESETS : SCRIPTURE_PRESETS);
const sample = computed<Item>(() => props.kind === 'lyrics'
  ? { id: 'cue_sample', type: 'lyrics', durationMs: 0, title: 'Together in this place', body: 'Let every voice rise together\nLet every heart sing as one', reference: 'Chorus', subtitle: 'Lumen · Sample lyrics' }
  : { id: 'cue_sample', type: 'scripture', durationMs: 0, body: 'Go ye therefore, and teach all nations…\nI am with you alway.', reference: 'Matthew 28:19–20 · KJV' });
function presetLayer(id: string): SceneLayer { return { ...props.layer, ...(props.kind === 'lyrics' ? lyricsPreset(id as LyricsPreset) : scripturePreset(id as ScripturePreset)) }; }
const previewLayers = computed(() => Object.fromEntries(presets.value.map(item => [item.id, presetLayer(item.id)])));
function patch(value: LayerElementTextStyle, target = identity.value) {
  const [scene, layer, element] = target.split(':');
  void (props.kind === 'lyrics' ? studio.updateLyricsElement(layer, element as LyricsElement, value, scene) : studio.updateScriptureElement(layer, element as ScriptureElement, value, scene)).catch(() => {});
}
function toggle(field: 'visible' | 'italic' | 'underline', element = selected.value) {
  const sceneId = props.sceneId, layerId = props.layer.id, kind = props.kind;
  void studio.edit(draft => {
    const layer = draft.scenes.find(scene => scene.id === sceneId)?.layers.find(item => item.id === layerId);
    if (!layer || layer.locked) return;
    // Resolve toggles against the queued draft, never an earlier rendered snapshot.
    if (kind === 'lyrics') { const key = element as LyricsElement, value = !lyricsStyle(layer, key)[field]; layer.lyrics ??= {}; layer.lyrics[key] = { ...layer.lyrics[key], [field]: value }; }
    else { const key = element as ScriptureElement, value = !scriptureStyle(layer, key)[field]; layer.scripture ??= {}; layer.scripture[key] = { ...layer.scripture[key], [field]: value }; }
  }).catch(() => {});
}
function design(value: ScriptureLayerDesign | LyricsLayerDesign) {
  void (props.kind === 'lyrics' ? studio.updateLayerLyrics(props.layer.id, value, props.sceneId) : studio.updateLayerScripture(props.layer.id, value, props.sceneId)).catch(() => {});
}
async function preset(value: string) { try { await studio.updateLayer(props.layer.id, props.kind === 'lyrics' ? lyricsPreset(value as LyricsPreset) : scripturePreset(value as ScripturePreset), props.sceneId); presetsOpen.value = false; } catch { /* store reports save failures */ } }
function visible(key: Element) { return elementStyle(props.layer, key).visible; }

</script>
<template>
  <details class="inspector-group scripture-design" :aria-label="`${channelLabel} design`" open>
    <summary><ChevronDown :size="12" /><span>Text style</span><small>{{ presetName }}</small></summary>
    <button type="button" class="preset-trigger" :disabled="layer.locked" @click="presetsOpen=true"><span class="preset-icon"><LayoutTemplate :size="20" /></span><span><b>{{ presetName }}</b><small>Explore design presets</small></span><ChevronRight :size="14" /></button>
    <div class="element-list" :aria-label="`${channelLabel} elements`">
      <div v-for="element in elements" :key="element.key" class="element-row" :class="{selected:selected===element.key,hidden:!visible(element.key)}">
        <button type="button" class="select-element" :aria-label="`Style ${element.label.toLowerCase()}`" :aria-pressed="selected===element.key" @click="selected=element.key;colorOpen=false"><component :is="element.icon" :size="15" /><span>{{ element.label }}</span><small v-if="selected===element.key">Editing</small></button>
        <button type="button" class="element-eye" :aria-label="`${visible(element.key)?'Hide':'Show'} ${element.label.toLowerCase()}`" :aria-pressed="visible(element.key)" :disabled="layer.locked" @click="toggle('visible',element.key)"><Eye v-if="visible(element.key)" :size="14" /><EyeOff v-else :size="14" /></button>
      </div>
    </div>
    <div class="element-properties" :key="selected">
      <header><b>{{ label }}</b><span>Typography</span></header>
      <label v-if="selected==='reference'" class="compact-field">Format<select aria-label="Reference format" :value="layer.scripture?.referenceFormat ?? 'full'" @change="design({referenceFormat:($event.target as HTMLSelectElement).value as ScriptureLayerDesign['referenceFormat']})"><option value="full">Matthew 28:19–20</option><option value="split">28:19–20 / Matthew</option><option value="numbers">28:19–20 only</option></select></label>
      <label v-if="selected==='reference' && layer.scripture?.referenceFormat !== 'numbers'" class="compact-field">Book name<select aria-label="Book name length" :value="scriptureBookNames(layer.scripture)" @change="design({bookNames:($event.target as HTMLSelectElement).value as ScriptureLayerDesign['bookNames']})"><option value="full">Full · Matthew, 1 Samuel</option><option value="short">Short · Matt, 1 Sam</option></select></label>
      <label class="compact-field">Font<select :aria-label="`${channelLabel} font`" :value="style.fontFamily ?? 'system'" @change="patch({fontFamily:($event.target as HTMLSelectElement).value as LayerElementTextStyle['fontFamily']})"><option v-for="font in FONT_FAMILIES" :key="font.value" :value="font.value" :style="{fontFamily:font.css}">{{ font.label }}</option></select></label>
      <div class="compact-grid"><label class="compact-field">Weight<select :aria-label="`${channelLabel} font weight`" :value="style.fontWeight" @change="patch({fontWeight:Number(($event.target as HTMLSelectElement).value)})"><option v-for="weight in [100,200,300,400,500,600,700,800,900]" :key="weight" :value="weight">{{ ({400:'Regular',500:'Medium',600:'Semibold',700:'Bold'} as Record<number,string>)[weight] ?? weight }}</option></select></label><label class="compact-field">Size<StudioPropertyInput :aria-label="`${channelLabel} font size`" type="number" min="12" max="300" :value="Math.round(style.fontSize*10)/10" :identity="identity" :pending="!!studio.saving" @commit="(value,target)=>patch({fontSize:Number(value)},target)" /></label></div>
      <div class="style-tools"><div class="inspector-segmented is-icons" role="group" :aria-label="`${channelLabel} text alignment`"><button v-for="alignment in alignments" :key="alignment.value" type="button" :aria-label="`Align ${label.toLowerCase()} ${alignment.value}`" :aria-pressed="style.align===alignment.value" @click="patch({align:alignment.value})"><component :is="alignment.icon" :size="15" /></button></div><div class="inspector-segmented is-icons" role="group" :aria-label="`${channelLabel} text style`"><button type="button" :aria-label="`Italic ${channelLabel} text`" :aria-pressed="!!style.italic" @click="toggle('italic')"><Italic :size="14" /></button><button type="button" :aria-label="`Underline ${channelLabel} text`" :aria-pressed="!!style.underline" @click="toggle('underline')"><Underline :size="14" /></button></div></div>
      <div class="compact-grid"><label class="compact-field">Line height<StudioPropertyInput :aria-label="`${channelLabel} line height`" type="number" min="0.8" max="2.5" step="0.05" :value="style.lineHeight ?? 1.24" :identity="identity" :pending="!!studio.saving" @commit="(value,target)=>patch({lineHeight:Number(value)},target)" /></label><label class="compact-field">Letter spacing<StudioPropertyInput :aria-label="`${channelLabel} letter spacing`" type="number" min="-5" max="20" step="0.5" :value="style.letterSpacing ?? 0" :identity="identity" :pending="!!studio.saving" @commit="(value,target)=>patch({letterSpacing:Number(value)},target)" /></label></div>
      <div class="inspector-prop"><span>Case</span><StudioIconChoice :options="TEXT_CASES" :value="style.textTransform ?? 'none'" :label="`${channelLabel} text case`" @choose="textTransform=>patch({textTransform})" /></div>
      <Popover v-model:open="colorOpen"><PopoverTrigger as-child><button type="button" class="color-trigger" :aria-label="`${channelLabel} text color`"><span>Color</span><i :style="{background:style.color}" /><code>{{ style.color.toUpperCase() }}</code></button></PopoverTrigger><PopoverContent side="left" align="start" sticky="always" :collision-padding="12" class="scripture-color-popover"><StudioColorPicker :value="style.color" :identity="identity" :pending="!!studio.saving" @commit="(value,target)=>patch({color:value},target)" /></PopoverContent></Popover>
    </div>
    <Dialog v-model:open="presetsOpen"><DialogContent class="scripture-presets-dialog"><DialogHeader><DialogTitle>{{ kind==='lyrics' ? 'Give every word room.' : 'Made for the message.' }}</DialogTitle><DialogDescription>Choose a starting point. Make every detail yours.</DialogDescription></DialogHeader><div class="scripture-presets"><button v-for="item in presets" :key="item.id" type="button" :data-scripture-preset="kind==='scripture' ? item.id : undefined" :data-lyrics-preset="kind==='lyrics' ? item.id : undefined" :disabled="layer.locked || !!studio.saving" @click="preset(item.id)"><div class="preset-art"><div class="preset-preview-layer" :style="{left:previewLayers[item.id]!.x+'%',top:previewLayers[item.id]!.y+'%',width:previewLayers[item.id]!.width+'%',height:previewLayers[item.id]!.height+'%',borderRadius:previewLayers[item.id]!.radius/19.2+'cqw'}"><div class="preset-preview-fill" :style="{background:previewLayers[item.id]!.backgroundGradient || previewLayers[item.id]!.background,opacity:previewLayers[item.id]!.fillOpacity}" /><ChannelPoster :item="sample" :layer="previewLayers[item.id]!" overlay /></div></div><strong>{{ item.name }}<ChevronRight :size="15" /></strong><p>{{ item.description }}</p></button></div><p class="preset-note">Applies layout, typography and fill to this layer. Program changes when you send the scene live.</p></DialogContent></Dialog>
  </details>
  <ChannelCompositionPanel :layer="layer" :scene-id="sceneId" :kind="kind" />
  <StudioTypographyPanel :layer="layer" :scene-id="sceneId" effects-only />
</template>
<style scoped>
.scripture-design{min-width:0}.element-properties>header{display:flex;align-items:center;justify-content:space-between;font-size:11px;margin-bottom:12px}.preset-trigger{width:100%;display:flex;align-items:center;gap:10px;padding:11px 9px;border:1px solid var(--border-hair);border-radius:8px;background:linear-gradient(130deg,#ffffff08,transparent);text-align:left}.preset-trigger>span:nth-child(2){flex:1}.preset-trigger b{display:block;font-weight:500;font-size:11px}.preset-trigger small{display:block;margin-top:4px;font-size:9px;color:var(--text-subtle)}.preset-icon{display:grid;place-items:center;width:32px;height:32px;border-radius:6px;background:#ffffff07;color:var(--accent)}.element-list{display:grid;gap:4px;margin:14px 0}.element-row{display:flex;border:1px solid transparent;border-radius:6px;min-height:36px}.element-row.selected{background:color-mix(in srgb,var(--accent) 7%,transparent);border-color:color-mix(in srgb,var(--accent) 24%,transparent)}.select-element{display:flex;align-items:center;gap:8px;flex:1;padding:8px 7px;text-align:left;font-size:11px;min-width:0}.select-element small{margin-left:auto;font-size:8px;color:var(--accent)}.element-eye{display:grid;place-items:center;width:30px;color:var(--text-muted);flex-shrink:0}.element-row.hidden{color:var(--text-subtle)}.element-properties{border-top:1px solid var(--border-hair);padding-top:15px}.element-properties>header>span{color:var(--text-subtle);font-size:9px}.compact-field{display:flex;flex-direction:column;gap:6px;font-size:10px;color:var(--text-muted);margin-bottom:10px;min-width:0}.compact-field select,.compact-field :deep(input){width:100%;min-width:0;background:var(--surface-2);border:1px solid transparent;border-radius:5px;padding:7px 8px;font-size:11px;color:var(--text-primary);height:32px}.compact-field select:focus,.compact-field :deep(input:focus){border-color:var(--accent)}.compact-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}.style-tools{display:flex;gap:10px;margin-bottom:12px}.style-tools>.inspector-segmented{flex:1;min-width:0;margin:0}.color-trigger{display:flex;align-items:center;width:100%;gap:8px;font-size:11px;background:var(--surface-2);padding:8px;border-radius:6px}.color-trigger>span{margin-right:auto;color:var(--text-muted)}.color-trigger i{width:18px;height:18px;border:1px solid #ffffff20;border-radius:4px}.color-trigger code{font-size:10px}:global([data-slot=popover-content].scripture-color-popover){width:260px;max-width:calc(100vw - 24px);padding:16px;background:var(--overlay-surface)}:global(.scripture-presets-dialog){max-width:760px!important}.scripture-presets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:10px 0}.scripture-presets>button{text-align:left;border:1px solid var(--border-hair);border-radius:12px;overflow:hidden;background:var(--surface-1)}.scripture-presets>button:hover{border-color:var(--accent)}.scripture-presets>button>strong{display:flex;justify-content:space-between;align-items:center;padding:13px 12px 0;font-size:12px}.scripture-presets>button>p{font-size:11px;color:var(--text-muted);padding:7px 12px 15px;line-height:1.6;margin:0}.preset-art{aspect-ratio:16/9;container-type:inline-size;position:relative;background:radial-gradient(ellipse at 70% 20%,#464253,transparent 70%),linear-gradient(130deg,#0b181e,#17151e)}.preset-art:before{content:'';position:absolute;top:8px;bottom:10px;left:35%;width:2px;background:linear-gradient(transparent,#cbd1c966,transparent)}.preset-preview-layer{position:absolute;overflow:hidden}.preset-preview-fill{position:absolute;inset:0}.preset-note{font-size:11px;color:var(--text-subtle);line-height:1.6}@media(max-width:600px){.scripture-presets{grid-template-columns:1fr}}@media(pointer:coarse){.select-element,.element-eye{min-height:44px}.compact-field select,.compact-field :deep(input){min-height:40px;font-size:16px}}
/* The row owns selection; visibility buttons are status controls, not tabs. */
.element-row .select-element[aria-pressed],.element-row .element-eye[aria-pressed]{background:transparent!important;border-color:transparent!important;box-shadow:none!important;color:inherit!important}
.element-row.selected{color:var(--accent)}
.element-eye{border-radius:5px}.element-eye:hover{background:var(--surface-2)!important}
</style>
