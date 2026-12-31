// Shared declaration contract for Studio. Draft scenes and committed output snapshots are
// deliberately separate: editing a scene never edits Program until the next Take. A
// pinned screen follows its scene's saved edits unless it holds them (holdEdits).
export interface StudioAudio {
  volume: number;
  muted: boolean;
  mode: 'always' | 'follow';
  delayMs: number;
}

export type SlideshowMotion = 'apple-grow' | 'grow' | 'pull-out' | 'drift' | 'none';
export type SlideshowIntensity = 'subtle' | 'cinematic' | 'bold';
export type SlideshowScrim = 'none' | 'subtle' | 'strong';
export type SlideshowCaptionPosition = 'bottom-left' | 'bottom-center' | 'top-left';
export type SlideshowFitMode = 'cover' | 'blur-backdrop';

export interface SlideshowSlide {
  id: string;
  url: string;
  eyebrow?: string;
  title?: string;
  subtitle?: string;
}

export interface SlideshowConfig {
  slides: SlideshowSlide[];
  durationMs: number;
  transitionMs: number;
  motion: SlideshowMotion;
  intensity: SlideshowIntensity;
  scrim: SlideshowScrim;
  fitMode: SlideshowFitMode;
  showCaptions: boolean;
  captionPosition: SlideshowCaptionPosition;
  showProgress: boolean;
  shuffle: boolean;
}

export interface StudioSource {
  id: string;
  name: string;
  kind: 'camera' | 'screen' | 'microphone' | 'image' | 'slideshow' | 'video' | 'audio' | 'channel';
  url?: string;
  slideshow?: SlideshowConfig;
  channelId?: string;
  loop: boolean;
  playback?: {
    paused: boolean;
    restart: number;
    step?: number;
    stepDirection?: -1 | 1;
    targetSlideId?: string;
  };
  audio: StudioAudio;
}

export interface AnimationPose {
  // Offsets are pixels on the 1920 × 1080 design canvas, relative to the
  // layer's saved position. Scale and rotation use the layer's centre.
  x: number;
  y: number;
  scale: number;
  opacity: number;
  rotation: number;
}

export interface AnimationKeyframe extends AnimationPose {
  offset: number; // Normalised animation time, from 0 to 1.
}

export interface LayerAnimation {
  enabled: boolean;
  preset: 'fade' | 'slide-up' | 'slide-down' | 'slide-left' | 'slide-right' | 'scale' | 'custom';
  durationMs: number;
  delayMs: number;
  easing: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';
  // Entrance animations always finish at the saved, untransformed design pose.
  keyframes: AnimationKeyframe[];
}

// Station-wide reusable definitions. Layers receive independent animation copies,
// so renaming or deleting a library entry never changes a scene already in use.
export interface StudioAnimationPreset {
  id: string;
  name: string;
  animation: LayerAnimation;
  createdAt: string;
  updatedAt: string;
}

export type LayerMaskShape = 'rect' | 'ellipse';
export interface LayerCrop {
  // Percentages inset from each edge of the layer's own frame (0–95).
  // left + right <= 95 and top + bottom <= 95.
  top: number;
  right: number;
  bottom: number;
  left: number;
  shape?: LayerMaskShape; // omitted = 'rect'
}
export interface LayerMediaFrame {
  // Normalized focal point inside the layer box (0–1, omitted = 0.5) and zoom (1–3).
  x: number;
  y: number;
  zoom: number;
}
export type SpeakerFollowSpeed = 'gentle' | 'normal' | 'quick';
export interface LayerTracking {
  // Keeps the detected speaker centred in this layer by moving its media
  // focus. The live position belongs to the renderer and is never saved.
  enabled: boolean;
  follow?: SpeakerFollowSpeed; // omitted = 'normal'
}
export interface SpeakerTrackingStatus {
  state: 'loading' | 'searching' | 'following' | 'error';
  error?: string;
}
export interface LayerMediaBackground {
  kind: 'image' | 'video';
  url: string;
  fit: 'cover' | 'contain' | 'fill';
  position?: { x: number; y: number }; // normalized anchor; omitted = center
  dim: number;
  loop: boolean;
}

