/** Said beside every Loop switch. */
export const LOOP_HINT = 'Starts again when it ends. Without Loop it plays once, from the beginning each time it goes to Program or a screen.';

export type Player = Pick<HTMLVideoElement, 'ended' | 'paused' | 'seeking' | 'currentTime'> & Partial<Pick<HTMLVideoElement, 'duration' | 'readyState' | 'loop'>>;

/** A video in the picture of Program or of a screen, or behind one of its layers. */
export interface ProgramVideo {
  element: Player;
  loop: boolean;
  /** False while nobody can see it: its layer waits for its entrance, or its presentation is blanked. */
  entered: boolean;
  /** The operator stopped it where it is. */
  paused: boolean;
  /** The audience is already in the middle of it: its sound is on Program, or it keeps pace with a presentation on Auto. */
  underWay: boolean;
  /** A timer shows it just now. Unlike a Take, that starts it again where it is already and has played out. */
  again?: boolean;
  /** A workflow waits for its end, so in this showing it plays once from here, whatever Loop and everything else says. */
  once?: { run: string; fromMs: number };
  /** It can't be played. */
  failed?: boolean;
  /** It is only behind a layer. */
  backdrop?: boolean;
  play(): void;
  pause(): void;
}

interface Showing { rewoundAt: number | null; waiting: boolean; video: ProgramVideo }

// A rewind takes a frame or two. A slow disk must not hold a picture for longer than this.
const REWIND_LIMIT_MS = 500;
// What a workflow shows may have to be loaded first. Until then the picture before it is better than a black one.
const FIRST_PICTURE_LIMIT_MS = 2000;
const empty = (element: Player) => element.readyState !== undefined && element.readyState < 2;

/**
 * A video without Loop starts from the beginning each time it goes to Program. Its player runs on unseen
 * once a scene or a slide has it, so without this Program would show its middle or its last frame. The
 * screens with a scene of their own have one of these together, because a video has one player everywhere:
 * it starts when it comes to the first of them, and what is on Program is left to Program (`master`).
 */
export class ProgramVideos {
  private readonly showing = new Map<Player, Showing>();
  constructor(private readonly master?: ProgramVideos) {}

  has(element: Player) { return this.showing.has(element); }
  /** While it is on its way back to the beginning it still shows the picture it stopped on, so whatever has it keeps its own. */
  returning(element: Player) {
    const showing = this.showing.get(element);
    return !!showing?.video.entered && showing.rewoundAt !== null;
  }

  /** Called before every frame with all videos in the picture. False while one of them is on its way back. */
  update(videos: Iterable<ProgramVideo>, now: number): boolean {
    // One player can fill several layers. It has entered once the first of them has.
    const current = new Map<Player, ProgramVideo>();
    for (const video of videos) {
      const same = current.get(video.element);
      current.set(video.element, { ...video, entered: video.entered || !!same?.entered, again: video.again || same?.again, once: video.once ?? same?.once });
    }
    for (const [element, { waiting, video }] of this.showing) {
      if (current.has(element)) continue;
      this.showing.delete(element);
      // It left before anyone saw it, so it goes on as it did before.
      if (waiting && !this.master?.has(element)) video.play();
    }
    let ready = true;
    for (const [element, video] of current) {
      const anew = video.once ? video.once.run !== this.showing.get(element)?.video.once?.run : video.again && element.ended && !this.keepsItsPlace(video);
      if (anew) this.showing.delete(element);
      const showing = this.showing.get(element) ?? this.begin(video, now);
      showing.video = video;
      if (showing.waiting && video.entered) { showing.waiting = false; if (!this.master?.has(element)) video.play(); }
      if (showing.rewoundAt !== null && (!element.seeking && !(video.once && empty(element))
        || now - showing.rewoundAt > (video.once ? FIRST_PICTURE_LIMIT_MS : REWIND_LIMIT_MS))) showing.rewoundAt = null;
      if (this.returning(element)) ready = false;
    }
    return ready;
  }

  private keepsItsPlace({ element, loop, paused, underWay, once }: ProgramVideo) {
    return paused || !once && (loop || underWay && !element.ended) || !!this.master?.has(element);
  }

  private begin(video: ProgramVideo, now: number): Showing {
    const { element, once } = video, showing: Showing = { rewoundAt: null, waiting: false, video };
    this.showing.set(element, showing);
    if (this.keepsItsPlace(video)) {
      // Program may have sent it back just now.
      if (this.master && element.seeking) showing.rewoundAt = now;
      return showing;
    }
    // Never quite to its end: play() on a video that has ended would begin it again.
    const from = once ? Math.max(0, Math.min(once.fromMs / 1000, (element.duration || Infinity) - .3)) : 0;
    if (element.ended || Math.abs(element.currentTime - from) > (once ? .05 : 0)) { element.currentTime = from; showing.rewoundAt = now; }
    else if (once && empty(element)) showing.rewoundAt = now;
    // Until it can be seen it stands at its beginning, silent.
    if (!video.entered) { showing.waiting = true; video.pause(); }
    // Not begun and paused, it waits for its entrance on a screen.
    else if (showing.rewoundAt !== null || element.paused) video.play();
    return showing;
  }
}
