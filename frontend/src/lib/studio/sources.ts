import type { Background, Content, Item, ProjectionState } from '@/types';
import { subscribeWs, subscribeTopics } from '@/lib/ws';
import { startWs } from '@/lib/ws';
import type { LayerMediaFrame, ProductionState, SceneLayer, StudioSource } from '../../../../shared/production';
import type { PixelRect } from './layer-crop';
import { acceptChannelProjection, programCueReady, programCuesReady } from './program-cue-gate';
import { MediaPlayback, playbackError } from './media-playback';
import { liveInputStatus } from './device-capture';
import { api } from '@/lib/api';
import { LayerBackgroundMedia } from './layer-background-media';
import { mediaAssetUrl } from './media-library';
import { presentationElapsed, presentationGraphics, type PresentationClock, type PresentationGraphicsFrame } from '../presentation-graphics';
import { fontsReady } from '../fonts';
import type { PresentationRenderContext } from '../presentation-slide';
import { slideFonts } from '../slide-text';
import { computePrayerLabels } from '../prayers';
import { presentationItem, samePresentationItem } from '../presentation-state';
import { startTimerClient, timerSnapshot, timerNow } from '../timer-client';
import { timerFonts } from '../timer-render';
import type { TimerSnapshot } from '../../../../shared/timers';
import { SlideshowPlayer, type SlideshowFrameState } from './slideshow';
import type { ProgramVideo } from './program-videos';

export interface MediaInput {
  source: StudioSource;
  element: HTMLImageElement | HTMLVideoElement | HTMLAudioElement | null;
  stream: MediaStream | null;
  node: AudioNode | null;
  gain: GainNode;
  delay: DelayNode;
  analyser: AnalyserNode;
  samples: Float32Array<ArrayBuffer>;
  error: string;
  preparationTimer?: number;
  preparingVideo?: boolean;
  playback: MediaPlayback;
  streamAudioTracks?: MediaStreamTrack[];
  stopStreamEvents?: () => void;
  /** The slide whose video plays, and that video's own settings. */
  channelItemKey?: string;
  channelVideo?: Background;
  audioTarget?: number;
  channelAudioMuted?: boolean;
}

/** The painter needs pictures/content, never ownership of the audio graph. */
export interface SceneSourceBank {
  readonly inputs: ReadonlyMap<string, MediaInput>;
  image(url: string): HTMLImageElement;
  channelItem(input: MediaInput): Item | undefined;
  isTextChannel(input: MediaInput): boolean;
  isNotesChannel?(input: MediaInput): boolean;
  timer?(input: MediaInput): { snapshot: TimerSnapshot; now: number } | undefined;
  channelGraphics?(input: MediaInput): PresentationGraphicsFrame | undefined;
  channelPresentationContext?(input: MediaInput): PresentationRenderContext;
  layerBackground?(layer: SceneLayer): HTMLImageElement | HTMLVideoElement | undefined;
  slideshowFrame?(source: StudioSource, now?: number): SlideshowFrameState | null;
  /** Live media focus for a tracked layer this frame, or null for its saved framing. */
  liveMediaFrame?(layer: SceneLayer, box: PixelRect, mediaWidth: number, mediaHeight: number): LayerMediaFrame | null;
}

interface MultiviewVideo { url: string; element: HTMLVideoElement; paused: boolean }
interface CachedImage { image: HTMLImageElement; lastUsedAt: number }
const artworkGraceMs = 10_000;
const standbyImageLimit = 12;
const standbyPixelLimit = 16 * 1024 * 1024; // About 64 MiB at four bytes per pixel.
const playlistPrayerLabels = new WeakMap<Item[], ReturnType<typeof computePrayerLabels>>();
/** A slide and its video file. When either changes, the slide needs a new player. */
const slideVideoKey = (item: Item | undefined) => item?.background?.kind === 'video' && item.background.src ? `${item.id}:${item.background.src}` : undefined;

