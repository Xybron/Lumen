import type { VideoShowings as Report } from '../../../../shared/workflows';
import type { Player, ProgramVideo } from './program-videos';

/** While its content is on the way, a picture has no video yet. */
const EMPTY_MS = 3000;
/** Some players stumble once as they begin. */
const FAILED_MS = 700;
/** A video that stands still this long, and that nobody stopped, is loading. */
const STUCK_MS = 1500;

/** The videos that the end of a picture is about: its own before one behind a layer, and among them what plays once
 * before what goes round. A film over moving clouds is over when the film is. */
export function leadingVideos(videos: readonly ProgramVideo[]): ProgramVideo[] {
  const own = videos.filter(video => !video.backdrop), found = own.length ? own : [...videos], once = found.filter(video => !video.loop);
  return once.length ? once : found;
}

/** A picture whose end a workflow waits for. `videos` is null until it is there. */
export interface OncePicture { run: string; videos: readonly ProgramVideo[] | null }
interface Showing {
  run: string; state: Report[string]['state']; atMs: number; leftMs: number | null;
  emptyAt: number | null; failedAt: number | null; movedAt: number;
  at: Map<Player, number>; over: Set<Player>;
}

/** Keeps the videos that a workflow waits for from going round, and says where they are and when they have ended. */
export class VideoShowings {
  private readonly showings = new Map<string, Showing>();
  private readonly once = new Map<Player, ProgramVideo>();
  /** They may go round again, once nobody sees their last picture any more. */
  private readonly freed = new Map<Player, ProgramVideo>();

  has(element: Player) { return this.once.has(element); }

  /** Before every frame, with the pictures by 'program' and the screens' ids. `onProgram` has videos that Program shows
   * in its own way: their Loop is left alone. `leaving` ones only fade out. True when a workflow has to hear at once. */
  update(pictures: ReadonlyMap<string, OncePicture>, now: number, { onProgram, leaving }: { onProgram: ReadonlySet<Player>; leaving: ReadonlySet<Player> }): boolean {
    let news = false;
    const once = new Map<Player, ProgramVideo>();
    for (const [place, { run }] of this.showings) if (pictures.get(place)?.run !== run) this.showings.delete(place);
    for (const [place, { run, videos }] of pictures) {
      let showing = this.showings.get(place);
      if (!showing) this.showings.set(place, showing = { run, state: 'loading', atMs: 0, leftMs: null, emptyAt: null, failedAt: null, movedAt: now, at: new Map(), over: new Set() });
      const before = showing.state;
      if (before !== 'ended') showing.state = this.look(showing, videos, now);
      if (showing.state !== before && ['ended', 'error'].includes(showing.state)) news = true;
      for (const video of videos ?? []) if (place === 'program' || !onProgram.has(video.element)) once.set(video.element, video);
    }
    for (const [element, video] of this.once) if (!once.has(element)) { this.once.delete(element); element.loop = video.loop; this.freed.set(element, video); }
    for (const [element, video] of once) { this.once.set(element, video); this.freed.delete(element); element.loop = false; }
    for (const [element, video] of this.freed) {
      if (leaving.has(element)) continue;
      this.freed.delete(element);
      if (video.loop && element.ended && !video.paused) video.play();
    }
    return news;
  }

  private look(showing: Showing, videos: readonly ProgramVideo[] | null, now: number): Showing['state'] {
    if (!videos) return 'loading';
    if (!videos.length) { showing.emptyAt ??= now; return now - showing.emptyAt >= EMPTY_MS ? 'none' : 'loading'; }
    showing.emptyAt = null;
    const playable = videos.filter(video => !video.failed);
    if (!playable.length) { showing.failedAt ??= now; return now - showing.failedAt >= FAILED_MS ? 'error' : 'loading'; }
    showing.failedAt = null;
    let longest = -1, stopped = false, waiting = false;
    for (const { element, paused, entered } of playable) {
      const at = element.currentTime * 1000, before = showing.at.get(element);
      showing.at.set(element, at);
      // One that Program keeps going round has ended when it begins again.
      if (!element.seeking && (element.ended || element.loop && before !== undefined && at + 1000 < before)) showing.over.add(element);
      if (showing.over.has(element)) continue;
      if (at !== before) showing.movedAt = now;
      stopped ||= paused; waiting ||= !entered;
      const left = element.duration && Number.isFinite(element.duration) ? Math.max(0, element.duration * 1000 - at) : Infinity;
      if (left > longest) { longest = left; showing.atMs = at; showing.leftMs = left === Infinity ? null : left; }
    }
    if (longest < 0) { showing.atMs += showing.leftMs ?? 0; showing.leftMs = 0; return 'ended'; }
    if (stopped) return 'paused';
    return waiting || now - showing.movedAt >= STUCK_MS ? 'loading' : 'playing';
  }

  /** For the station. Nothing while no workflow waits for a video. */
  status(): Report | undefined {
    if (!this.showings.size) return undefined;
    return Object.fromEntries([...this.showings].map(([place, { run, state, atMs, leftMs }]) => [place, { run, state, atMs: Math.round(atMs), leftMs: leftMs === null ? null : Math.round(leftMs) }]));
  }
}
