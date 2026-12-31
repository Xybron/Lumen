import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { atomicWriteJson } from './atomic.js';
import { animationPresetNameKey, initialProduction, ProductionSchema } from './production-schema.js';
import type { ProductionState, StudioCommand, StudioOutput, StudioScene, StudioSource } from '../../shared/production.js';
import { programChannelVisible } from '../../shared/program-channel.js';
import { channelFullScreenScene, channelLayerArea, channelProgramScene, channelSceneName, fullScreenChannelScene, linkedChannelScene, sceneHasChannel } from '../../shared/channel-scenes.js';
import { withNewFonts, withoutNewFonts, type KeptFonts } from '../../shared/production-fonts.js';
import { timerRunId } from '../../shared/timers.js';
import type { MediaTransitionSnapshot } from './media-usage.js';

export class ProductionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// A separate revisioned document: legacy whole-deck saves cannot overwrite a
// Studio edit. Every mutation is serialized and checked against its base revision.
export class ProductionStore {
  private state!: ProductionState;
  private chain: Promise<unknown> = Promise.resolve();
  private mediaTransitions: MediaTransitionSnapshot[] = [];
  /** The revision before the first of the phone changes that nothing else has followed. Phones
   * change what Program shows and Main audio, never the document people edit in Studio, so
   * whatever an operator started before them still applies. Otherwise a phone's cut would
   * refuse the operator's own, and the slider they are dragging. */
  private phonesSince: number | null = null;
  /** What phones set on Main audio since then: an older document must not undo it. */
  private phoneAudio: { revision: number; sourceId: string; patch: { muted?: boolean; volume?: number } }[] = [];
  private listeners = new Set<(state: ProductionState) => void>();
  /** What production-fonts.json says now. */
  private savedFonts = '{}';
  subscribe(listener: (state: ProductionState) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  /** The change is saved by now, so a listener that fails can't undo it, or keep it from the others. */
  private publish() {
    const state = this.get();
    for (const tell of [this.changed, ...this.listeners]) try { tell(state); } catch (error) { console.error('[studio] A listener failed:', error); }
  }
  constructor(private dir: string, private changed: (state: ProductionState) => void = () => {},
    private cueGates: (channelIds: string[]) => Promise<NonNullable<ProductionState['programCueGates']>> = async () => [],
    private rendererActive: () => boolean = () => false,
    private assertProduction: () => void = () => {}) {}
  async init() {
    await fs.mkdir(this.dir, { recursive: true });
    try {
      const plain = JSON.parse(await fs.readFile(path.join(this.dir, 'production.json'), 'utf8')), kept = await this.readFonts();
      // Fonts are never worth a station that does not start: without a usable list the scenes open in their nearest ones.
      const complete = ProductionSchema.safeParse(withNewFonts(plain, kept));
      this.state = complete.success ? complete.data : ProductionSchema.parse(plain);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      this.state = initialProduction();
      if (process.env.LUMEN_DISTRIBUTION === '1') {
        this.state.scenes = [{ id: 'scene_main', name: 'Main', background: '#101112', layers: [] }];
        this.state.previewSceneId = 'scene_main';
      }
      await this.write(this.state);
    }
  }
  private async readFonts(): Promise<KeptFonts> {
    try {
      const kept = JSON.parse(await fs.readFile(path.join(this.dir, 'production-fonts.json'), 'utf8')) as KeptFonts;
      this.savedFonts = JSON.stringify(kept);
      return kept && typeof kept === 'object' ? kept : {};
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.savedFonts = '';
      return {};
    }
  }
  /** The scenes as every Lumen can read them. Fonts from the library go beside them, and there first:
   * a choice that no scene has yet does nothing, a scene without its choice would show another font. */
  private async write(state: ProductionState) {
    const { plain, kept } = withoutNewFonts(state), fonts = JSON.stringify(kept);
    if (fonts !== this.savedFonts) { await atomicWriteJson(path.join(this.dir, 'production-fonts.json'), kept); this.savedFonts = fonts; }
    await atomicWriteJson(path.join(this.dir, 'production.json'), plain);
  }
  get(): ProductionState { return structuredClone(this.state); }
  /** Outgoing fade frames remain in the compositor briefly after a Take. */
  mediaTransitionSnapshots(): MediaTransitionSnapshot[] {
    this.mediaTransitions = this.mediaTransitions.filter(snapshot => snapshot.expiresAt > Date.now());
    return structuredClone(this.mediaTransitions);
  }
  releaseMediaTransitions(revision?: number): void {
    if (revision === undefined) { this.mediaTransitions = []; return; }
    if (!Number.isSafeInteger(revision) || revision > this.state.revision || revision < 0) return;
    this.mediaTransitions = this.mediaTransitions.filter(snapshot => snapshot.revision === undefined || snapshot.revision > revision);
  }
  /** The transfer coordinator publishes only after all other stores commit. */
  withTransferLock<T>(operation: (session: { state: ProductionState; file: string; fontsFile: string; replaceSync(state: ProductionState): void; publish(): void }) => Promise<T>): Promise<T> {
    const run = this.chain.then(() => operation({ state: this.get(), file: path.join(this.dir, 'production.json'), fontsFile: path.join(this.dir, 'production-fonts.json'),
      // The transfer has written both files itself.
      replaceSync: state => { this.state = structuredClone(state); this.savedFonts = ''; this.phonesSince = null; this.phoneAudio = []; }, publish: () => this.publish() }));
    this.chain = run.catch(() => {});
    return run;
  }
  /** A phone passes no revision: it works from the newest state, and its `phone` says afterwards
   * whether the change left the edited document alone (see phonesSince). */
  private mutate(revision: number | null, fn: (draft: ProductionState) => void | boolean | Promise<void | boolean>, commit?: () => void, phone?: () => boolean) {
    const run = this.chain.then(async () => {
      const onlyPhonesSince = revision !== null && this.phonesSince !== null && revision >= this.phonesSince && revision < this.state.revision;
      if (revision !== null && revision !== this.state.revision && !onlyPhonesSince) throw new ProductionError(409, 'Studio changed on another device. Your view has been refreshed; please retry.');
      const next = this.get();
      // A channel already present in Program needs a content update only. Keep
      // the production revision and animation run IDs stable in that case.
      if (await fn(next) === false) { commit?.(); return this.get(); }
      next.revision++;
      next.updatedAt = new Date().toISOString();
      const parsed = ProductionSchema.safeParse(next);
      if (!parsed.success) throw new ProductionError(422, parsed.error.issues[0].message);
      await this.write(parsed.data);
      try { commit?.(); }
      catch (error) {
        // The cue store is revisioned independently. If its final synchronous
        // check rejects, restore the unpublished production document as well.
        await this.write(this.state);
        throw error;
      }
      if ((this.state.program || this.state.channelInsert) && parsed.data.programTransition
        && this.state.programTransition?.id !== parsed.data.programTransition.id
        && (this.rendererActive() || parsed.data.programTransition.kind === 'fade')) {
        this.mediaTransitions.push({ program: structuredClone(this.state.program), channelInsert: structuredClone(this.state.channelInsert), sources: structuredClone(this.state.sources),
          revision: parsed.data.revision,
          // Cue gating can delay the actual fade indefinitely. While an engine
          // exists only its settled heartbeat proves outgoing media released.
          expiresAt: this.rendererActive() ? Infinity : Date.now() + parsed.data.programTransition.durationMs + 150 });
      }
      if (phone?.()) this.phonesSince ??= this.state.revision;
      else { this.phonesSince = null; this.phoneAudio = []; }
      this.state = parsed.data;
      this.publish();
      return this.get();
    });
    this.chain = run.catch(() => {});
    return run;
  }
  private productionAllowed() {
    try { this.assertProduction(); return true; } catch { return false; }
  }
  save(input: ProductionState) {
    return this.mutate(input.revision, draft => {
      // Program changes only through a deliberate Take, never through an
      // inspector save. A pinned screen follows its scene's saved edits, so
      // a confidence monitor gets bigger text at once, unless the screen holds
      // them until Update scene re-routes it. Either way its copy comes from
      // the saved scene, never from the client's copy, and its run is kept,
      // so following an edit never replays an entrance.
      // The station animation library likewise changes only through its commands;
      // legacy clients or stale/forged whole-document saves cannot replace it.
      const previous = new Map(draft.outputs.map(o => [o.id, o]));
      draft.scenes = input.scenes;
      draft.sources = input.sources;
      for (const change of this.phoneAudio) {
        const source = change.revision > input.revision && draft.sources.find(item => item.id === change.sourceId);
        if (source) Object.assign(source.audio, change.patch);
      }
      // Links change only through their command, but a deleted scene takes
      // its link with it: the next Send to Program picks or makes another.
      const sceneIds = new Set(draft.scenes.map(scene => scene.id));
      const links = draft.channelScenes?.filter(link => sceneIds.has(link.sceneId));
      if (links?.length) draft.channelScenes = links;
      else delete draft.channelScenes;
      draft.previewSceneId = input.previewSceneId;
      draft.masterVolume = input.masterVolume;
      draft.masterMuted = input.masterMuted;
      // Following an edit changes a picture, like Update scene, so it waits
      // while production is unavailable; the next save then catches up.
      const follow = this.productionAllowed();
      draft.outputs = input.outputs.map(o => {
        const committed = previous.get(o.id);
        const output = {
          ...o, mode: committed?.mode ?? 'program',
          scene: committed?.scene ?? null, blanked: committed?.blanked ?? false,
        };
        if (!output.holdEdits) delete output.holdEdits;
        if (committed?.sceneRunId) output.sceneRunId = committed.sceneRunId;
        else delete output.sceneRunId;
        // A deleted scene leaves the screen its last copy.
        const edited = follow && output.mode === 'scene' && !output.holdEdits
          ? draft.scenes.find(scene => scene.id === output.scene?.id) : undefined;
        if (edited) output.scene = structuredClone(edited);
        return output;
      });
    });
  }
  command(revision: number, command: StudioCommand, authorize: () => void = () => {}) {
    const caller = authorize;
    // Settings that never start a picture of their own stay editable while
    // production is unavailable, like any inspector change.
    authorize = () => { if (!['set-transition-settings', 'set-layer-tracking', 'link-channel-scene'].includes(command.type)) this.assertProduction(); caller(); };
    return this.mutate(revision, async draft => {
      authorize();
      if (command.type === 'take') {
        const scene = draft.scenes.find(s => s.id === command.sceneId);
        if (!scene) throw new ProductionError(404, 'Scene not found.');
        await this.takeScene(draft, scene, command);
      } else if (command.type === 'link-channel-scene') {
        const links = (draft.channelScenes ?? []).filter(link => link.channelId !== command.channelId);
        if (command.sceneId) {
          const scene = draft.scenes.find(item => item.id === command.sceneId);
          if (!scene) throw new ProductionError(404, 'This scene was deleted. Choose another scene.');
          if (!sceneHasChannel(draft, scene, command.channelId)) throw new ProductionError(422, 'Choose a scene that shows this channel.');
          links.push({ channelId: command.channelId, sceneId: scene.id });
        }
        if (links.length) draft.channelScenes = links;
        else delete draft.channelScenes;
      } else if (command.type === 'set-main-audio') {
        const source = command.sourceId ? draft.sources.find(source => source.id === command.sourceId) : null;
        if (command.sourceId && !source) throw new ProductionError(404, 'Main audio source not found.');
        if (source?.kind === 'image' || source?.kind === 'slideshow') throw new ProductionError(422, 'An image or slideshow cannot supply main audio.');
        const previous = draft.sources.find(source => source.id === draft.mainAudioSourceId);
        if (previous && previous.id !== source?.id) previous.audio.muted = true;
        if (source) source.audio.muted = false;
        draft.mainAudioSourceId = source?.id ?? null;
      } else if (command.type === 'set-transition-settings') {
        draft.morphOnFade = command.morphOnFade;
      } else if (command.type === 'set-layer-tracking') {
        const layer = draft.scenes.find(scene => scene.id === command.sceneId)?.layers.find(item => item.id === command.layerId);
        if (!layer) throw new ProductionError(404, 'The selected layer is no longer available.');
        if (layer.locked) throw new ProductionError(409, 'Unlock this layer before changing speaker tracking.');
        // Following the speaker moves the camera's framing rather than the
        // design, like steering a robotic camera: it changes at once wherever
        // this scene is live, without taking the scene again.
        const live = [draft.program, ...draft.outputs.map(output => output.scene)]
          .filter(scene => scene?.id === command.sceneId)
          .map(scene => scene?.layers.find(item => item.id === layer.id && item.kind === layer.kind && item.sourceId === layer.sourceId));
        for (const target of [layer, ...live]) {
          if (!target) continue;
          if (command.tracking) target.tracking = { ...command.tracking };
          else delete target.tracking;
        }
      } else if (command.type === 'clear-program') {
        if (!draft.program && !draft.channelInsert) return false;
        draft.program = null;
        delete draft.programTransition;
        delete draft.channelInsert;
        delete draft.programCueGate;
        delete draft.programCueGates;
      } else if (command.type === 'remove-source') {
        const source = draft.sources.find(item => item.id === command.sourceId);
        if (!source) throw new ProductionError(404, 'This source was already removed. Refresh Studio and try again.');
        const removeLayers = (scene: NonNullable<ProductionState['program']>) => {
          scene.layers = scene.layers.filter(layer => layer.sourceId !== source.id);
        };
        draft.sources = draft.sources.filter(item => item.id !== source.id);
        for (const scene of draft.scenes) removeLayers(scene);
        const programUsedSource = !!draft.program?.layers.some(layer => layer.sourceId === source.id);
        if (draft.program) {
          removeLayers(draft.program);
          if (programUsedSource && !draft.program.layers.length) {
            draft.program = null;
            delete draft.programTransition;
            delete draft.channelInsert;
            delete draft.programCueGate;
            delete draft.programCueGates;
          } else if (programUsedSource) {
            draft.programTransition = { id: randomUUID(), kind: 'cut', durationMs: 0 };
          }
        }
        for (const output of draft.outputs) if (output.scene) removeLayers(output.scene);
        if (draft.mainAudioSourceId === source.id) draft.mainAudioSourceId = null;
        if (draft.channelInsert?.sourceId === source.id) delete draft.channelInsert;
        if (source.channelId && !draft.program?.layers.some(layer => draft.sources.some(item => item.id === layer.sourceId && item.channelId === source.channelId))) {
          if (draft.programCueGate?.channelId === source.channelId) delete draft.programCueGate;
          if (draft.programCueGates) draft.programCueGates = draft.programCueGates.filter(gate => gate.channelId !== source.channelId);
        }
      } else if (command.type === 'route' || command.type === 'blank') {
        const output = draft.outputs.find(o => o.id === command.outputId);
        if (!output) throw new ProductionError(404, 'Output not found.');
        if (command.type === 'blank') output.blanked = command.blanked;
        else {
          const scene = command.sceneId ? draft.scenes.find(s => s.id === command.sceneId) : null;
          if (command.sceneId && !scene) throw new ProductionError(404, 'Scene not found.');
          this.showOnScreen(output, scene ?? null, randomUUID());
        }
      } else {
        const presets = draft.animationPresets ??= [];
        if (command.type === 'delete-animation-preset') {
          const index = presets.findIndex(preset => preset.id === command.presetId);
          if (index === -1) throw new ProductionError(404, 'Animation preset not found.');
          presets.splice(index, 1);
          return;
        }
        const name = command.name.trim();
        const preset = command.type === 'rename-animation-preset'
          ? presets.find(preset => preset.id === command.presetId) : undefined;
        if (command.type === 'rename-animation-preset' && !preset) throw new ProductionError(404, 'Animation preset not found.');
        if (presets.some(other => other.id !== preset?.id && animationPresetNameKey(other.name) === animationPresetNameKey(name))) {
          throw new ProductionError(409, 'An animation preset with this name already exists. Choose another name.');
        }
        const now = new Date().toISOString();
        if (preset) {
          preset.name = name;
          preset.updatedAt = now;
        } else if (command.type === 'save-animation-preset') {
          if (presets.length >= 100) throw new ProductionError(409, 'The animation library is full. Delete a preset before saving another.');
          presets.push({
            id: randomUUID(), name,
            animation: { ...structuredClone(command.animation), enabled: true, preset: 'custom' },
            createdAt: now, updatedAt: now,
          });
        }
      }
    }, authorize);
  }

  /** A screen shows its own scene, or what Program shows. */
  private showOnScreen(output: StudioOutput, scene: StudioScene | null, runId: string) {
    output.mode = scene ? 'scene' : 'program';
    output.scene = structuredClone(scene);
    if (scene) output.sceneRunId = runId;
    else delete output.sceneRunId;
  }

  private async takeScene(draft: ProductionState, scene: StudioScene, command: { transition?: 'cut' | 'fade'; durationMs?: number; swapPreview?: boolean; runId?: string }) {
    const previousProgramId = draft.program?.id;
    const sourceIds = new Set(scene.layers.filter(layer => layer.kind === 'source' && layer.visible && layer.opacity > 0
      && layer.x < 100 && layer.y < 100 && layer.x + layer.width > 0 && layer.y + layer.height > 0).map(layer => layer.sourceId));
    const channels = [...new Set(draft.sources.filter(source => source.kind === 'channel' && sourceIds.has(source.id)).map(source => source.channelId!))];
    const gates = await this.cueGates(channels);
    draft.program = structuredClone(scene);
    delete draft.channelInsert;
    delete draft.programCueGate;
    if (gates.length) draft.programCueGates = gates;
    else delete draft.programCueGates;
    const kind = command.transition ?? 'cut';
    draft.programTransition = { id: command.runId ?? randomUUID(), kind, durationMs: kind === 'fade' ? command.durationMs ?? 300 : 0 };
    if (command.swapPreview) {
      // One revision/broadcast exchanges both buses. Do not restore the
      // committed snapshot over its saved draft or resurrect a deleted
      // scene. First/same-scene Takes keep the incoming scene in Preview.
      draft.previewSceneId = previousProgramId && draft.scenes.some(s => s.id === previousProgramId)
        ? previousProgramId : scene.id;
    }
  }

  /** Send to Program for one channel: its linked scene, else the scene that
   * shows it largest (which becomes the link), else a new full-screen scene.
   * One revision, so two operators can never make two scenes. Preview stays. */
  takeChannel(revision: number | null, request: { channel: { id: string; name: string }; transition?: 'cut' | 'fade'; durationMs?: number;
    fullScreen?: boolean; fallback?: { scene: StudioScene; sources: StudioSource[] }; runId?: string }, authorize: () => void = () => {}) {
    const caller = authorize;
    authorize = () => { this.assertProduction(); caller(); };
    let made = false;
    return this.mutate(revision, async draft => {
      authorize();
      const scenes = draft.scenes.length, unchanged = await this.showChannel(draft, request);
      made = draft.scenes.length !== scenes;
      return unchanged;
    }, authorize, () => revision === null && !made);
  }
  private async showChannel(draft: ProductionState, request: Parameters<ProductionStore['takeChannel']>[1]) {
    const { channel } = request;
    const scene = (request.fullScreen ? channelFullScreenScene(draft, channel.id) : channelProgramScene(draft, channel.id)?.scene)
      ?? this.addChannelScene(draft, channel, request.fallback);
    // A full-screen choice never replaces a scene the operator linked.
    const keep = request.fullScreen && !!linkedChannelScene(draft, channel.id);
    const linked = keep || draft.channelScenes?.some(link => link.channelId === channel.id && link.sceneId === scene.id);
    if (!linked) draft.channelScenes = [...(draft.channelScenes ?? []).filter(link => link.channelId !== channel.id), { channelId: channel.id, sceneId: scene.id }];
    // Pressing again while the scene is on Program must not replay its fade. A channel added to
    // the scene since then is missing from Program's copy, so that one is taken again.
    const missing = channelLayerArea(draft, scene, channel.id) > 0 && !programChannelVisible(draft, channel.id);
    // A timer or a workflow does take it again, so that its video plays again; the engine replays nothing else.
    if (draft.program?.id === scene.id && !draft.channelInsert && !missing && !request.runId) return linked ? false : undefined;
    await this.takeScene(draft, scene, { transition: request.transition, durationMs: request.durationMs, runId: request.runId });
  }

  /** A timer's or a workflow's own cut. Like a phone's it starts from the newest state: someone saving in
   * Studio at that moment neither refuses it, nor has their own change refused by it. */
  automaticTake(sceneId: string, authorize: () => void, runId = timerRunId(randomUUID())) {
    const allow = () => { this.assertProduction(); authorize(); };
    return this.mutate(null, async draft => {
      allow();
      await this.takeScene(draft, this.timerScene(draft, sceneId), { transition: 'cut', runId });
    }, allow, () => true);
  }
  private timerScene(draft: ProductionState, sceneId: string) {
    const scene = draft.scenes.find(item => item.id === sceneId);
    if (!scene) throw new ProductionError(404, 'The chosen scene was deleted. Choose another one under After timer.');
    return scene;
  }
  /** The same for one screen, as if someone had chosen this under Your screens: a scene, the scene that shows
   * a presentation, or null for what Program shows. Program, Preview and a blanked screen stay as they are. */
  automaticRoute(outputId: string, shows: { sceneId: string } | { channel: { id: string; name: string } } | null, authorize: () => void, runId = timerRunId(randomUUID())) {
    const allow = () => { this.assertProduction(); authorize(); };
    let made = false;
    return this.mutate(null, draft => {
      allow();
      const output = draft.outputs.find(item => item.id === outputId);
      if (!output) throw new ProductionError(404, 'The chosen screen was removed. Choose another one under After timer.');
      const scenes = draft.scenes.length;
      const scene = !shows ? null : 'sceneId' in shows ? this.timerScene(draft, shows.sceneId)
        : channelProgramScene(draft, shows.channel.id)?.scene ?? this.addChannelScene(draft, shows.channel);
      made = draft.scenes.length !== scenes;
      this.showOnScreen(output, scene, runId);
    }, allow, () => !made);
  }

  // ── Phones ──────────────────────────────────────────────────────────────────
  // `allow` sees the state each change starts from, first and again as it is saved. It throws
  // when this phone may not do it, or when Program is no longer what the person saw.
  /** Program changes; Studio's Preview stays where the operator put it. */
  remoteTake(request: { sceneId: string; transition: 'cut' | 'fade'; durationMs?: number }, allow: (state: Readonly<ProductionState>) => void) {
    const authorize = () => { this.assertProduction(); allow(this.state); };
    return this.mutate(null, async draft => {
      authorize();
      const scene = draft.scenes.find(item => item.id === request.sceneId);
      if (!scene) throw new ProductionError(404, 'Scene not found.');
      // Someone who heard no answer taps again. That must not replay the scene's entrance on air.
      if (!draft.channelInsert && isDeepStrictEqual(draft.program, scene)) return false;
      await this.takeScene(draft, scene, { transition: request.transition, durationMs: request.durationMs });
    }, authorize, () => true);
  }
  /** Shows the scene this channel is in. A phone never adds to Studio's scene list. */
  remoteTakeChannel(request: { channelId: string; transition: 'cut' | 'fade'; durationMs?: number }, allow: (state: Readonly<ProductionState>) => void) {
    const authorize = () => { this.assertProduction(); allow(this.state); };
    return this.mutate(null, async draft => {
      authorize();
      const scene = channelProgramScene(draft, request.channelId)?.scene;
      if (!scene) throw new ProductionError(404, 'Show this channel on Program once from the computer first.');
      if (draft.program?.id === scene.id && !draft.channelInsert) return false;
      await this.takeScene(draft, scene, { transition: request.transition, durationMs: request.durationMs });
    }, authorize, () => true);
  }
  remoteAudio(request: { sourceId: string; muted?: boolean; volume?: number }, allow: (state: Readonly<ProductionState>) => void) {
    const { sourceId, muted, volume } = request, patch = { ...(muted !== undefined && { muted }), ...(volume !== undefined && { volume }) };
    let changed = false;
    return this.mutate(null, draft => {
      allow(this.state);
      const main = draft.sources.find(source => source.id === draft.mainAudioSourceId);
      if (!main) throw new ProductionError(409, 'Choose Main audio in Studio first.');
      if (main.id !== sourceId) throw new ProductionError(409, 'Main audio changed on the computer. Check it, then try again.');
      changed = (muted ?? main.audio.muted) !== main.audio.muted || (volume ?? main.audio.volume) !== main.audio.volume;
      if (!changed) return false;
      Object.assign(main.audio, patch);
    }, () => {
      allow(this.state);
      if (!changed) return;
      const replaced = (old: typeof this.phoneAudio[number]) => old.sourceId === sourceId && Object.keys(old.patch).every(key => key in patch);
      this.phoneAudio = [...this.phoneAudio.filter(old => !replaced(old)), { revision: this.state.revision + 1, sourceId, patch }];
    }, () => true);
  }

  private addChannelScene(draft: ProductionState, channel: { id: string; name: string }, fallback?: { scene: StudioScene; sources: StudioSource[] }) {
    if (draft.scenes.length >= 60) throw new ProductionError(409, 'This station already has 60 scenes. Delete a scene in Studio, then send again.');
    if (fallback) {
      // Lumen's full-screen template, built by the browser. It may add only
      // this channel's own source, and must actually show the channel.
      const known = new Set(draft.sources.map(source => source.id));
      const added = fallback.sources.filter(source => !known.has(source.id));
      if (added.some(source => source.kind !== 'channel' || source.channelId !== channel.id)) throw new ProductionError(422, 'A full-screen channel scene can add only that channel.');
      if (draft.sources.length + added.length > 40) throw new ProductionError(409, 'The source library is full (40 sources). Remove an unused source in Studio, then send again.');
      if (draft.scenes.some(scene => scene.id === fallback.scene.id)) throw new ProductionError(409, 'Studio changed on another device. Your view has been refreshed; please retry.');
      const scene = { ...structuredClone(fallback.scene), name: channelSceneName(channel.name) };
      const sources = [...draft.sources, ...added.map(source => ({ ...structuredClone(source), audio: { ...source.audio, muted: true } }))];
      if (!channelLayerArea({ sources }, scene, channel.id)) throw new ProductionError(422, 'The full-screen scene must show this channel.');
      draft.sources = sources;
      draft.scenes.push(scene);
      return scene;
    }
    let source = draft.sources.find(item => item.kind === 'channel' && item.channelId === channel.id);
    if (!source) {
      if (draft.sources.length >= 40) throw new ProductionError(409, 'The source library is full (40 sources). Remove an unused source in Studio, then send again.');
      source = { id: `channel_${randomUUID()}`, name: channel.name.trim().slice(0, 100) || 'Channel', kind: 'channel', channelId: channel.id, loop: false,
        audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } };
      draft.sources.push(source);
    }
    const scene = fullScreenChannelScene(channel, source.id, prefix => `${prefix}_${randomUUID()}`);
    draft.scenes.push(scene);
    return scene;
  }

