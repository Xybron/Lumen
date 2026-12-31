import { computed, reactive } from 'vue';
import { fullScreenChannelScene } from '../../../shared/channel-scenes.js';
import { FOLLOW_PROGRAM } from '../../../shared/timers.js';
import { endingVideo, leadingVideos, sceneVideos, slideVideos } from '../../../shared/workflow-videos.js';
import type { StudioScene, StudioSource } from '../../../shared/production';
import type { CardVideo } from '../../../shared/workflow-videos';
import type { WorkflowCard, WorkflowShows } from '../../../shared/workflows';
import type { Channel, Item } from '@/types';
import { mediaUrl } from '@/lib/api';
import { probeVideoDurationMs } from '@/lib/media-duration';
import { mediaAssetUrl } from '@/lib/studio/media-library';
import { screenLabel } from '@/lib/timer-actions';
import { slideName } from '@/lib/workflow-words';
import { useContentStore } from '@/stores/content';
import { useStudioStore } from '@/stores/studio';

/** What a card shows, ready to be drawn by SceneThumbnail. Without a scene there is nothing to draw. */
export interface Shown { name: string; scene: StudioScene | null; sources: StudioSource[]; items?: Record<string, Item>; missing: string }
export interface SlideDeck { channel: Channel; slides: { item: Item; name: string }[] }

const SLIDE = 'workflow_slide';
/** How long a video is, by its file. Null when it can't be opened, which is looked at again after a while. */
const lengths = reactive(new Map<string, number | null>()), asked = new Set<string>();
function lengthOf(url: string) {
  if (!asked.has(url)) {
    asked.add(url);
    void probeVideoDurationMs(mediaAssetUrl(mediaUrl(url)!)).then(ms => { lengths.set(url, ms); if (ms === null) setTimeout(() => asked.delete(url), 20_000); });
  }
  return lengths.get(url);
}

/** The scenes, slides and screens that workflows are made of. */
export function useWorkflowShows() {
  const studio = useStudioStore(), content = useContentStore();
  const ready = computed(() => !!studio.state && content.loaded);
  const scenes = computed(() => new Map(studio.state?.scenes.map(scene => [scene.id, scene])));
  const sources = computed(() => new Map(studio.state?.sources.map(source => [source.id, source])));
  /** Program first. Its id is null, as on the cards. */
  const screens = computed(() => [{ id: null as string | null, name: 'Program' }, ...(studio.state?.outputs ?? []).map(({ id, name }) => ({ id: id as string | null, name: screenLabel(name) }))]);
  const decks = computed<SlideDeck[]>(() => content.channels.filter(channel => ['presentation', 'prayer', 'announcement', 'notes'].includes(channel.kind)).map(channel => {
    const items = content.playlistForChannel(channel.id)?.items ?? [];
    return { channel, slides: items.filter(item => item.type !== 'section' && (item.type !== 'notes' || !!item.body?.trim())).map(item => ({ item, name: slideName(items, item.id)! })) };
  }));

  const pictures = new WeakMap<Item, { scene: StudioScene; sources: StudioSource[]; items: Record<string, Item> }>();
  function slidePicture(channel: Channel, item: Item) {
    let picture = pictures.get(item);
    if (!picture) {
      const source: StudioSource = { id: SLIDE, name: channel.name, kind: 'channel', channelId: channel.id, loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } };
      pictures.set(item, picture = { scene: fullScreenChannelScene(channel, SLIDE, prefix => `${prefix}_${item.id}`), sources: [source], items: { [channel.id]: item } });
    }
    return picture;
  }
  const slideOf = ({ channelId, itemId }: { channelId: string; itemId: string }) => {
    const channel = content.channels.find(channel => channel.id === channelId), items = content.playlistForChannel(channelId)?.items ?? [];
    return { channel, items, item: items.find(item => item.id === itemId && item.type !== 'section') };
  };
  function shown(shows: WorkflowShows): Shown {
    const all = studio.state?.sources ?? [];
    if (!ready.value) return { name: '', scene: null, sources: all, missing: '' };
    if (shows.type === 'scene') {
      if (shows.sceneId === FOLLOW_PROGRAM) return { name: 'Follow Program', scene: studio.state!.program, sources: all, missing: '' };
      const scene = scenes.value.get(shows.sceneId);
      return scene ? { name: scene.name, scene, sources: all, missing: '' } : { name: 'Deleted scene', scene: null, sources: all, missing: 'Its scene was deleted.' };
    }
    const { channel, items, item } = slideOf(shows);
    if (!channel) return { name: 'Deleted slide', scene: null, sources: all, missing: 'Its presentation was deleted.' };
    return item ? { name: slideName(items, item.id)!, ...slidePicture(channel, item), missing: '' } : { name: 'Deleted slide', scene: null, sources: all, missing: 'Its slide was deleted.' };
  }

  const videosOf = (shows: WorkflowShows) => shows.type === 'slide' ? slideVideos(slideOf(shows).item) : sceneVideos(scenes.value.get(shows.sceneId)?.layers ?? [], id => sources.value.get(id));
  /** A scene that shows a presentation may come to a video. Which slide it is on then, nobody knows yet. */
  const may = (shows: WorkflowShows) => shows.type === 'scene' && !!scenes.value.get(shows.sceneId)?.layers.some(({ visible, sourceId }) => {
    const source = visible && sourceId ? sources.value.get(sourceId) : undefined;
    return source?.kind === 'channel' && !!content.playlistForChannel(source.channelId ?? '')?.items.some(item => item.background?.kind === 'video');
  });
  const video = (shows: WorkflowShows): CardVideo => { const found = videosOf(shows); return found.some(({ own }) => own) ? 'own' : found.length || may(shows) ? 'behind' : null; };
  /** Whether it has a video that ends by itself. */
  const ends = (shows: WorkflowShows) => !!endingVideo(videosOf(shows));
  /** How long it is until the last of its videos has ended. Undefined while that isn't known, null when one can't be opened. */
  function videoMs(shows: WorkflowShows): number | null | undefined {
    const times = leadingVideos(videosOf(shows)).filter(({ own, loop }) => own || !loop).map(({ url }) => lengthOf(url));
    return !times.length || times.includes(undefined) ? undefined : times.includes(null) ? null : Math.max(...times as number[]);
  }

  /** What stands in the way of showing this card, in words. */
  function problem(card: WorkflowCard): string {
    if (card.kind !== 'show' || !ready.value) return '';
    const { missing } = shown(card.shows);
    if (missing) return missing;
    if (card.outputId && !studio.state!.outputs.some(({ id }) => id === card.outputId)) return 'Its screen was removed.';
    if (videoMs(card.shows) === null) return 'Its video could not be opened.';
    if (card.shows.type !== 'scene' || studio.status.state !== 'running') return '';
    const { sceneId } = card.shows, errors = studio.status.sourceErrors;
    return scenes.value.get(sceneId)?.layers.filter(({ visible }) => visible).map(({ sourceId }) => sourceId ? errors[sourceId] : undefined).find(Boolean) ?? '';
  }
  const screenName = (id: string | null) => !id ? 'Program' : screens.value.find(screen => screen.id === id)?.name ?? (studio.state ? 'Removed screen' : 'Another screen');
  return { ready, scenes, screens, decks, shown, video, ends, videoMs, problem, screenName, slidePicture };
}
export type WorkflowShown = ReturnType<typeof useWorkflowShows>;
