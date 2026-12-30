/** Said beside every Loop switch. */
export const LOOP_HINT = 'Starts again when it ends. Without Loop it plays once, from the beginning each time it goes to Program or a screen.';

type Player = Pick<HTMLVideoElement, 'ended' | 'paused' | 'seeking' | 'currentTime'>;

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
  play(): void;
  pause(): void;
}

interface Showing { rewoundAt: number | null; waiting: boolean; video: ProgramVideo }

// A rewind takes a frame or two. A slow disk must not hold a picture for longer than this.
const REWIND_LIMIT_MS = 500;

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
      current.set(video.element, { ...video, entered: video.entered || !!same?.entered, again: video.again || same?.again });
    }
    for (const [element, { waiting, video }] of this.showing) {
      if (current.has(element)) continue;
      this.showing.delete(element);
      // It left before anyone saw it, so it goes on as it did before.
      if (waiting && !this.master?.has(element)) video.play();
    }
    let ready = true;
    for (const [element, video] of current) {
      if (video.again && element.ended && !this.keepsItsPlace(video)) this.showing.delete(element);
      const showing = this.showing.get(element) ?? this.begin(video, now);
      showing.video = video;
      if (showing.waiting && video.entered) { showing.waiting = false; if (!this.master?.has(element)) video.play(); }
      if (showing.rewoundAt !== null && (!element.seeking || now - showing.rewoundAt > REWIND_LIMIT_MS)) showing.rewoundAt = null;
      if (this.returning(element)) ready = false;
    }
    return ready;
  }

  private keepsItsPlace({ element, loop, paused, underWay }: ProgramVideo) {
    return loop || paused || underWay && !element.ended || !!this.master?.has(element);
  }

  private begin(video: ProgramVideo, now: number): Showing {
    const { element } = video, showing: Showing = { rewoundAt: null, waiting: false, video };
    this.showing.set(element, showing);
    if (this.keepsItsPlace(video)) {
      // Program may have sent it back just now.
      if (this.master && element.seeking) showing.rewoundAt = now;
      return showing;
    }
    if (element.ended || element.currentTime > 0) { element.currentTime = 0; showing.rewoundAt = now; }
    // Until it can be seen it stands at its beginning, silent.
    if (!video.entered) { showing.waiting = true; video.pause(); }
    // Not begun and paused, it waits for its entrance on a screen.
    else if (showing.rewoundAt !== null || element.paused) video.play();
    return showing;
  }
}