export class SourceBank {
  readonly inputs = new Map<string, MediaInput>();
  /** Supplied by the renderer that owns speaker tracking. */
  liveMediaFrame?: SceneSourceBank['liveMediaFrame'];
  /** Also supplied by the renderer: videos that must not go round now, whatever their Loop says. */
  playsOnce: (element: HTMLMediaElement) => boolean = () => false;
  private slideshows = new Map<string, SlideshowPlayer>();
  private heldLevels = new Map<string, number>();
  private content: Content | null = null;
  private channelStates = new Map<string, ProjectionState>();
  private channelClocks = new Map<string, PresentationClock>();
  private subscribed = new Set<string>();
  private stopWs: () => void;
  private images = new Map<string, CachedImage>();
  private imageSweepAt = 0;
  private multiviewVideos = new Map<string, MultiviewVideo>();
  private multiviewInputs = new Map<string, MediaInput>();
  private multiviewBank: SceneSourceBank | null = null;
  private backgrounds = new LayerBackgroundMedia(url => api.sourceVideoStatus(url));
  private activeLayerBackgrounds: readonly SceneLayer[] = [];
  private backgroundPosters = new Map<string, string>();
  private requestedBackgroundPosters = new Set<string>();
  private loadingBackgroundPosters = false;
  constructor(readonly audio: AudioContext) {
    startTimerClient();
    startWs();
    this.stopWs = subscribeWs(message => {
      if (message.t === 'state' && message.channel && acceptChannelProjection(message.channel, this.channelStates.get(message.channel), message.payload)) {
        const previous = this.channelStates.get(message.channel), now = performance.now();
        const sameItem = samePresentationItem(previous, message.payload);
        const elapsed = Number.isFinite(message.payload.elapsedMs) ? Math.max(0, message.payload.elapsedMs!)
          : sameItem ? presentationElapsed(this.channelClocks.get(message.channel), previous!.durationMs, previous!.playing, now) : 0;
        this.channelClocks.set(message.channel, { elapsedMs: elapsed, receivedAt: now });
        this.channelStates.set(message.channel, message.payload);
        for (const input of this.inputs.values()) if (input.source.channelId === message.channel)
          this.applyChannelAudio(input);
        this.pruneMultiviewVideos();
      }
      if (message.t === 'tick' && message.channel && this.channelStates.has(message.channel) && Number.isFinite(message.elapsedMs))
        this.channelClocks.set(message.channel, { elapsedMs: Math.max(0, message.elapsedMs), receivedAt: performance.now() });
      if (message.t === 'content-updated') void this.loadContent();
    });
    void this.loadContent();
  }
  private contentTurn = 0;
  private loadedTurn = 0;
  private async loadContent() {
    const turn = ++this.contentTurn;
    try { const r = await fetch('/api/content'); if (r.ok) {
      const content = await r.json() as Content;
      // A slide in a new font waits for it, so the audience never sees it in another one first.
      await fontsReady([...content.playlists.flatMap(playlist => playlist.items.flatMap(slideFonts)),
        ...content.channels.flatMap(channel => channel.timer ? timerFonts(channel.timer) : [])]);
      if (turn < this.loadedTurn) return;
      this.loadedTurn = turn; this.content = content;
      for (const input of this.inputs.values()) if (input.source.kind === 'channel')
        this.applyChannelAudio(input);
      this.pruneMultiviewVideos();
    } } catch { /* retry on next update */ }
  }
  sync(sources: StudioSource[]) {
    for (const [id, input] of this.inputs) {
      const next = sources.find(s => s.id === id);
      if (!next || next.kind !== input.source.kind || next.url !== input.source.url || next.channelId !== input.source.channelId) {
        this.dispose(input); this.inputs.delete(id); this.heldLevels.delete(id); this.slideshows.delete(id);
      }
    }
    for (const source of sources) {
      let input = this.inputs.get(source.id);
      if (!input) {
        const gain = this.audio.createGain(), delay = this.audio.createDelay(2), analyser = this.audio.createAnalyser();
        // A new muted player may begin before its first gain ramp completes.
        // Start every input silent, then apply the saved level below.
        gain.gain.value = 0;
        analyser.fftSize = 2048;
        delay.connect(gain); gain.connect(analyser);
        input = { source, element: null, stream: null, node: null, gain, delay, analyser, samples: new Float32Array(2048), error: '', playback: new MediaPlayback() };
        this.inputs.set(source.id, input);
        if (source.kind === 'image') input.element = this.image(source.url!);
        else if (source.kind === 'video' || source.kind === 'audio') this.setMedia(input, source.url!, source.kind === 'audio');
      }
      const previous = input.source;
      input.source = source;
      if (source.kind === 'slideshow') {
        let player = this.slideshows.get(source.id);
        if (!player) { player = new SlideshowPlayer(); this.slideshows.set(source.id, player); }
        const frame = player.sample(source, performance.now());
        if (frame) for (const slideUrl of frame.preloadUrls) this.image(mediaAssetUrl(slideUrl));
      }
      if (source.kind === 'channel') this.applyChannelAudio(input);
      else {
        const target = source.audio.muted ? 0 : source.audio.volume;
        if (input.audioTarget !== target) {
          input.gain.gain.setTargetAtTime(target, this.audio.currentTime, 0.015);
          input.audioTarget = target;
        }
      }
      input.delay.delayTime.setTargetAtTime(source.audio.delayMs / 1000, this.audio.currentTime, 0.015);
      if (input.element instanceof HTMLMediaElement) {
        const element = input.element;
        // A presentation's video has its slide's Loop, set in channelItem.
        if (source.kind !== 'channel') element.loop = source.loop && !this.playsOnce(element);
        if (['audio', 'video'].includes(source.kind)) {
          const restarted = (previous.playback?.restart ?? 0) !== (source.playback?.restart ?? 0);
          if (restarted) element.currentTime = 0;
          if (source.playback?.paused) input.playback.pause();
          else if (restarted || previous.playback?.paused) this.play(input, false);
        }
      }
      if (source.channelId && !this.subscribed.has(source.channelId)) {
        this.subscribed.add(source.channelId); subscribeTopics([source.channelId]);
      }
    }
    this.pruneMultiviewVideos();
  }
  image(url: string) {
    const now = performance.now(), cached = this.images.get(url);
    if (cached) { cached.lastUsedAt = now; return cached.image; }
    const image = new Image();
    image.src = `/${url.replace(/^\//, '')}`;
    this.images.set(url, { image, lastUsedAt: now });
    return image;
  }
  syncLayerBackgrounds(layers: readonly SceneLayer[]) { this.activeLayerBackgrounds = layers; this.backgrounds.sync(layers); }
  layerBackground(layer: SceneLayer) {
    const background = layer.mediaBackground;
    if (!background) return;
    return background.kind === 'image' ? this.image(mediaAssetUrl(background.url)) : this.backgrounds.video(layer);
  }
  private multiviewLayerBackground(layer: SceneLayer) {
    const background = layer.mediaBackground, active = this.layerBackground(layer);
    if (active || !background) return active;
    const path = background.url.replace(/^\/+/, '');
    const poster = this.backgroundPosters.get(path);
    if (poster) return this.image(mediaAssetUrl(poster));
    // Inactive scenes get stored posters, never a new decoder. One catalog
    // lookup per newly encountered asset; no polling during a service.
    if (!this.loadingBackgroundPosters && !this.requestedBackgroundPosters.has(path)) {
      this.requestedBackgroundPosters.add(path); this.loadingBackgroundPosters = true;
      void api.listMedia('backgrounds').then(files => {
        for (const file of files) if (file.thumbnail) this.backgroundPosters.set(file.path, file.thumbnail);
      }).catch(() => {}).finally(() => { this.loadingBackgroundPosters = false; });
    }
    return undefined;
  }
  private trimArtwork() {
    if (!this.images.size) return;
    const now = performance.now();
    if (now < this.imageSweepAt) return;
    this.imageSweepAt = now + artworkGraceMs;
    // Keep source-owned images and the complete working set of every viewer,
    // including a slow-loading slide. Only older, unused artwork has a budget.
    const owned = new Set<HTMLImageElement | HTMLVideoElement | HTMLAudioElement | null>([...this.inputs.values()].map(input => input.element));
    for (const input of this.inputs.values()) {
      if (input.source.kind !== 'slideshow' || !input.source.slideshow) continue;
      for (const slide of input.source.slideshow.slides) {
        const cached = this.images.get(mediaAssetUrl(slide.url));
        if (cached) owned.add(cached.image);
      }
    }
    const standby = [...this.images].filter(([, cached]) => !owned.has(cached.image) && now - cached.lastUsedAt >= artworkGraceMs);
    standby.sort((a, b) => b[1].lastUsedAt - a[1].lastUsedAt);
    let kept = 0, pixels = 0;
    for (const [url, { image }] of standby) {
      const size = image.naturalWidth * image.naturalHeight;
      if (kept >= standbyImageLimit || pixels + size > standbyPixelLimit) this.images.delete(url);
      else { kept++; pixels += size; }
    }
  }
  private setMedia(input: MediaInput, url: string, audioOnly = false) {
    input.node?.disconnect();
    this.clearElement(input);
    input.error = '';
    const element = document.createElement(audioOnly ? 'audio' : 'video');
    element.src = `/${url.replace(/^\//, '')}`; element.loop = input.source.loop; element.preload = 'auto';
    if (element instanceof HTMLVideoElement) element.playsInline = true;
    input.element = element;
    input.playback.bind(element);
    element.onerror = () => { if (input.playback.isCurrent(element)) input.error = playbackError({ name: 'NotSupportedError' }, false); };
    input.node = this.audio.createMediaElementSource(element); input.node.connect(input.delay);
    if (!input.source.playback?.paused) this.play(input, false);
    if (!audioOnly && /\.mov$/i.test(url)) {
      input.preparingVideo = true;
      const check = async () => {
        try {
          const result = await api.sourceVideoStatus(url);
          if (!input.playback.isCurrent(element)) return;
          if (result.status === 'processing') { if (element.readyState < 2) input.error = ''; return; }
          clearInterval(input.preparationTimer); input.preparationTimer = undefined; input.preparingVideo = false;
          if (result.status === 'ready' && result.path) {
            // A Mac may already be playing the original MOV. Keep its position
            // and switch only if this browser could not decode it.
            if (element.readyState >= 2) return;
            input.error = '';
            element.src = `/${result.path.replace(/^\//, '')}`;
            element.load();
            if (!input.source.playback?.paused) this.play(input, false);
          } else input.error = result.status === 'failed'
            ? 'Video could not be prepared. Upload an MP4 (H.264) version.'
            : 'Video file is missing from this station.';
        } catch { /* Retry when the station is reachable again. */ }
      };
      void check();
      input.preparationTimer = window.setInterval(() => void check(), 2000);
    }
  }
  private play(input: MediaInput, live: boolean) {
    input.error = '';
    input.playback.play(error => { input.error = playbackError(error, live); });
  }
  private applyChannelAudio(input: MediaInput) {
    // The level belongs to the slide whose video plays, until the next slide's player takes over.
    const item = this.currentItem(input.source.channelId);
    if (!input.channelItemKey || input.channelItemKey === slideVideoKey(item)) input.channelVideo = item?.background?.kind === 'video' ? item.background : undefined;
    const muted = input.source.audio.muted || input.channelVideo?.muted === true;
    const level = muted ? 0 : input.source.audio.volume * (input.channelVideo?.volume ?? 1);
    if (input.audioTarget === level && input.channelAudioMuted === muted) return;
    if (muted) input.gain.gain.setValueAtTime(0, this.audio.currentTime);
    else input.gain.gain.setTargetAtTime(level, this.audio.currentTime, 0.015);
    input.audioTarget = level; input.channelAudioMuted = muted;
  }
  private clearElement(input: MediaInput) {
    clearInterval(input.preparationTimer); input.preparationTimer = undefined; input.preparingVideo = false;
    // Invalidate callbacks before pause/load reject any in-flight play request.
    input.playback.bind(null);
    if (input.element instanceof HTMLMediaElement) {
      input.element.onerror = null;
      input.element.pause(); input.element.srcObject = null;
      input.element.removeAttribute('src'); input.element.load();
    }
    input.element = null;
  }
  private syncStreamAudio(input: MediaInput) {
    const tracks = input.stream?.getAudioTracks().filter(track => track.readyState === 'live') ?? [];
    const previous = input.streamAudioTracks ?? [];
    if (tracks.length === previous.length && tracks.every((track, index) => track === previous[index])) return;
    input.node?.disconnect(); input.node = null;
    input.streamAudioTracks = tracks;
    if (tracks.length) {
      input.node = this.audio.createMediaStreamSource(new MediaStream(tracks));
      input.node.connect(input.delay);
    }
  }
  setStream(id: string, stream: MediaStream | null) {
    const input = this.inputs.get(id);
    if (!input) return;
    // Audio/video ontrack events normally share a stream. Replacing its media
    // element for every track both interrupts playback and loses late audio.
    if (input.stream === stream) { this.syncStreamAudio(input); return; }
    input.stopStreamEvents?.(); input.stopStreamEvents = undefined;
    input.node?.disconnect(); input.node = null;
    input.streamAudioTracks = [];
    this.clearElement(input);
    input.stream = stream; input.error = '';
    if (!stream) return;
    // Chromium needs a playing media element to pull remote WebRTC audio into
    // Web Audio (https://issues.chromium.org/issues/40094084). Keep it muted:
    // only our mix buses should send sound to outputs, never station speakers.
    // A screen/camera can deliver audio first. Keep a video element ready for
    // its later picture rather than replacing an already-playing audio element.
    const element = document.createElement(input.source.kind === 'microphone' ? 'audio' : 'video');
    element.muted = true; element.autoplay = true; element.srcObject = stream;
    if (element instanceof HTMLVideoElement) element.playsInline = true;
    input.element = element;
    input.playback.bind(element);
    element.onerror = () => { if (input.playback.isCurrent(element)) input.error = playbackError({ name: 'NotSupportedError' }, true); };
    const ended = new Set<MediaStreamTrack>();
    const changed = () => {
      if (input.stream !== stream) return;
      const tracks = stream.getTracks();
      for (const track of ended) if (!tracks.includes(track)) { track.removeEventListener('ended', changed); ended.delete(track); }
      for (const track of tracks) if (!ended.has(track)) { track.addEventListener('ended', changed); ended.add(track); }
      this.syncStreamAudio(input);
    };
    stream.addEventListener('addtrack', changed); stream.addEventListener('removetrack', changed);
    input.stopStreamEvents = () => {
      stream.removeEventListener('addtrack', changed); stream.removeEventListener('removetrack', changed);
      for (const track of ended) track.removeEventListener('ended', changed);
    };
    changed();
    this.play(input, true);
  }
  isTextChannel(input: MediaInput): boolean {
    const id = input.source.channelId;
    return !!id && (Object.prototype.hasOwnProperty.call(this.channelStates.get(id) ?? {}, 'cue') ||
      ['scripture', 'lyrics'].includes(this.content?.channels.find(c => c.id === id)?.kind ?? ''));
  }
  isNotesChannel(input: MediaInput): boolean {
    return this.content?.channels.find(channel => channel.id === input.source.channelId)?.kind === 'notes';
  }
  timer(input: MediaInput) { const snapshot = input.source.channelId ? timerSnapshot(input.source.channelId) : undefined; return snapshot ? { snapshot, now: timerNow() } : undefined; }
  channelGraphics(input: MediaInput): PresentationGraphicsFrame | undefined {
    const id = input.source.channelId, channel = this.content?.channels.find(c => c.id === id);
    if (!id || !channel || this.isTextChannel(input) || channel.kind === 'notes') return;
    const state = this.channelStates.get(id), item = this.channelItem(input, false);
    if (!item || state?.blanked) return;
    const durationMs = state?.durationMs ?? item.durationMs;
    return { graphics: presentationGraphics(channel.presentationGraphics), durationMs,
      elapsedMs: presentationElapsed(this.channelClocks.get(id), durationMs, state?.playing ?? false, performance.now()),
      countdownAtMs: this.content!.settings.countdownAtMs, warningAtMs: this.content!.settings.warningAtMs,
      title: item.title || channel.name };
  }
  channelPresentationContext(input: MediaInput): PresentationRenderContext {
    const id = input.source.channelId;
    if (!id || !this.content || this.isTextChannel(input)) return {};
    const state = this.channelStates.get(id);
    const playlistId = state?.playlistId ?? this.content.channels.find(channel => channel.id === id)?.playlistId;
    const items = this.content.playlists.find(playlist => playlist.id === playlistId)?.items;
    if (!items) return {};
    let labels = playlistPrayerLabels.get(items);
    if (!labels) { labels = computePrayerLabels(items); playlistPrayerLabels.set(items, labels); }
    const item = presentationItem(items, state);
    return { prayerLabel: item ? labels[item.id]?.display : undefined };
  }
  /** What a channel stands on, also while its picture is blanked. */
  private currentItem(channelId: string | undefined): Item | undefined {
    if (!channelId || !this.content) return;
    const state = this.channelStates.get(channelId), channel = this.content.channels.find(c => c.id === channelId);
    if (state && 'cue' in state) return state.cue ?? undefined;
    if (['scripture','lyrics'].includes(channel?.kind ?? '')) return;
    const playlistId = state?.playlistId ?? channel?.playlistId;
    return presentationItem(this.content.playlists.find(p => p.id === playlistId)?.items, state);
  }
  channelItem(input: MediaInput, prepareMedia = true): Item | undefined {
    const channelId = input.source.channelId, state = channelId ? this.channelStates.get(channelId) : undefined;
    if (!channelId || !this.content) return;
    const item = this.currentItem(channelId), shown = state?.blanked ? undefined : item;
    if (!prepareMedia || state && 'cue' in state) return shown;
    const background = item?.background?.kind === 'video' ? item.background : undefined, video = slideVideoKey(item);
    // Blanked, a slide's video goes on unseen, sound included. One chosen meanwhile starts when it is shown.
    const key = shown || video === input.channelItemKey ? video : undefined, changed = key !== input.channelItemKey;
    input.channelItemKey = key;
    this.applyChannelAudio(input);
    if (changed) {
      if (key) this.setMedia(input, background!.src!);
      else {
        input.node?.disconnect(); input.node = null;
        this.clearElement(input);
      }
    }
    if (input.element instanceof HTMLVideoElement) input.element.loop = (background?.loop ?? true) && !this.playsOnce(input.element);
    return shown;
  }
  /** The video a source has on Program. Like the painter, only a layer that is drawn gives a new slide its player. */
  programVideo(input: MediaInput, layer: { entered: boolean; drawn: boolean }, mainAudio: boolean): ProgramVideo | undefined {
    const { source } = input, channelId = source.kind === 'channel' ? source.channelId : undefined;
    if (!channelId && source.kind !== 'video') return;
    if (channelId) this.channelItem(input, layer.drawn);
    const { element } = input, item = this.currentItem(channelId);
    const entered = layer.entered && !(channelId && this.channelStates.get(channelId)?.blanked);
    // A layer that is never drawn can still hold the video of an earlier slide.
    if (!(element instanceof HTMLVideoElement) || channelId && entered && input.channelItemKey !== slideVideoKey(item)) return;
    const heard = (input.audioTarget ?? 0) > 0 && (mainAudio || source.audio.mode === 'always');
    return { element, entered, paused: !!source.playback?.paused, failed: !!input.error && !(input.preparingVideo && element.readyState < 2),
      loop: channelId ? item?.background?.loop ?? true : source.loop, underWay: heard || !!channelId && this.keepsPace(channelId, element),
      play: () => { if (!input.source.playback?.paused) this.play(input, false); }, pause: () => input.playback.pause() };
  }
  /** On Auto the slide's own clock moves the presentation on. Started again, its video would be cut short. */
  private keepsPace(channelId: string, element: HTMLVideoElement) {
    const state = this.channelStates.get(channelId);
    if (state?.mode !== 'auto' || !state.playing) return false;
    const elapsedMs = presentationElapsed(this.channelClocks.get(channelId), state.durationMs, true, performance.now());
    return elapsedMs < state.durationMs && Math.abs(elapsedMs - element.currentTime * 1000) < 1000;
  }
  programBackground(layer: SceneLayer) { return this.backgrounds.programVideo(layer); }
  /**
   * Inspecting inactive scenes must not activate/replace their production
   * players. Unmuted "always" channel audio could otherwise start just by
   * opening Multiview. Preview-only videos are muted DOM elements and are
   * intentionally never connected to a MediaElementAudioSourceNode.
   */
  multiviewView(sourceIds: ReadonlySet<string>): SceneSourceBank {
    this.multiviewInputs.clear();
    const retained = new Set<string>();
    for (const [id, input] of this.inputs) {
      if (!sourceIds.has(id)) continue;
      if (input.source.kind !== 'channel') { this.multiviewInputs.set(id, input); continue; }
      const item = this.channelItem(input, false);
      const url = item?.background?.kind === 'video' ? item.background.src : undefined;
      let element: HTMLVideoElement | null = null;
      if (url && input.channelItemKey === slideVideoKey(item) && input.element instanceof HTMLVideoElement) {
        // Observe the exact live playback time without restarting/pausing it.
        element = input.element;
      } else if (url) {
        retained.add(id);
        let preview = this.multiviewVideos.get(id);
        if (preview?.url !== url) {
          this.releaseMultiviewVideo(id);
          const video = document.createElement('video');
          video.muted = video.defaultMuted = true; video.playsInline = true;
          video.loop = item?.background?.loop ?? true; video.preload = 'auto';
          video.src = `/${url.replace(/^\//, '')}`;
          preview = { url, element: video, paused: !!input.source.playback?.paused };
          this.multiviewVideos.set(id, preview);
          if (!preview.paused) void video.play().catch(() => {});
        } else if (preview.paused !== !!input.source.playback?.paused) {
          preview.paused = !!input.source.playback?.paused;
          if (preview.paused) preview.element.pause();
          else void preview.element.play().catch(() => {});
        }
        preview.element.loop = item?.background?.loop ?? true;
        element = preview.element;
      }
      // Clone only the visual handle. Neither peek nor paint can write to the
      // production input's media key, playback helper, error or audio node.
      this.multiviewInputs.set(id, { ...input, element });
    }
    for (const id of this.multiviewVideos.keys()) if (!retained.has(id)) this.releaseMultiviewVideo(id);
    if (!this.multiviewBank) this.multiviewBank = {
      inputs: this.multiviewInputs,
      image: url => this.image(url), isTextChannel: input => this.isTextChannel(input),
      isNotesChannel: input => this.isNotesChannel(input),
      timer: input => this.timer(input),
      channelItem: input => this.channelItem(input, false),
      channelGraphics: input => this.channelGraphics(input),
      channelPresentationContext: input => this.channelPresentationContext(input),
      layerBackground: layer => this.multiviewLayerBackground(layer),
      slideshowFrame: (source, now) => this.slideshowFrame(source, now),
      liveMediaFrame: (layer, box, mediaWidth, mediaHeight) => this.liveMediaFrame?.(layer, box, mediaWidth, mediaHeight) ?? null,
    };
    return this.multiviewBank;
  }
  private pruneMultiviewVideos() {
    for (const [id, preview] of this.multiviewVideos) {
      const input = this.inputs.get(id), item = input ? this.channelItem(input, false) : undefined;
      const url = item?.background?.kind === 'video' ? item.background.src : undefined;
      if (!input || preview.url !== url) this.releaseMultiviewVideo(id);
    }
  }
  private releaseMultiviewVideo(id: string) {
    const preview = this.multiviewVideos.get(id);
    if (!preview) return;
    this.multiviewVideos.delete(id);
    preview.element.pause(); preview.element.removeAttribute('src'); preview.element.load();
  }
  releaseMultiview() {
    for (const id of this.multiviewVideos.keys()) this.releaseMultiviewVideo(id);
    this.multiviewInputs.clear();
  }
  programCueReady(gate: ProductionState['programCueGate']) {
    return programCueReady(gate, gate ? this.channelStates.get(gate.channelId) : undefined);
  }
  programCuesReady(gates: ProductionState['programCueGates']) {
    return programCuesReady(gates, id => this.channelStates.get(id));
  }
  sampleLevels() {
    for (const [id, input] of this.inputs) {
      if (!input.node) continue;
      input.analyser.getFloatTimeDomainData(input.samples);
      let peak = 0;
      for (const sample of input.samples) peak = Math.max(peak, Math.abs(sample));
      this.heldLevels.set(id, Math.max(this.heldLevels.get(id) ?? 0, Math.min(1, peak)));
    }
  }
  slideshowFrame(source: StudioSource, now = performance.now()): SlideshowFrameState | null {
    if (source.kind !== 'slideshow' || !source.slideshow?.slides.length) return null;
    let player = this.slideshows.get(source.id);
    if (!player) { player = new SlideshowPlayer(); this.slideshows.set(source.id, player); }
    const frame = player.sample(source, now);
    if (frame) for (const slideUrl of frame.preloadUrls) this.image(mediaAssetUrl(slideUrl));
    return frame;
  }
  slideshowNeedsMotion(source: StudioSource): boolean {
    if (source.kind !== 'slideshow') return false;
    const player = this.slideshows.get(source.id);
    if (player) return player.needsContinuousRender(source);
    return !!source.slideshow?.slides.length && !source.playback?.paused;
  }
  status() {
    this.trimArtwork();
    const sources: Record<string, 'ready' | 'missing' | 'loading' | 'error'> = {}, levels: Record<string, number> = {}, sourceErrors: Record<string, string> = {}, backgroundErrors: Record<string, string> = {};
    for (const [id, input] of this.inputs) {
      const kind = input.source.kind;
      if (kind === 'slideshow') {
        const slides = input.source.slideshow?.slides ?? [];
        if (!slides.length) {
          sources[id] = 'error';
          sourceErrors[id] = 'Add at least one image to this slideshow.';
        } else {
          const images = slides.map(slide => this.images.get(mediaAssetUrl(slide.url))?.image);
          const firstLoaded = images.some(img => img?.complete && img.naturalWidth > 0);
          const anyFailed = images.some(img => img?.complete && !img.naturalWidth);
          sources[id] = anyFailed && !firstLoaded ? 'error' : firstLoaded ? 'ready' : 'loading';
          if (anyFailed) sourceErrors[id] = 'One or more slideshow images could not load.';
        }
        levels[id] = 0;
        continue;
      }
      const live = kind === 'camera' || kind === 'microphone' || kind === 'screen';
      sources[id] = input.preparingVideo && input.element instanceof HTMLMediaElement && input.element.readyState < 2 ? 'loading' : input.error ? 'error' : live ? liveInputStatus(kind, input.stream, input.element instanceof HTMLVideoElement ? input.element : null) :
        input.element instanceof HTMLMediaElement ? input.element.readyState >= 2 ? 'ready' : 'loading' :
        input.element instanceof HTMLImageElement ? input.element.complete && input.element.naturalWidth > 0 ? 'ready' : 'loading' : 'ready';
      if (input.element instanceof HTMLImageElement && input.element.complete && !input.element.naturalWidth) sources[id] = 'error';
      if (input.error) sourceErrors[id] = input.error;
      levels[id] = this.heldLevels.get(id) ?? 0;
    }
    for (const layer of this.activeLayerBackgrounds) {
      const background = layer.mediaBackground;
      if (!background) continue;
      const image = background.kind === 'image' ? this.images.get(mediaAssetUrl(background.url))?.image : undefined;
      const error = background.kind === 'video' ? this.backgrounds.error(layer)
        : image?.complete && !image.naturalWidth ? 'Background image could not load. Choose another image.' : undefined;
      if (error) backgroundErrors[background.url] = error;
    }
    this.heldLevels.clear();
    return { sources, levels, sourceErrors, backgroundErrors };
  }
  private dispose(input: MediaInput) {
    input.stopStreamEvents?.(); input.stopStreamEvents = undefined;
    this.clearElement(input);
    input.node?.disconnect(); input.gain.disconnect(); input.delay.disconnect(); input.analyser.disconnect();
  }
  close() { this.stopWs(); this.releaseMultiview(); this.backgrounds.close(); for (const input of this.inputs.values()) this.dispose(input); this.inputs.clear(); this.slideshows.clear(); this.images.clear(); }
}