export type ScriptureElement = 'body' | 'reference' | 'version' | 'attribution';
export interface LayerElementTextStyle {
  visible?: boolean;
  fontFamily?: StudioFontFamily;
  fontSize?: number;
  fontWeight?: number;
  color?: string;
  align?: 'left' | 'center' | 'right';
  italic?: boolean;
  underline?: boolean;
  lineHeight?: number;
  letterSpacing?: number;
  textTransform?: StudioTextCase;
}
export type ScriptureTextStyle = LayerElementTextStyle;
export type LyricsElement = 'body' | 'title' | 'section' | 'credits';
export interface LyricsLayerDesign {
  layout?: 'stack' | 'split' | 'header';
  metadataWidth?: number;
  gap?: number;
  body?: LayerElementTextStyle;
  title?: LayerElementTextStyle;
  section?: LayerElementTextStyle;
  credits?: LayerElementTextStyle;
}
export interface ScriptureLayerDesign {
  layout?: 'stack' | 'split' | 'header';
  referenceFormat?: 'full' | 'split' | 'numbers';
  bookNames?: 'full' | 'short'; // unset: short in the split layout's narrow column, full elsewhere
  referenceWidth?: number; // percent of usable width in split layout
  gap?: number; // design pixels
  body?: ScriptureTextStyle;
  reference?: ScriptureTextStyle;
  version?: ScriptureTextStyle;
  attribution?: ScriptureTextStyle; // the Bible's copyright line; hidden until switched on
}

/** A font's id in shared/fonts.js. Text in a font this Lumen does not know is drawn with the system's. */
export type StudioFontFamily = string;
export type StudioTextCase = 'none' | 'uppercase' | 'lowercase' | 'capitalize';
export interface LayerTextStroke {
  color: string;
  width: number; // pixels on the 1920 × 1080 design canvas; 0 disables the outline
}
export interface LayerTextShadow {
  color: string;
  blur: number;
  offsetX: number;
  offsetY: number;
}
export interface LayerTextPadding {
  top: number; // pixels on the 1920 × 1080 design canvas
  right: number;
  bottom: number;
  left: number;
  linked?: boolean; // editing preference only; rendering uses each side's value
}

export interface SceneLayer {
  id: string;
  name: string;
  kind: 'source' | 'text' | 'shape';
  sourceId?: string;
  visible: boolean;
  locked: boolean;
  // Percentages of a 16:9 composition, independent of render resolution.
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  fit: 'cover' | 'contain';
  text: string;
  color: string;
  background: string;
  backgroundGradient?: string | null;
  fillOpacity?: number; // fill only, independent of text and layer opacity
  scripture?: ScriptureLayerDesign;
  lyrics?: LyricsLayerDesign;
  fontSize: number; // pixels on a 1920 × 1080 design canvas
  fontWeight: number;
  align: 'left' | 'center' | 'right';
  // Optional to preserve the appearance of scenes saved before rich typography.
  // Font ids resolve to the same local fonts in canvas and DOM previews.
  fontFamily?: StudioFontFamily;
  italic?: boolean;
  underline?: boolean;
  lineHeight?: number; // line-height multiplier; legacy rendering uses 1.24
  letterSpacing?: number; // design pixels
  verticalAlign?: 'top' | 'middle' | 'bottom';
  textTransform?: StudioTextCase;
  textStroke?: LayerTextStroke;
  textShadow?: LayerTextShadow;
  textPadding?: LayerTextPadding; // omitted layers keep their existing implicit margins
  radius: number;
  crop?: LayerCrop | null;
  mediaFrame?: LayerMediaFrame | null;
  tracking?: LayerTracking | null;
  // Channel content can inherit a transparent, geometry-aware Studio overlay
  // rather than the channel's full slide background. Existing layers use slide.
  channelStyle?: 'slide' | 'overlay';
  timerUseChannelStyle?: boolean;
  // Scene-local media travels with committed snapshots, independently of the
  // shared channel content. Null explicitly clears it in a saved draft.
  mediaBackground?: LayerMediaBackground | null;
  animation?: LayerAnimation;
}

export interface StudioScene {
  id: string;
  name: string;
  background: string;
  backgroundGradient?: string | null;
  layers: SceneLayer[]; // bottom to top
}

export interface StudioOutput {
  id: string;
  name: string;
  mode: 'program' | 'scene';
  scene: StudioScene | null; // pinned, committed snapshot
  sceneRunId?: string; // Fresh only when a pinned scene is deliberately routed.
  // Absent: the pinned copy follows each saved edit to its scene, keeping its
  // run so entrances never replay. True: it changes only on Update scene.
  holdEdits?: boolean;
  blanked: boolean;
  audioEnabled: boolean;
}

export interface ProgramTransition {
  // A new token for each deliberate Take. Renderers ignore stored tokens at
  // startup, so reconnecting never replays an old transition.
  id: string;
  kind: 'cut' | 'fade';
  durationMs: number;
}

// A temporary visual insert, never a replacement for the committed Studio
// composition. Its audio always comes from the underlying Studio Program.
export interface ChannelProgramInsert {
  id: string;
  channelId: string;
  sourceId: string;
  mode: 'overlay' | 'fullscreen';
  layer: SceneLayer;
}

