import type { Channel, ChannelKind } from '@/types';
import type { SceneLayer, StudioScene, StudioSource } from '../../../../shared/production';
import { shortId } from '../ids';
import { lyricsPreset } from './lyrics-design';
import { scripturePreset } from './scripture-design';

export type SceneTemplateCategoryId = 'camera' | 'split' | 'pip' | 'worship' | 'preaching' | 'service';

export interface SceneTemplateCategory {
  id: SceneTemplateCategoryId;
  label: string;
}

export const SCENE_TEMPLATE_CATEGORIES: readonly SceneTemplateCategory[] = [
  { id: 'camera', label: 'Camera & Teaching' },
  { id: 'split', label: 'Split & Side-by-Side' },
  { id: 'pip', label: 'Picture-in-Picture' },
  { id: 'worship', label: 'Worship & Lyrics' },
  { id: 'preaching', label: 'Preaching Combos' },
  { id: 'service', label: 'Service & Timers' },
];

export type TemplateSlotRole =
  | 'camera'
  | 'camera2'
  | 'screen'
  | 'slideshow'
  | 'scripture'
  | 'lyrics'
  | 'notes'
  | 'presentation'
  | 'timer';

export interface TemplateSlot {
  key: string;
  label: string;
  role: TemplateSlotRole;
}

export interface TemplatePreviewZone {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
  shape?: 'rect' | 'ellipse';
  role: TemplateSlotRole | 'text' | 'graphic';
  slotKey?: string;
  label: string;
  sublabel?: string;
  variant?: 'full' | 'portrait' | 'pip' | 'lower-third' | 'ribbon' | 'card' | 'corner' | 'hero' | 'nameplate';
  sampleEyebrow?: string;
  sampleTitle?: string;
  sampleBody?: string;
  sampleRef?: string;
  sampleMeta?: string;
}

export interface SceneTemplate {
  id: string;
  name: string;
  category: SceneTemplateCategoryId;
  description: string;
  tags: readonly string[];
  background: string;
  backgroundGradient?: string | null;
  slots: readonly TemplateSlot[];
  zones: readonly TemplatePreviewZone[];
  buildLayers: (resolve: SlotResolver) => SceneLayer[];
}

export interface SlotBindingOption {
  value: string; // 'src:<sourceId>' | 'ch:<channelId>' | 'placeholder'
  label: string;
  group: 'Studio sources' | 'Lumen channels' | 'Placeholder';
  sourceId?: string;
  channelId?: string;
}

export type SlotBindings = Record<string, string>;

export interface SlotResolver {
  bind: (slotKey: string, fallbackName: string, patch: Partial<SceneLayer>, placeholderLabel?: string) => SceneLayer;
}

// Curated gradients copied from background-presets.ts so built-in template scenes
// pass ProductionSchema's isBackgroundGradient validator offline without media files.
const BG = {
  black: { color: '#101113', gradient: null },
  obsidian: {
    color: '#1c2026',
    gradient: 'linear-gradient(125deg, #111519 0%, #282d35 24%, #3b414a 25%, #212731 27%, #191e27 48%, #30343b 49%, #1c222a 51%, #141920 77%, #282d34 100%)',
  },
  midnight: { color: '#172438', gradient: 'linear-gradient(135deg, #182b45 0%, #0b111e 100%)' },
  nocturne: {
    color: '#151629',
    gradient: 'linear-gradient(115deg, #121c30 0%, #29213c 30%, #382743 46%, #201b30 65%, #0f1825 100%)',
  },
  aurora: {
    color: '#09221c',
    gradient: 'linear-gradient(35deg, #0c211e 0%, #234c40 22%, #376b58 38%, #17392f 54%, #0c211e 78%, #19332e 100%)',
  },
  editorial: {
    color: '#242820',
    gradient: 'linear-gradient(125deg, #30362a 0%, #252a22 34%, #20241e 34%, #171c18 100%)',
  },
  ember: {
    color: '#201c1a',
    gradient: 'linear-gradient(145deg, #73371f 0%, #4b2c21 24%, #241e1c 58%, #181717 100%)',
  },
  verdant: {
    color: '#123a2b',
    gradient: 'linear-gradient(125deg, #34442b 0%, #173c2c 22%, #123125 66%, #34422b 100%)',
  },
  slate: { color: '#161b22', gradient: null },
} as const;

function baseLayer(patch: Partial<SceneLayer>): SceneLayer {
  return {
    id: shortId('layer'),
    name: 'Layer',
    kind: 'shape',
    visible: true,
    locked: false,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    opacity: 1,
    fit: 'cover',
    text: '',
    color: '#ffffff',
    background: '#00000000',
    fontSize: 48,
    fontWeight: 500,
    align: 'center',
    radius: 0,
    ...patch,
  };
}

function scriptureSplitCardPatch(x: number, y: number, width: number, height: number, radius = 22): Partial<SceneLayer> {
  return {
    x,
    y,
    width,
    height,
    radius,
    fit: 'contain',
    channelStyle: 'overlay',
    background: '#131722',
    backgroundGradient: 'linear-gradient(135deg, #182b45 0%, #0b111e 100%)',
    fillOpacity: 0.9,
    verticalAlign: 'middle',
    textPadding: { top: 44, right: 48, bottom: 44, left: 48, linked: false },
    scripture: {
      layout: 'header',
      referenceFormat: 'full',
      referenceWidth: 24,
      gap: 20,
      body: { visible: true, fontFamily: 'georgia', fontSize: 46, fontWeight: 400, align: 'left', color: '#f5f6f8', italic: false, underline: false, textTransform: 'none', lineHeight: 1.32, letterSpacing: 0 },
      reference: { visible: true, fontFamily: 'system', fontSize: 32, fontWeight: 600, align: 'left', color: '#ffffff', italic: false, underline: false, textTransform: 'none', lineHeight: 1.2, letterSpacing: 0 },
      version: { visible: true, fontFamily: 'system', fontSize: 20, fontWeight: 600, align: 'left', color: '#ddfb73', italic: false, underline: false, textTransform: 'uppercase', lineHeight: 1.2, letterSpacing: 1.5 },
    },
  };
}

function scriptureHeroPatch(x: number, y: number, width: number, height: number): Partial<SceneLayer> {
  return {
    x,
    y,
    width,
    height,
    radius: 0,
    fit: 'contain',
    channelStyle: 'overlay',
    background: '#00000000',
    backgroundGradient: null,
    fillOpacity: 1,
    verticalAlign: 'middle',
    textPadding: { top: 48, right: 64, bottom: 48, left: 64, linked: false },
    scripture: {
      layout: 'header',
      referenceFormat: 'full',
      referenceWidth: 24,
      gap: 24,
      body: { visible: true, fontFamily: 'georgia', fontSize: 58, fontWeight: 400, align: 'center', color: '#f8fafc', italic: false, underline: false, textTransform: 'none', lineHeight: 1.3, letterSpacing: 0 },
      reference: { visible: true, fontFamily: 'system', fontSize: 34, fontWeight: 600, align: 'center', color: '#ffffff', italic: false, underline: false, textTransform: 'none', lineHeight: 1.2, letterSpacing: 0 },
      version: { visible: true, fontFamily: 'system', fontSize: 20, fontWeight: 600, align: 'center', color: '#ddfb73', italic: false, underline: false, textTransform: 'uppercase', lineHeight: 1.2, letterSpacing: 1.5 },
    },
  };
}

function notesOverlayCardPatch(x: number, y: number, width: number, height: number, radius = 20): Partial<SceneLayer> {
  return {
    x,
    y,
    width,
    height,
    radius,
    fit: 'contain',
    // Follow the Notes slide design, so Slide appearance in Notes shows here.
    // The scene styling below applies when the operator chooses Custom.
    channelStyle: 'slide',
    background: '#14181fe8',
    backgroundGradient: null,
    fillOpacity: 0.92,
    fontSize: 44,
    fontWeight: 500,
    align: 'left',
    verticalAlign: 'middle',
    color: '#f4f4f5',
    textPadding: { top: 36, right: 42, bottom: 36, left: 42, linked: false },
  };
}