  /** @deprecated Internal legacy compatibility only; operator routes no longer expose channel takeovers. */
  channelProgram(revision: number, channel: { id: string; name: string }, mode: 'auto' | 'fullscreen', authorize: (routing: boolean) => void, commitCue?: () => void, expectedRevision?: number) {
    let routing = false;
    const channelName = channel.name.trim().slice(0,100) || 'Channel';
    return this.mutate(revision, draft => {
      if (!draft.program) throw new ProductionError(409, 'Take a Studio scene to Program before showing a channel.');
      const alreadyVisible = mode === 'auto' && programChannelVisible(draft, channel.id);
      const sameFullscreen = mode === 'fullscreen' && draft.channelInsert?.mode === 'fullscreen' && draft.channelInsert.channelId === channel.id;
      routing = !alreadyVisible && !sameFullscreen;
      authorize(routing);
      if (!routing) return false;
      if (expectedRevision !== undefined) draft.programCueGate = { channelId: channel.id, revision: expectedRevision };
      else delete draft.programCueGate;
      // A different fullscreen insert may be the only thing hiding an existing
      // live channel. Reveal that original layer instead of drawing a duplicate
      // over it (which would double translucent graphics and text).
      if (mode === 'auto' && draft.channelInsert && programChannelVisible({ ...draft, channelInsert: undefined }, channel.id)) {
        delete draft.channelInsert;
        return;
      }
      // Preserve the user's configured geometry if a hidden channel layer is
      // already part of the committed scene. Never edit that original layer.
      const matching = draft.program.layers.find(layer => layer.kind === 'source'
        && layer.x < 100 && layer.y < 100 && layer.x + layer.width > 0 && layer.y + layer.height > 0
        && draft.sources.some(source => source.id === layer.sourceId && source.kind === 'channel' && source.channelId === channel.id));
      let source = matching ? draft.sources.find(source => source.id === matching.sourceId) : draft.sources.find(source => source.kind === 'channel' && source.channelId === channel.id);
      const originalSource = source;
      // Channel video is decoded lazily when it is first painted. Reusing a
      // dormant, unmuted 'always' source for a visual insert could unexpectedly
      // start its soundtrack. Keep that source untouched and use a muted visual
      // copy instead. Follow sources remain silent unless the base already uses
      // them, so they are safe to reuse without changing the existing audio mix.
      if (source && !source.audio.muted && source.audio.mode === 'always') {
        source = draft.sources.find(candidate => candidate.kind === 'channel' && candidate.channelId === channel.id && candidate.audio.muted);
      }
      if (!source) {
        if (draft.sources.length >= 40) throw new ProductionError(409, 'The source library is full. Remove an unused source before showing this channel.');
        source = originalSource ? {
          ...structuredClone(originalSource), id: randomUUID(), name: `${channelName.slice(0,93)} visual`,
          audio: {...structuredClone(originalSource.audio), muted: true, mode: 'follow'},
        } : { id: randomUUID(), name: channelName, kind: 'channel', channelId: channel.id, loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } };
        draft.sources.push(source);
      }
      const fullscreen = mode === 'fullscreen';
      const layer = !fullscreen && matching ? { ...structuredClone(matching), id: randomUUID(), sourceId:source.id, visible: true, opacity: 1 } : {
        id: randomUUID(), name: channelName, kind: 'source' as const, sourceId: source.id,
        visible: true, locked: false, x: fullscreen ? 0 : 8, y: fullscreen ? 0 : 68,
        width: fullscreen ? 100 : 84, height: fullscreen ? 100 : 26,
        opacity: 1, fit: 'contain' as const, text: '', color: '#ffffff',
        background: fullscreen ? '#00000000' : '#11151be6', fontSize: 48,
        fontWeight: 500, align: fullscreen ? 'center' as const : 'left' as const,
        radius: fullscreen ? 0 : 16, channelStyle: fullscreen ? 'slide' as const : 'overlay' as const,
      };
      draft.channelInsert = { id: randomUUID(), channelId: channel.id, sourceId: source.id, mode: fullscreen ? 'fullscreen' : 'overlay', layer };
    }, () => { authorize(routing); commitCue?.(); });
  }

  returnToStudio(revision: number, insertId: string, authorize: () => void = () => {}) {
    return this.mutate(revision, draft => {
      authorize();
      if (!draft.channelInsert || draft.channelInsert.id !== insertId) throw new ProductionError(409, 'Program changed. Refresh before returning to Studio.');
      delete draft.channelInsert;
      delete draft.programCueGate;
    }, authorize);
  }
}