export interface ProductionState {
  version: 1;
  revision: number;
  updatedAt: string;
  scenes: StudioScene[];
  sources: StudioSource[];
  previewSceneId: string | null;
  program: StudioScene | null;
  programTransition?: ProgramTransition;
  channelInsert?: ChannelProgramInsert;
  // Separate channel and Studio sockets may arrive in either order. Renderers
  // retain the prior Program picture until this authoritative cue is observed.
  programCueGate?: { channelId: string; revision: number };
  // Scene Takes can contain several live text channels. These authoritative
  // minimums prevent a stale cue flash across independent WebSockets.
  programCueGates?: { channelId: string; revision: number }[];
  animationPresets?: StudioAnimationPreset[];
  outputs: StudioOutput[];
  masterVolume: number;
  masterMuted: boolean;
  // When true (or omitted), Fade smoothly morphs layers sharing a sourceId
  // between outgoing and incoming scenes instead of cross-fading two copies.
  morphOnFade?: boolean;
  // Routed once to every audio-enabled final output, independently of scenes.
  // Null/absent retains the station's existing explicit mix without choosing an input.
  mainAudioSourceId?: string | null;
  // The scene each channel's Send to Program shows. The first send links the
  // scene that already shows the channel (or a new full-screen scene); after
  // that it changes only through link-channel-scene. Saves cannot replace it.
  channelScenes?: ChannelSceneLink[];
}

export interface ChannelSceneLink {
  channelId: string;
  sceneId: string;
}

// Body of POST /studio/channels/:channelId/program.
export interface ChannelProgramRequest {
  revision: number;
  transition?: 'cut' | 'fade';
  durationMs?: number;
  // Show the channel across the whole canvas instead of its linked scene (a
  // Notes editor choice). Links only when the channel has no link yet.
  fullScreen?: boolean;
  // Lumen's full-screen template for this channel, built by the browser. The
  // station uses it only when it has to make a new scene.
  fallback?: { scene: StudioScene; sources: StudioSource[] };
}

export interface StudioRecording {
  id: string;
  name: string;
  status: 'starting' | 'recording' | 'stopping' | 'finalizing' | 'complete' | 'interrupted' | 'error';
  createdAt: string;
  durationMs: number;
  bytes: number;
  error?: string;
}

export interface StudioStatus {
  state: 'offline' | 'starting' | 'running' | 'error';
  error?: string;
  fps: number;
  levels: Record<string, number>;
  sources: Record<string, 'ready' | 'missing' | 'loading' | 'error'>;
  sourceErrors: Record<string, string>;
  /** Active layer media failures, separate from the channel's text readiness. */
  backgroundErrors?: Record<string, string>;
  /** Speaker tracking per source, present while a tracked layer uses it. */
  tracking?: Record<string, SpeakerTrackingStatus>;
  recording: StudioRecording | null;
  broadcast?: { id: string; state: 'starting' | 'live' | 'stopping' | 'stopped' | 'error' };
}

export type StudioCommand =
  // Studio/Multiview controls and configured shortcuts exchange buses atomically.
  // Legacy/API callers can omit swapPreview to leave their prepared scene alone.
  | { type: 'take'; sceneId: string; transition?: 'cut' | 'fade'; durationMs?: number; swapPreview?: boolean }
  | { type: 'route'; outputId: string; sceneId: string | null }
  | { type: 'blank'; outputId: string; blanked: boolean }
  | { type: 'clear-program' }
  | { type: 'remove-source'; sourceId: string }
  | { type: 'set-main-audio'; sourceId: string | null }
  | { type: 'set-transition-settings'; morphOnFade: boolean }
  // Speaker tracking operates the camera, so it also applies at once to this
  // scene's live copies on Program and pinned outputs. null turns it off.
  | { type: 'set-layer-tracking'; sceneId: string; layerId: string; tracking: LayerTracking | null }
  // null returns the channel to automatic: the scene that shows it largest.
  | { type: 'link-channel-scene'; channelId: string; sceneId: string | null }
  | { type: 'save-animation-preset'; name: string; animation: LayerAnimation }
  | { type: 'rename-animation-preset'; presetId: string; name: string }
  | { type: 'delete-animation-preset'; presetId: string };

export type StudioSignalMessage = {
  t: string;
  peerId?: string;
  key?: string;
  outputId?: string;
  compactProgram?: boolean;
  monitorOnly?: boolean;
  sourceId?: string;
  /** The device a connected camera or microphone really hears, from the window that sends it. */
  microphone?: string;
  /** The same from the other Studio windows, by source. Sent to operators only. */
  microphones?: Record<string, string>;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  state?: ProductionState;
  status?: StudioStatus;
  heartbeat?: Pick<StudioStatus, 'fps' | 'levels' | 'sources' | 'sourceErrors' | 'backgroundErrors' | 'tracking'> & { mediaSettledRevision?: number | null };
  recording?: StudioRecording;
  // Renderer-only broadcast commands. Streaming consumes the same final
  // Program stream but has an encoder lifetime independent of recording.
  broadcast?: { id: string; profile: '720p' | '1080p' };
  error?: string;
};