function timerOverlayPatch(x: number, y: number, width: number, height: number, radius = 14): Partial<SceneLayer> {
  return {
    x,
    y,
    width,
    height,
    radius,
    fit: 'contain',
    channelStyle: 'overlay',
    timerUseChannelStyle: true,
    background: '#00000000',
    color: '#ffffff',
  };
}

export const SCENE_TEMPLATES: readonly SceneTemplate[] = [
  // ── 1. CAMERA & TEACHING ─────────────────────────────────────────────────
  {
    id: 'camera-full',
    name: 'Full-Screen Camera',
    category: 'camera',
    description: 'Clean edge-to-edge 16:9 camera. Ideal anchor for morphing into split and PiP scenes.',
    tags: ['camera', 'full', 'main', 'live', 'morph', 'speaker'],
    background: BG.black.color,
    backgroundGradient: BG.black.gradient,
    slots: [{ key: 'camera', label: 'Camera', role: 'camera' }],
    zones: [
      { id: 'cam', x: 0, y: 0, width: 100, height: 100, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: '16:9', variant: 'full' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Camera', { x: 0, y: 0, width: 100, height: 100, fit: 'cover', radius: 0 }, 'Camera · 16:9'),
    ],
  },
  {
    id: 'camera-scripture-lower',
    name: 'Camera + Scripture Lower Third',
    category: 'camera',
    description: 'Full-screen live camera with a Broadcast split Scripture bar across the bottom.',
    tags: ['camera', 'scripture', 'bible', 'lower third', 'bar', 'sermon'],
    background: BG.black.color,
    backgroundGradient: BG.black.gradient,
    slots: [
      { key: 'camera', label: 'Camera', role: 'camera' },
      { key: 'scripture', label: 'Scripture', role: 'scripture' },
    ],
    zones: [
      { id: 'cam', x: 0, y: 0, width: 100, height: 100, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: 'Full', variant: 'full' },
      { id: 'scr', x: 0, y: 76, width: 100, height: 24, role: 'scripture', slotKey: 'scripture', label: 'Scripture', sublabel: 'Lower third', variant: 'lower-third', sampleRef: 'John 3:16', sampleMeta: 'KJV', sampleBody: 'For God so loved the world, that he gave his only begotten Son…' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Camera', { x: 0, y: 0, width: 100, height: 100, fit: 'cover', radius: 0 }, 'Camera · Full'),
      r.bind('scripture', 'Scripture', { ...scripturePreset('broadcast'), fit: 'contain' }, 'Scripture · Lower third'),
    ],
  },
  {
    id: 'camera-nameplate',
    name: 'Camera + Speaker Nameplate',
    category: 'camera',
    description: 'Full-screen camera with a frosted lower-left speaker name and message title card.',
    tags: ['camera', 'nameplate', 'lower third', 'speaker', 'preacher', 'title'],
    background: BG.black.color,
    backgroundGradient: BG.black.gradient,
    slots: [{ key: 'camera', label: 'Camera', role: 'camera' }],
    zones: [
      { id: 'cam', x: 0, y: 0, width: 100, height: 100, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: 'Full', variant: 'full' },
      { id: 'card', x: 4, y: 75, width: 38, height: 18, radius: 16, role: 'text', label: 'Speaker Nameplate', variant: 'nameplate', sampleTitle: 'Pastor David Brooks', sampleMeta: 'Walking in Steadfast Hope' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Camera', { x: 0, y: 0, width: 100, height: 100, fit: 'cover', radius: 0 }, 'Camera · Full'),
      baseLayer({ name: 'Nameplate card', kind: 'shape', x: 4, y: 75, width: 38, height: 18, background: '#11161fe8', radius: 16 }),
      baseLayer({ name: 'Accent bar', kind: 'shape', x: 5.5, y: 78.5, width: 1, height: 11, background: '#ddfb73', radius: 4, crop: { top: 0, right: 60, bottom: 0, left: 0, shape: 'rect' } }),
      baseLayer({ name: 'Speaker name', kind: 'text', x: 7.2, y: 77.5, width: 33, height: 7.5, text: 'Speaker Name', fontSize: 42, fontWeight: 600, color: '#ffffff', align: 'left', verticalAlign: 'middle' }),
      baseLayer({ name: 'Message title', kind: 'text', x: 7.2, y: 85, width: 33, height: 5.5, text: 'Message Title', fontSize: 24, fontWeight: 400, color: '#c4cdd8', align: 'left', verticalAlign: 'middle' }),
    ],
  },
  {
    id: 'camera-notes-strip',
    name: 'Camera + Notes Strip',
    category: 'camera',
    description: 'Full-screen camera with live sermon Notes docked neatly along the bottom.',
    tags: ['camera', 'notes', 'sermon', 'points', 'lower third'],
    background: BG.black.color,
    backgroundGradient: BG.black.gradient,
    slots: [
      { key: 'camera', label: 'Camera', role: 'camera' },
      { key: 'notes', label: 'Notes', role: 'notes' },
    ],
    zones: [
      { id: 'cam', x: 0, y: 0, width: 100, height: 100, role: 'camera', slotKey: 'camera', label: 'Camera', variant: 'full' },
      { id: 'notes', x: 4, y: 72, width: 92, height: 22, radius: 16, role: 'notes', slotKey: 'notes', label: 'Notes', sublabel: 'Bottom strip', variant: 'lower-third', sampleTitle: '1. Grace meets us where we are', sampleBody: 'Every step of obedience opens room for renewal.' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Camera', { x: 0, y: 0, width: 100, height: 100, fit: 'cover', radius: 0 }, 'Camera · Full'),
      r.bind('notes', 'Notes', notesOverlayCardPatch(4, 72, 92, 22, 16), 'Notes · Bottom strip'),
    ],
  },
  {
    id: 'camera-corner-timer',
    name: 'Camera + Corner Timer',
    category: 'camera',
    description: 'Full-screen camera with a compact frosted countdown/clock pill in the top-right corner.',
    tags: ['camera', 'timer', 'countdown', 'clock', 'corner', 'badge'],
    background: BG.black.color,
    backgroundGradient: BG.black.gradient,
    slots: [
      { key: 'camera', label: 'Camera', role: 'camera' },
      { key: 'timer', label: 'Timer', role: 'timer' },
    ],
    zones: [
      { id: 'cam', x: 0, y: 0, width: 100, height: 100, role: 'camera', slotKey: 'camera', label: 'Camera', variant: 'full' },
      { id: 'timer', x: 78, y: 5, width: 18, height: 11, radius: 14, role: 'timer', slotKey: 'timer', label: 'Timer', variant: 'corner', sampleTitle: '04:59' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Camera', { x: 0, y: 0, width: 100, height: 100, fit: 'cover', radius: 0 }, 'Camera · Full'),
      baseLayer({ name: 'Timer backdrop', kind: 'shape', x: 78, y: 5, width: 18, height: 11, background: '#10141ce0', radius: 14 }),
      r.bind('timer', 'Timer', timerOverlayPatch(79, 6, 16, 9, 10), 'Timer · Corner'),
    ],
  },

  // ── 2. SPLIT & SIDE-BY-SIDE ──────────────────────────────────────────────
  {
    id: 'split-camera-scripture',
    name: 'Camera Portrait + Scripture',
    category: 'split',
    description: 'Masked 4:5 portrait camera on the left with large, readable Scripture on the right.',
    tags: ['split', 'portrait', 'camera', 'scripture', 'bible', 'side by side', 'morph'],
    background: BG.obsidian.color,
    backgroundGradient: BG.obsidian.gradient,
    slots: [
      { key: 'camera', label: 'Camera', role: 'camera' },
      { key: 'scripture', label: 'Scripture', role: 'scripture' },
    ],
    zones: [
      { id: 'cam', x: 3.5, y: 7, width: 41, height: 86, radius: 22, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: 'Portrait', variant: 'portrait' },
      { id: 'scr', x: 47.5, y: 7, width: 49, height: 86, radius: 22, role: 'scripture', slotKey: 'scripture', label: 'Scripture', sublabel: 'Right panel', variant: 'card', sampleMeta: 'KJV', sampleRef: 'Psalm 23:1–3', sampleBody: 'The Lord is my shepherd; I shall not want. He maketh me to lie down in green pastures.' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Camera', { x: 3.5, y: 7, width: 41, height: 86, fit: 'cover', radius: 22 }, 'Camera · Portrait'),
      r.bind('scripture', 'Scripture', scriptureSplitCardPatch(47.5, 7, 49, 86, 22), 'Scripture · Right'),
    ],
  },
  {
    id: 'split-scripture-camera',
    name: 'Scripture + Camera Portrait',
    category: 'split',
    description: 'Mirrored split with Scripture on the left and a masked portrait camera on the right.',
    tags: ['split', 'portrait', 'scripture', 'camera', 'right', 'mirrored'],
    background: BG.obsidian.color,
    backgroundGradient: BG.obsidian.gradient,
    slots: [
      { key: 'scripture', label: 'Scripture', role: 'scripture' },
      { key: 'camera', label: 'Camera', role: 'camera' },
    ],
    zones: [
      { id: 'scr', x: 3.5, y: 7, width: 49, height: 86, radius: 22, role: 'scripture', slotKey: 'scripture', label: 'Scripture', sublabel: 'Left panel', variant: 'card', sampleMeta: 'NIV', sampleRef: 'Isaiah 40:31', sampleBody: 'Those who hope in the Lord will renew their strength.' },
      { id: 'cam', x: 55.5, y: 7, width: 41, height: 86, radius: 22, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: 'Portrait', variant: 'portrait' },
    ],
    buildLayers: r => [
      r.bind('scripture', 'Scripture', scriptureSplitCardPatch(3.5, 7, 49, 86, 22), 'Scripture · Left'),
      r.bind('camera', 'Camera', { x: 55.5, y: 7, width: 41, height: 86, fit: 'cover', radius: 22 }, 'Camera · Portrait'),
    ],
  },
  {
    id: 'split-camera-notes',
    name: 'Camera Portrait + Sermon Notes',
    category: 'split',
    description: 'Masked portrait camera on the left paired with live Sermon Notes on the right.',
    tags: ['split', 'portrait', 'camera', 'notes', 'sermon', 'teaching'],
    background: BG.editorial.color,
    backgroundGradient: BG.editorial.gradient,
    slots: [
      { key: 'camera', label: 'Camera', role: 'camera' },
      { key: 'notes', label: 'Notes', role: 'notes' },
    ],
    zones: [
      { id: 'cam', x: 3.5, y: 7, width: 39, height: 86, radius: 22, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: 'Portrait', variant: 'portrait' },
      { id: 'notes', x: 45.5, y: 7, width: 51, height: 86, radius: 22, role: 'notes', slotKey: 'notes', label: 'Notes', sublabel: 'Right panel', variant: 'card', sampleTitle: 'Built to Endure', sampleBody: '• Anchor your week in Scripture\n• Walk together in community\n• Serve with quiet courage' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Camera', { x: 3.5, y: 7, width: 39, height: 86, fit: 'cover', radius: 22 }, 'Camera · Portrait'),
      r.bind('notes', 'Notes', notesOverlayCardPatch(45.5, 7, 51, 86, 22), 'Notes · Right'),
    ],
  },
  {
    id: 'split-camera-presentation',
    name: 'Camera + Presentation Split',
    category: 'split',
    description: 'Masked speaker camera on the left beside a clean 16:9 Presentation slide deck.',
    tags: ['split', 'camera', 'presentation', 'slides', 'teaching', 'announcements'],
    background: BG.obsidian.color,
    backgroundGradient: BG.obsidian.gradient,
    slots: [
      { key: 'camera', label: 'Camera', role: 'camera' },
      { key: 'presentation', label: 'Presentation', role: 'presentation' },
    ],
    zones: [
      { id: 'cam', x: 3, y: 12, width: 31, height: 76, radius: 20, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: 'Portrait', variant: 'portrait' },
      { id: 'pres', x: 36.5, y: 16, width: 60.5, height: 68, radius: 16, role: 'presentation', slotKey: 'presentation', label: 'Presentation', sublabel: '16:9 slides', variant: 'card', sampleEyebrow: 'THIS WEEK', sampleTitle: 'Community Groups', sampleBody: 'Join a midweek group near you starting Wednesday at 7 PM.' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Camera', { x: 3, y: 12, width: 31, height: 76, fit: 'cover', radius: 20 }, 'Camera · Portrait'),
      r.bind('presentation', 'Presentation', { x: 36.5, y: 16, width: 60.5, height: 68, fit: 'contain', radius: 16, channelStyle: 'slide' }, 'Presentation · 16:9'),
    ],
  },
  {
    id: 'split-dual-camera',
    name: 'Dual Camera Split (50 / 50)',
    category: 'split',
    description: 'Two cameras masked side-by-side for interviews, panels, or sign-language interpretation.',
    tags: ['dual', 'two cameras', 'split', 'interview', 'panel', 'interpreter'],
    background: BG.obsidian.color,
    backgroundGradient: BG.obsidian.gradient,
    slots: [
      { key: 'camera', label: 'Left camera', role: 'camera' },
      { key: 'camera2', label: 'Right camera', role: 'camera2' },
    ],
    zones: [
      { id: 'cam1', x: 3, y: 8, width: 45.5, height: 84, radius: 20, role: 'camera', slotKey: 'camera', label: 'Camera A', sublabel: 'Left', variant: 'portrait' },
      { id: 'cam2', x: 51.5, y: 8, width: 45.5, height: 84, radius: 20, role: 'camera2', slotKey: 'camera2', label: 'Camera B', sublabel: 'Right', variant: 'portrait' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Left camera', { x: 3, y: 8, width: 45.5, height: 84, fit: 'cover', radius: 20 }, 'Camera A · Left'),
      r.bind('camera2', 'Right camera', { x: 51.5, y: 8, width: 45.5, height: 84, fit: 'cover', radius: 20 }, 'Camera B · Right'),
    ],
  },

  // ── 3. PICTURE-IN-PICTURE (PiP) ──────────────────────────────────────────
  {
    id: 'pip-presentation-camera',
    name: 'Presentation + Camera PiP',
    category: 'pip',
    description: 'Large Presentation view with a rounded speaker camera card in the bottom-right corner.',
    tags: ['pip', 'presentation', 'slides', 'camera', 'corner', 'picture in picture'],
    background: BG.slate.color,
    backgroundGradient: BG.slate.gradient,
    slots: [
      { key: 'presentation', label: 'Presentation', role: 'presentation' },
      { key: 'camera', label: 'Camera PiP', role: 'camera' },
    ],
    zones: [
      { id: 'pres', x: 2.5, y: 4.5, width: 95, height: 91, radius: 14, role: 'presentation', slotKey: 'presentation', label: 'Presentation', sublabel: 'Main', variant: 'full', sampleEyebrow: 'SERMON SLIDES', sampleTitle: 'Faith in Action', sampleBody: 'Slide content fills the canvas with the speaker tucked neatly in view.' },
      { id: 'cam', x: 69, y: 63, width: 26, height: 29, radius: 18, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: 'PiP', variant: 'pip' },
    ],
    buildLayers: r => [
      r.bind('presentation', 'Presentation', { x: 2.5, y: 4.5, width: 95, height: 91, fit: 'contain', radius: 14, channelStyle: 'slide' }, 'Presentation · Main'),
      r.bind('camera', 'Camera PiP', { x: 69, y: 63, width: 26, height: 29, fit: 'cover', radius: 18 }, 'Camera · PiP'),
    ],
  },
  {
    id: 'pip-presentation-oval',
    name: 'Presentation + Oval Speaker PiP',
    category: 'pip',
    description: 'Full Presentation slide paired with a circular/oval masked camera bubble in the corner.',
    tags: ['pip', 'oval', 'circle', 'mask', 'presentation', 'camera', 'bubble'],
    background: BG.slate.color,
    backgroundGradient: BG.slate.gradient,
    slots: [
      { key: 'presentation', label: 'Presentation', role: 'presentation' },
      { key: 'camera', label: 'Speaker camera', role: 'camera' },
    ],
    zones: [
      { id: 'pres', x: 2.5, y: 4.5, width: 95, height: 91, radius: 14, role: 'presentation', slotKey: 'presentation', label: 'Presentation', sublabel: 'Main', variant: 'full', sampleEyebrow: 'ANNOUNCEMENTS', sampleTitle: 'Youth Night · Friday', sampleBody: 'Doors open at 6:30 PM in the main hall.' },
      { id: 'cam', x: 75, y: 57, width: 20, height: 35.5, shape: 'ellipse', role: 'camera', slotKey: 'camera', label: 'Speaker', sublabel: 'Oval', variant: 'pip' },
    ],
    buildLayers: r => [
      r.bind('presentation', 'Presentation', { x: 2.5, y: 4.5, width: 95, height: 91, fit: 'contain', radius: 14, channelStyle: 'slide' }, 'Presentation · Main'),
      r.bind('camera', 'Speaker PiP', {
        x: 75, y: 57, width: 20, height: 35.5, fit: 'cover', radius: 0,
        crop: { top: 0, right: 0, bottom: 0, left: 0, shape: 'ellipse' },
      }, 'Camera · Oval'),
    ],
  },
  {
    id: 'pip-screen-camera',
    name: 'Screen Share + Speaker PiP',
    category: 'pip',
    description: 'Shared app window or slides as the main view with a compact speaker camera in the corner.',
    tags: ['screen', 'share', 'pip', 'camera', 'demo', 'slides'],
    background: BG.obsidian.color,
    backgroundGradient: BG.obsidian.gradient,
    slots: [
      { key: 'screen', label: 'Screen share', role: 'screen' },
      { key: 'camera', label: 'Speaker camera', role: 'camera' },
    ],
    zones: [
      { id: 'scr', x: 2.5, y: 4.5, width: 95, height: 91, radius: 14, role: 'screen', slotKey: 'screen', label: 'Screen Share', sublabel: 'Main', variant: 'full' },
      { id: 'cam', x: 71, y: 65, width: 24.5, height: 27, radius: 16, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: 'PiP', variant: 'pip' },
    ],
    buildLayers: r => [
      r.bind('screen', 'Screen share', { x: 2.5, y: 4.5, width: 95, height: 91, fit: 'contain', radius: 14 }, 'Screen Share · Main'),
      r.bind('camera', 'Speaker PiP', { x: 71, y: 65, width: 24.5, height: 27, fit: 'cover', radius: 16 }, 'Camera · PiP'),
    ],
  },
  {
    id: 'pip-scripture-camera',
    name: 'Scripture Focus + Speaker PiP',
    category: 'pip',
    description: 'Generous Scripture reading area paired with a compact portrait speaker card on the right.',
    tags: ['pip', 'scripture', 'camera', 'bible', 'preaching'],
    background: BG.nocturne.color,
    backgroundGradient: BG.nocturne.gradient,
    slots: [
      { key: 'scripture', label: 'Scripture', role: 'scripture' },
      { key: 'camera', label: 'Speaker camera', role: 'camera' },
    ],
    zones: [
      { id: 'scr', x: 4, y: 9, width: 66, height: 82, radius: 20, role: 'scripture', slotKey: 'scripture', label: 'Scripture', sublabel: 'Wide focus', variant: 'card', sampleMeta: 'ESV', sampleRef: 'Romans 8:28', sampleBody: 'And we know that for those who love God all things work together for good.' },
      { id: 'cam', x: 73, y: 38, width: 23, height: 53, radius: 20, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: 'PiP', variant: 'portrait' },
    ],
    buildLayers: r => [
      r.bind('scripture', 'Scripture', {
        ...scriptureSplitCardPatch(4, 9, 66, 82, 20),
        background: '#00000000',
        backgroundGradient: null,
        fillOpacity: 1,
      }, 'Scripture · Wide'),
      r.bind('camera', 'Speaker PiP', { x: 73, y: 38, width: 23, height: 53, fit: 'cover', radius: 20 }, 'Camera · PiP'),
    ],
  },

  // ── 4. WORSHIP & LYRICS ──────────────────────────────────────────────────
  {
    id: 'worship-camera-clean',
    name: 'Camera + Worship Lyrics',
    category: 'worship',
    description: 'Full-screen worship camera with crisp, centered lower-third lyrics.',
    tags: ['worship', 'lyrics', 'songs', 'camera', 'lower third', 'singing'],
    background: BG.black.color,
    backgroundGradient: BG.black.gradient,
    slots: [
      { key: 'camera', label: 'Worship camera', role: 'camera' },
      { key: 'lyrics', label: 'Lyrics', role: 'lyrics' },
    ],
    zones: [
      { id: 'cam', x: 0, y: 0, width: 100, height: 100, role: 'camera', slotKey: 'camera', label: 'Camera', variant: 'full' },
      { id: 'lyr', x: 5, y: 74, width: 90, height: 20, role: 'lyrics', slotKey: 'lyrics', label: 'Lyrics', sublabel: 'Clean overlay', variant: 'lower-third', sampleBody: 'Let every voice rise together\nLet every heart sing as one' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Worship camera', { x: 0, y: 0, width: 100, height: 100, fit: 'cover', radius: 0 }, 'Worship Camera'),
      r.bind('lyrics', 'Lyrics', {
        ...lyricsPreset('clean'),
        fit: 'contain',
        textShadow: { color: '#000000cc', blur: 16, offsetX: 0, offsetY: 3 },
      }, 'Lyrics · Clean'),
    ],
  },
  {
    id: 'worship-camera-ribbon',
    name: 'Camera + Glass Ribbon Lyrics',
    category: 'worship',
    description: 'Full-screen camera with a translucent gradient ribbon showing song title and lyrics.',
    tags: ['worship', 'lyrics', 'ribbon', 'glass', 'camera', 'title'],
    background: BG.black.color,
    backgroundGradient: BG.black.gradient,
    slots: [
      { key: 'camera', label: 'Worship camera', role: 'camera' },
      { key: 'lyrics', label: 'Lyrics', role: 'lyrics' },
    ],
    zones: [
      { id: 'cam', x: 0, y: 0, width: 100, height: 100, role: 'camera', slotKey: 'camera', label: 'Camera', variant: 'full' },
      { id: 'lyr', x: 5, y: 69, width: 90, height: 25, radius: 18, role: 'lyrics', slotKey: 'lyrics', label: 'Lyrics', sublabel: 'Glass ribbon', variant: 'ribbon', sampleMeta: 'Together in This Place', sampleBody: 'Let every voice rise together\nLet every heart sing as one' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Worship camera', { x: 0, y: 0, width: 100, height: 100, fit: 'cover', radius: 0 }, 'Worship Camera'),
      r.bind('lyrics', 'Lyrics', { ...lyricsPreset('ribbon'), fit: 'contain' }, 'Lyrics · Ribbon'),
    ],
  },
  {
    id: 'worship-fullscreen',
    name: 'Full-Screen Worship Lyrics',
    category: 'worship',
    description: 'Curated Aurora gradient backdrop with large centered lyrics for the whole room.',
    tags: ['worship', 'lyrics', 'full screen', 'songs', 'gradient'],
    background: BG.aurora.color,
    backgroundGradient: BG.aurora.gradient,
    slots: [{ key: 'lyrics', label: 'Lyrics', role: 'lyrics' }],
    zones: [
      { id: 'lyr', x: 8, y: 12, width: 84, height: 76, role: 'lyrics', slotKey: 'lyrics', label: 'Lyrics', sublabel: 'Full screen', variant: 'hero', sampleBody: 'Holy, holy, holy\nLord God Almighty' },
    ],
    buildLayers: r => [
      r.bind('lyrics', 'Lyrics', {
        ...lyricsPreset('fullscreen'),
        background: '#00000000',
        backgroundGradient: null,
        fit: 'contain',
      }, 'Lyrics · Full screen'),
    ],
  },
  {
    id: 'worship-split',
    name: 'Split Worship (Camera + Lyrics)',
    category: 'worship',
    description: 'Masked worship-band camera on the left paired with a dedicated multi-line lyrics column.',
    tags: ['worship', 'lyrics', 'split', 'camera', 'band', 'portrait'],
    background: BG.nocturne.color,
    backgroundGradient: BG.nocturne.gradient,
    slots: [
      { key: 'camera', label: 'Worship camera', role: 'camera' },
      { key: 'lyrics', label: 'Lyrics', role: 'lyrics' },
    ],
    zones: [
      { id: 'cam', x: 3.5, y: 7, width: 43, height: 86, radius: 22, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: 'Band portrait', variant: 'portrait' },
      { id: 'lyr', x: 49.5, y: 7, width: 47, height: 86, radius: 22, role: 'lyrics', slotKey: 'lyrics', label: 'Lyrics', sublabel: 'Right column', variant: 'card', sampleMeta: 'CHORUS', sampleBody: 'You are faithful in every season\nYour light shines on forever' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Worship camera', { x: 3.5, y: 7, width: 43, height: 86, fit: 'cover', radius: 22 }, 'Worship Camera'),
      r.bind('lyrics', 'Lyrics', {
        ...lyricsPreset('ribbon'),
        x: 49.5, y: 7, width: 47, height: 86, radius: 22, fit: 'contain',
        background: '#141724d8',
        backgroundGradient: null,
        textPadding: { top: 44, right: 44, bottom: 44, left: 44, linked: false },
      }, 'Lyrics · Split'),
    ],
  },

  // ── 5. PREACHING COMBOS ──────────────────────────────────────────────────
  {
    id: 'preaching-scripture-full',
    name: 'Full-Screen Scripture',
    category: 'preaching',
    description: 'Editorial dark backdrop with centered, high-contrast verse text, reference, and version.',
    tags: ['scripture', 'bible', 'full screen', 'reading', 'editorial'],
    background: BG.midnight.color,
    backgroundGradient: BG.midnight.gradient,
    slots: [{ key: 'scripture', label: 'Scripture', role: 'scripture' }],
    zones: [
      { id: 'scr', x: 8, y: 12, width: 84, height: 76, role: 'scripture', slotKey: 'scripture', label: 'Scripture', sublabel: 'Full screen', variant: 'hero', sampleMeta: 'KJV', sampleRef: 'Matthew 5:14', sampleBody: 'Ye are the light of the world. A city that is set on an hill cannot be hid.' },
    ],
    buildLayers: r => [
      r.bind('scripture', 'Scripture', scriptureHeroPatch(8, 12, 84, 76), 'Scripture · Full'),
    ],
  },
  {
    id: 'preaching-notes-full',
    name: 'Full-Screen Sermon Notes',
    category: 'preaching',
    description: 'Clean full-canvas Notes presentation layout using your saved Notes slide styling.',
    tags: ['notes', 'sermon', 'full screen', 'slides'],
    background: BG.black.color,
    backgroundGradient: BG.black.gradient,
    slots: [{ key: 'notes', label: 'Notes', role: 'notes' }],
    zones: [
      { id: 'notes', x: 0, y: 0, width: 100, height: 100, role: 'notes', slotKey: 'notes', label: 'Notes', sublabel: 'Full slide', variant: 'hero', sampleTitle: 'Walking in Steadfast Hope', sampleBody: 'Key sermon notes appear full-screen with your saved design.' },
    ],
    buildLayers: r => [
      r.bind('notes', 'Notes', { x: 0, y: 0, width: 100, height: 100, fit: 'contain', radius: 0, channelStyle: 'slide', background: '#11151be6', fontSize: 54, align: 'left' }, 'Notes · Full'),
    ],
  },
  {
    id: 'preaching-trio',
    name: 'Teaching Trio (Camera + Scripture + Timer)',
    category: 'preaching',
    description: 'Portrait camera on the left, live Scripture on the right, and a subtle timer badge above the camera.',
    tags: ['trio', 'camera', 'scripture', 'timer', 'combo', 'preaching', 'split'],
    background: BG.obsidian.color,
    backgroundGradient: BG.obsidian.gradient,
    slots: [
      { key: 'camera', label: 'Camera', role: 'camera' },
      { key: 'scripture', label: 'Scripture', role: 'scripture' },
      { key: 'timer', label: 'Timer', role: 'timer' },
    ],
    zones: [
      { id: 'timer', x: 3.5, y: 6, width: 38, height: 11, radius: 14, role: 'timer', slotKey: 'timer', label: 'Timer', variant: 'corner', sampleTitle: '18:45' },
      { id: 'cam', x: 3.5, y: 19.5, width: 38, height: 74.5, radius: 20, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: 'Portrait', variant: 'portrait' },
      { id: 'scr', x: 44.5, y: 6, width: 52, height: 88, radius: 22, role: 'scripture', slotKey: 'scripture', label: 'Scripture', sublabel: 'Main panel', variant: 'card', sampleMeta: 'NIV', sampleRef: 'Philippians 4:6–7', sampleBody: 'Do not be anxious about anything, but in every situation present your requests to God.' },
    ],
    buildLayers: r => [
      baseLayer({ name: 'Timer card', kind: 'shape', x: 3.5, y: 6, width: 38, height: 11, background: '#141922e6', radius: 14 }),
      r.bind('timer', 'Timer', timerOverlayPatch(5, 7, 35, 9, 10), 'Timer'),
      r.bind('camera', 'Camera', { x: 3.5, y: 19.5, width: 38, height: 74.5, fit: 'cover', radius: 20 }, 'Camera · Portrait'),
      r.bind('scripture', 'Scripture', scriptureSplitCardPatch(44.5, 6, 52, 88, 22), 'Scripture'),
    ],
  },
  {
    id: 'preaching-notes-scripture-stack',
    name: 'Camera + Notes & Scripture Stack',
    category: 'preaching',
    description: 'Portrait speaker camera on the left with Sermon Notes stacked over a Scripture card on the right.',
    tags: ['camera', 'notes', 'scripture', 'stack', 'combo', 'preaching', 'split'],
    background: BG.obsidian.color,
    backgroundGradient: BG.obsidian.gradient,
    slots: [
      { key: 'camera', label: 'Camera', role: 'camera' },
      { key: 'notes', label: 'Notes', role: 'notes' },
      { key: 'scripture', label: 'Scripture', role: 'scripture' },
    ],
    zones: [
      { id: 'cam', x: 3.5, y: 7, width: 39, height: 86, radius: 22, role: 'camera', slotKey: 'camera', label: 'Camera', sublabel: 'Portrait', variant: 'portrait' },
      { id: 'notes', x: 45.5, y: 7, width: 51, height: 43, radius: 20, role: 'notes', slotKey: 'notes', label: 'Notes', sublabel: 'Top right', variant: 'card', sampleTitle: 'Point 2 · Steadfast Trust', sampleBody: 'God’s promises hold steady even when circumstances shift.' },
      { id: 'scr', x: 45.5, y: 53, width: 51, height: 40, radius: 20, role: 'scripture', slotKey: 'scripture', label: 'Scripture', sublabel: 'Bottom right', variant: 'card', sampleMeta: 'KJV', sampleRef: 'Proverbs 3:5', sampleBody: 'Trust in the Lord with all thine heart.' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Camera', { x: 3.5, y: 7, width: 39, height: 86, fit: 'cover', radius: 22 }, 'Camera · Portrait'),
      r.bind('notes', 'Notes', notesOverlayCardPatch(45.5, 7, 51, 43, 20), 'Notes'),
      r.bind('scripture', 'Scripture', {
        ...scriptureSplitCardPatch(45.5, 53, 51, 40, 20),
        textPadding: { top: 28, right: 36, bottom: 28, left: 36, linked: false },
      }, 'Scripture'),
    ],
  },

  // ── 6. SERVICE, TIMERS & TITLES ──────────────────────────────────────────
  {
    id: 'service-countdown',
    name: 'Pre-Service Countdown',
    category: 'service',
    description: 'Warm Ember backdrop with a welcome header, centered countdown timer, and subtitle.',
    tags: ['timer', 'countdown', 'pre-service', 'welcome', 'start'],
    background: BG.ember.color,
    backgroundGradient: BG.ember.gradient,
    slots: [{ key: 'timer', label: 'Countdown timer', role: 'timer' }],
    zones: [
      { id: 'hdr', x: 16, y: 20, width: 68, height: 10, role: 'text', label: 'Welcome Label', variant: 'hero', sampleEyebrow: 'SERVICE BEGINS SOON' },
      { id: 'timer', x: 18, y: 34, width: 64, height: 32, role: 'timer', slotKey: 'timer', label: 'Countdown Timer', variant: 'hero', sampleTitle: '05:00' },
      { id: 'sub', x: 18, y: 70, width: 64, height: 10, role: 'text', label: 'Subtitle', variant: 'hero', sampleMeta: 'We’re glad you’re here today.' },
    ],
    buildLayers: r => [
      baseLayer({ name: 'Welcome eyebrow', kind: 'text', x: 16, y: 20, width: 68, height: 8, text: 'SERVICE BEGINS SOON', fontSize: 26, fontWeight: 600, color: '#e9d7c5', align: 'center', letterSpacing: 3 }),
      r.bind('timer', 'Countdown timer', timerOverlayPatch(18, 32, 64, 34, 0), 'Countdown Timer'),
      baseLayer({ name: 'Welcome line', kind: 'text', x: 18, y: 70, width: 64, height: 8, text: 'We’re glad you’re here today.', fontSize: 32, fontWeight: 400, color: '#d8ccc0', align: 'center' }),
    ],
  },
  {
    id: 'service-camera-countdown',
    name: 'Camera + Countdown Overlay',
    category: 'service',
    description: 'Live auditorium camera feed with a floating frosted countdown card.',
    tags: ['camera', 'timer', 'countdown', 'pre-service', 'live', 'overlay'],
    background: BG.black.color,
    backgroundGradient: BG.black.gradient,
    slots: [
      { key: 'camera', label: 'Room camera', role: 'camera' },
      { key: 'timer', label: 'Countdown timer', role: 'timer' },
    ],
    zones: [
      { id: 'cam', x: 0, y: 0, width: 100, height: 100, role: 'camera', slotKey: 'camera', label: 'Camera', variant: 'full' },
      { id: 'timer', x: 24, y: 60, width: 52, height: 30, radius: 22, role: 'timer', slotKey: 'timer', label: 'Countdown Card', variant: 'card', sampleEyebrow: 'STARTING SOON', sampleTitle: '04:30' },
    ],
    buildLayers: r => [
      r.bind('camera', 'Room camera', { x: 0, y: 0, width: 100, height: 100, fit: 'cover', radius: 0 }, 'Room Camera'),
      baseLayer({ name: 'Countdown card', kind: 'shape', x: 24, y: 60, width: 52, height: 30, background: '#0e131ce0', radius: 22 }),
      baseLayer({ name: 'Countdown heading', kind: 'text', x: 27, y: 63, width: 46, height: 6, text: 'SERVICE STARTS IN', fontSize: 22, fontWeight: 600, color: '#ddfb73', align: 'center', letterSpacing: 2.5 }),
      r.bind('timer', 'Countdown timer', timerOverlayPatch(27, 70, 46, 17, 0), 'Countdown Timer'),
    ],
  },
  {
    id: 'service-countdown-announcements',
    name: 'Countdown + Announcements Split',
    category: 'service',
    description: 'Countdown card on the left alongside a 16:9 announcements Presentation slide on the right.',
    tags: ['timer', 'countdown', 'announcements', 'presentation', 'split', 'pre-service'],
    background: BG.midnight.color,
    backgroundGradient: BG.midnight.gradient,
    slots: [
      { key: 'timer', label: 'Countdown timer', role: 'timer' },
      { key: 'presentation', label: 'Announcements', role: 'presentation' },
    ],
    zones: [
      { id: 'timer', x: 3.5, y: 8, width: 35, height: 84, radius: 22, role: 'timer', slotKey: 'timer', label: 'Countdown', sublabel: 'Left card', variant: 'card', sampleEyebrow: 'WELCOME HOME', sampleTitle: '05:00' },
      { id: 'pres', x: 41.5, y: 15, width: 55, height: 70, radius: 18, role: 'presentation', slotKey: 'presentation', label: 'Announcements', sublabel: '16:9 slides', variant: 'card', sampleEyebrow: 'UPCOMING', sampleTitle: 'Sunday Fellowship', sampleBody: 'Stay after service for coffee in the courtyard.' },
    ],
    buildLayers: r => [
      baseLayer({ name: 'Countdown panel', kind: 'shape', x: 3.5, y: 8, width: 35, height: 84, background: '#0e1726d8', radius: 22 }),
      baseLayer({ name: 'Welcome label', kind: 'text', x: 6, y: 26, width: 30, height: 7, text: 'WELCOME HOME', fontSize: 24, fontWeight: 600, color: '#ddfb73', align: 'center', letterSpacing: 2 }),
      r.bind('timer', 'Countdown timer', timerOverlayPatch(6, 38, 30, 22, 0), 'Countdown Timer'),
      baseLayer({ name: 'Service cue', kind: 'text', x: 6, y: 64, width: 30, height: 8, text: 'Service starts shortly', fontSize: 24, fontWeight: 400, color: '#c4d0df', align: 'center' }),
      r.bind('presentation', 'Announcements', { x: 41.5, y: 15, width: 55, height: 70, fit: 'contain', radius: 18, channelStyle: 'slide' }, 'Announcements'),
    ],
  },
  {
    id: 'service-idle-slideshow',
    name: 'Idle Image Slideshow',
    category: 'service',
    description: 'Full-bleed dynamic Apple Grow photo reel with optional Netflix captions — no timer.',
    tags: ['slideshow', 'idle', 'netflix', 'apple', 'photos', 'pre-service', 'welcome', 'gallery'],
    background: BG.black.color,
    backgroundGradient: BG.black.gradient,
    slots: [
      { key: 'slideshow', label: 'Image slideshow', role: 'slideshow' },
    ],
    zones: [
      { id: 'reel', x: 0, y: 0, width: 100, height: 100, role: 'slideshow', slotKey: 'slideshow', label: 'Image Slideshow', sublabel: 'Apple Grow · Captions', variant: 'full', sampleEyebrow: 'WELCOME HOME', sampleTitle: 'Sunday Worship Service', sampleMeta: 'Coffee & fellowship open in the foyer' },
    ],
    buildLayers: r => [
      r.bind('slideshow', 'Image slideshow', { x: 0, y: 0, width: 100, height: 100, fit: 'cover', radius: 0 }, 'Image Slideshow'),
    ],
  },
  {
    id: 'service-preservice-idle-timer',
    name: 'Pre-Service Idle + Countdown',
    category: 'service',
    description: 'Netflix-style slow-growing slideshow with bottom-left caption space and a frosted corner countdown.',
    tags: ['slideshow', 'timer', 'countdown', 'netflix', 'apple', 'idle', 'pre-service'],
    background: BG.black.color,
    backgroundGradient: BG.black.gradient,
    slots: [
      { key: 'slideshow', label: 'Image slideshow', role: 'slideshow' },
      { key: 'timer', label: 'Countdown timer', role: 'timer' },
    ],
    zones: [
      { id: 'reel', x: 0, y: 0, width: 100, height: 100, role: 'slideshow', slotKey: 'slideshow', label: 'Image Slideshow', sublabel: 'Apple Grow backdrop', variant: 'full', sampleEyebrow: 'UPCOMING', sampleTitle: 'Youth Night · Friday', sampleMeta: 'Doors open 6:30 PM' },
      { id: 'timer', x: 73, y: 76, width: 23, height: 17, radius: 22, role: 'timer', slotKey: 'timer', label: 'Countdown', sublabel: 'Corner glass', variant: 'corner', sampleEyebrow: 'STARTS IN', sampleTitle: '04:59' },
    ],
    buildLayers: r => [
      r.bind('slideshow', 'Image slideshow', { x: 0, y: 0, width: 100, height: 100, fit: 'cover', radius: 0 }, 'Image Slideshow'),
      baseLayer({ name: 'Countdown glass card', kind: 'shape', x: 73, y: 76, width: 23, height: 17, background: '#0a0c129e', radius: 22 }),
      baseLayer({ name: 'Countdown eyebrow', kind: 'text', x: 74.5, y: 77.6, width: 20, height: 3.6, text: 'SERVICE STARTS IN', fontSize: 18, fontWeight: 600, color: '#cbd5e1', align: 'right', letterSpacing: 2 }),
      r.bind('timer', 'Countdown timer', timerOverlayPatch(74.5, 81.4, 20, 10.2, 0), 'Countdown Timer'),
    ],
  },
  {
    id: 'service-hero-slideshow-countdown',
    name: 'Hero Countdown Slideshow',
    category: 'service',
    description: 'Slow-growing photo slideshow behind a centered bold countdown timer and welcome message.',
    tags: ['slideshow', 'timer', 'countdown', 'hero', 'pre-service', 'welcome'],
    background: BG.black.color,
    backgroundGradient: BG.black.gradient,
    slots: [
      { key: 'slideshow', label: 'Image slideshow', role: 'slideshow' },
      { key: 'timer', label: 'Countdown timer', role: 'timer' },
    ],
    zones: [
      { id: 'reel', x: 0, y: 0, width: 100, height: 100, role: 'slideshow', slotKey: 'slideshow', label: 'Image Slideshow', variant: 'full' },
      { id: 'timer', x: 18, y: 26, width: 64, height: 48, role: 'timer', slotKey: 'timer', label: 'Hero Countdown', variant: 'hero', sampleEyebrow: 'WELCOME · SUNDAY SERVICE', sampleTitle: '05:00' },
    ],
    buildLayers: r => [
      r.bind('slideshow', 'Image slideshow', { x: 0, y: 0, width: 100, height: 100, fit: 'cover', radius: 0 }, 'Image Slideshow'),
      baseLayer({ name: 'Readability scrim', kind: 'shape', x: 0, y: 0, width: 100, height: 100, background: '#080a0f5c', radius: 0 }),
      baseLayer({ name: 'Welcome eyebrow', kind: 'text', x: 20, y: 27, width: 60, height: 6, text: 'WELCOME · SUNDAY SERVICE', fontSize: 24, fontWeight: 600, color: '#ddfb73', align: 'center', letterSpacing: 3 }),
      r.bind('timer', 'Countdown timer', timerOverlayPatch(18, 35, 64, 30, 0), 'Countdown Timer'),
      baseLayer({ name: 'Welcome line', kind: 'text', x: 20, y: 66, width: 60, height: 7, text: 'Service begins shortly · Make yourself at home', fontSize: 30, fontWeight: 400, color: '#e2e8f0', align: 'center' }),
    ],
  },
  {
    id: 'service-slideshow-split-timer',
    name: 'Announcements Slideshow + Timer',
    category: 'service',
    description: 'Framed slow-growing slideshow card on the left paired with a dark countdown & welcome sidebar.',
    tags: ['slideshow', 'timer', 'countdown', 'split', 'announcements', 'pre-service', 'flyers'],
    background: BG.midnight.color,
    backgroundGradient: BG.midnight.gradient,
    slots: [
      { key: 'slideshow', label: 'Image slideshow', role: 'slideshow' },
      { key: 'timer', label: 'Countdown timer', role: 'timer' },
    ],
    zones: [
      { id: 'reel', x: 3.5, y: 6.5, width: 58, height: 87, radius: 22, role: 'slideshow', slotKey: 'slideshow', label: 'Slideshow Reel', sublabel: 'Flyers & photos', variant: 'card', sampleEyebrow: 'THIS WEEK', sampleTitle: 'Youth Night · Friday', sampleMeta: 'Main Sanctuary' },
      { id: 'timer', x: 64.5, y: 6.5, width: 32, height: 87, radius: 22, role: 'timer', slotKey: 'timer', label: 'Countdown Panel', sublabel: 'Welcome & info', variant: 'card', sampleEyebrow: 'STARTS IN', sampleTitle: '05:00' },
    ],
    buildLayers: r => [
      r.bind('slideshow', 'Image slideshow', { x: 3.5, y: 6.5, width: 58, height: 87, fit: 'cover', radius: 22 }, 'Image Slideshow'),
      baseLayer({ name: 'Countdown panel', kind: 'shape', x: 64.5, y: 6.5, width: 32, height: 87, background: '#0e1420db', radius: 22 }),
      baseLayer({ name: 'Welcome eyebrow', kind: 'text', x: 67.5, y: 14, width: 26, height: 5, text: 'WELCOME HOME', fontSize: 22, fontWeight: 600, color: '#ddfb73', align: 'left', letterSpacing: 2.5 }),
      baseLayer({ name: 'Welcome title', kind: 'text', x: 67.5, y: 20, width: 26, height: 14, text: 'We’re glad\nyou’re here.', fontSize: 52, fontWeight: 600, color: '#f8fafc', align: 'left', lineHeight: 1.12 }),
      baseLayer({ name: 'Countdown label', kind: 'text', x: 67.5, y: 46, width: 26, height: 4.5, text: 'Worship begins in', fontSize: 24, fontWeight: 400, color: '#94a3b8', align: 'left' }),
      r.bind('timer', 'Countdown timer', timerOverlayPatch(67.5, 51, 26, 18, 0), 'Countdown Timer'),
      baseLayer({ name: 'Service info', kind: 'text', x: 67.5, y: 78, width: 26, height: 10, text: 'Please silence mobile devices.\nKids check-in open in the foyer.', fontSize: 22, fontWeight: 400, color: '#94a3b8', align: 'left', lineHeight: 1.45 }),
    ],
  },
  {
    id: 'service-title-card',
    name: 'Welcome / Closing Title Card',
    category: 'service',
    description: 'Clean editorial title, subtitle, and accent bar over a curated Verdant gradient.',
    tags: ['welcome', 'closing', 'title', 'card', 'text', 'graphic', 'service'],
    background: BG.verdant.color,
    backgroundGradient: BG.verdant.gradient,
    slots: [],
    zones: [
      { id: 'title', x: 10, y: 22, width: 80, height: 56, role: 'text', label: 'Title Card', variant: 'hero', sampleEyebrow: 'SUNDAY SERVICE', sampleTitle: 'Welcome Home.', sampleMeta: 'We’re glad you’re here today.' },
    ],
    buildLayers: () => [
      baseLayer({ name: 'Service label', kind: 'text', x: 10, y: 26, width: 80, height: 7, text: 'SUNDAY SERVICE', fontSize: 24, fontWeight: 600, color: '#c8dcc6', align: 'center', letterSpacing: 3 }),
      baseLayer({ name: 'Title', kind: 'text', x: 8, y: 37, width: 84, height: 18, text: 'Welcome Home.', fontSize: 104, fontWeight: 600, color: '#f4f6f1', align: 'center' }),
      baseLayer({ name: 'Subtitle', kind: 'text', x: 12, y: 58, width: 76, height: 8, text: 'We’re glad you’re here today.', fontSize: 32, fontWeight: 400, color: '#c8d4ca', align: 'center' }),
      baseLayer({ name: 'Accent line', kind: 'shape', x: 47, y: 72, width: 6, height: 1.1, background: '#ddfb73', radius: 8 }),
    ],
  },
];

// Typed as ChannelKind[] so a misspelled kind fails the type check instead of never matching.
const PRESENTATION_SLOT_CHANNEL_KINDS: readonly ChannelKind[] = ['presentation', 'prayer', 'announcement'];

function channelMatchesRole(channel: Channel, role: TemplateSlotRole): boolean {
  if (role === 'scripture') return channel.kind === 'scripture';
  if (role === 'lyrics') return channel.kind === 'lyrics';
  if (role === 'notes') return channel.kind === 'notes';
  if (role === 'timer') return channel.kind === 'timer';
  if (role === 'presentation') return PRESENTATION_SLOT_CHANNEL_KINDS.includes(channel.kind);
  return false;
}

/** Lists selectable bindings for a template slot from the station's Studio sources and Lumen channels. */
export function slotBindingOptions(
  role: TemplateSlotRole,
  sources: readonly StudioSource[],
  channels: readonly Channel[],
): SlotBindingOption[] {
  const options: SlotBindingOption[] = [];
  const usedChannelIds = new Set<string>();
  const channelById = new Map(channels.map(ch => [ch.id, ch]));

  const addSource = (source: StudioSource) => {
    if (source.kind === 'channel' && source.channelId) usedChannelIds.add(source.channelId);
    options.push({
      value: `src:${source.id}`,
      label: source.name,
      group: 'Studio sources',
      sourceId: source.id,
      channelId: source.channelId,
    });
  };

  if (role === 'camera' || role === 'camera2' || role === 'screen') {
    const primaryKinds = role === 'screen' ? ['screen'] : ['camera'];
    const secondaryKinds = role === 'screen' ? ['camera', 'video', 'image', 'slideshow'] : ['screen', 'video', 'image'];
    for (const source of sources) if (primaryKinds.includes(source.kind)) addSource(source);
    for (const source of sources) if (secondaryKinds.includes(source.kind)) addSource(source);
  } else if (role === 'slideshow') {
    for (const source of sources) if (source.kind === 'slideshow') addSource(source);
    for (const source of sources) if (['image', 'video'].includes(source.kind)) addSource(source);
  } else {
    // Prefer already-registered Studio channel sources matching this role
    for (const source of sources) {
      if (source.kind !== 'channel' || !source.channelId) continue;
      const ch = channelById.get(source.channelId);
      if (ch && channelMatchesRole(ch, role)) addSource(source);
    }
    // Include Lumen channels matching this role that aren't registered as Studio sources yet
    for (const ch of channels) {
      if (usedChannelIds.has(ch.id) || !channelMatchesRole(ch, role)) continue;
      options.push({
        value: `ch:${ch.id}`,
        label: ch.name,
        group: 'Lumen channels',
        channelId: ch.id,
      });
    }
    // For presentation slots, also allow screen/image/video sources as visual decks
    if (role === 'presentation') {
      for (const source of sources) {
        if (['slideshow', 'screen', 'video', 'image'].includes(source.kind)) addSource(source);
      }
    }
  }

  options.push({ value: 'placeholder', label: 'Placeholder frame (connect later)', group: 'Placeholder' });
  return options;
}

/** Auto-populates sensible default source bindings for every slot in a template. */
export function defaultSlotBindings(
  template: SceneTemplate,
  sources: readonly StudioSource[],
  channels: readonly Channel[],
): SlotBindings {
  const bindings: SlotBindings = {};
  const usedValues = new Set<string>();

  for (const slot of template.slots) {
    const options = slotBindingOptions(slot.role, sources, channels);
    const nonPlaceholder = options.filter(option => option.value !== 'placeholder');
    // For a second camera slot, prefer a distinct second source when available.
    const preferred =
      (slot.role === 'camera2' ? nonPlaceholder.find(option => !usedValues.has(option.value)) : undefined) ??
      nonPlaceholder[0];
    const picked = preferred?.value ?? 'placeholder';
    bindings[slot.key] = picked;
    if (picked !== 'placeholder') usedValues.add(picked);
  }
  return bindings;
}

/** Compiles a SceneTemplate + slot bindings into a schema-valid StudioScene and any newly required channel sources. */
export function buildSceneFromTemplate(
  template: SceneTemplate,
  bindings: SlotBindings,
  existingSources: readonly StudioSource[],
  channels: readonly Channel[],
  customName?: string,
): { scene: StudioScene; newSources: StudioSource[] } {
  const sourceById = new Map(existingSources.map(source => [source.id, source]));
  const channelById = new Map(channels.map(ch => [ch.id, ch]));
  const createdByChannelId = new Map<string, StudioSource>();
  const newSources: StudioSource[] = [];

  const resolveBindingToSourceId = (value: string | undefined): string | null => {
    if (!value || value === 'placeholder') return null;
    if (value.startsWith('src:')) {
      const id = value.slice(4);
      return sourceById.has(id) ? id : null;
    }
    if (value.startsWith('ch:')) {
      const channelId = value.slice(3);
      const existing = existingSources.find(source => source.kind === 'channel' && source.channelId === channelId);
      if (existing) return existing.id;
      const alreadyCreated = createdByChannelId.get(channelId);
      if (alreadyCreated) return alreadyCreated.id;
      const ch = channelById.get(channelId);
      if (!ch) return null;
      const created: StudioSource = {
        id: shortId('source'),
        name: ch.name.trim().slice(0, 100) || 'Channel',
        kind: 'channel',
        channelId: ch.id,
        loop: false,
        audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 },
      };
      createdByChannelId.set(channelId, created);
      newSources.push(created);
      return created.id;
    }
    return null;
  };

  const resolver: SlotResolver = {
    bind(slotKey, fallbackName, patch, placeholderLabel) {
      const sourceId = resolveBindingToSourceId(bindings[slotKey]);
      if (sourceId) {
        const source = sourceById.get(sourceId) ?? newSources.find(item => item.id === sourceId);
        return baseLayer({
          ...patch,
          id: shortId('layer'),
          name: (source?.name ?? fallbackName).slice(0, 100),
          kind: 'source',
          sourceId,
        });
      }
      // Graceful, editable placeholder when the station doesn't have a source for this slot yet.
      return baseLayer({
        ...patch,
        id: shortId('layer'),
        name: `${fallbackName} placeholder`.slice(0, 100),
        kind: 'text',
        sourceId: undefined,
        text: placeholderLabel ?? `${fallbackName} · Connect source`,
        fontSize: 30,
        fontWeight: 500,
        color: '#9aa6b4',
        background: '#161c24e6',
        backgroundGradient: null,
        align: 'center',
        verticalAlign: 'middle',
        channelStyle: undefined,
        scripture: undefined,
        lyrics: undefined,
        timerUseChannelStyle: undefined,
      });
    },
  };

  const name = (customName?.trim() || template.name).slice(0, 100);
  const layers = template.buildLayers(resolver);

  return {
    scene: {
      id: shortId('scene'),
      name,
      background: template.background,
      ...(template.backgroundGradient ? { backgroundGradient: template.backgroundGradient } : {}),
      layers,
    },
    newSources,
  };
}
