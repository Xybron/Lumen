import { MULTIVIEW_COLUMNS, MULTIVIEW_OUTPUT_ID, MULTIVIEW_TILE_HEIGHT, MULTIVIEW_TILE_WIDTH, multiviewCanvasSize } from '../../../../shared/multiview-layout';
import { PROGRAM_MONITOR_OUTPUT_ID } from '../../../../shared/program-monitor.js';
import type { RemoteEngine } from '../../../../shared/remote-control';
import type { RemoteShown } from '../../../../shared/remote-direct';

// The pictures phones get, and what they may cost the engine. It knows nothing about connections.

export type PictureName = keyof RemoteShown;
const OUTPUTS: Record<PictureName, string> = { program: PROGRAM_MONITOR_OUTPUT_ID, scenes: MULTIVIEW_OUTPUT_ID };

/** Program's frames in one second. Below the first the engine can't keep up, from the second on it can again. */
const SLOW = 27, FINE = 28.5;
/** The share of them that gets into the recording or the stream, the same way. */
const LOST = 2 / 3, KEPT = 0.8;
/** Seconds until what an encoder delivers shows what the last step did. */
const SHOWS = 4;
/** Seconds: until phones get less, until they get more again, and the same once it went wrong twice. */
const DOWN = 2, UP = 15, UP_CAREFUL = 60;
/** After ten good minutes with everything on, what went wrong before says nothing about now. */
const FORGET = 600;

/** Phones give way before the stream, the recording and the screens do. Read once a second, so a reading counts as
 * a second. First they get half the frames, then no scenes, then no pictures at all. Their buttons keep working. */
export class PicturePace {
  private step = 0;
  private slow = 0;
  private fine = 0;
  private relapses = 0;
  private recovered = false;
  private measured = false;
  /** Seconds since the last step. */
  private since = SHOWS;
  /** `fps` is 0 while nothing was measured yet, and later when the computer stood still for seconds. `kept` is the share of
   * Program's pictures that the recording and the stream get. They lose some long before Program is drawn too slowly. */
  read(fps: number, kept: number | null = null) {
    this.measured ||= fps > 0; this.since++;
    this.slow = this.measured && fps < SLOW || kept !== null && kept < LOST && this.since > SHOWS ? this.slow + 1 : 0;
    this.fine = fps >= FINE && (kept === null || kept >= KEPT) ? this.fine + 1 : 0;
    if (this.slow === DOWN && this.step < 3) {
      if (this.recovered) this.relapses++;
      this.step++; this.slow = this.since = 0; this.recovered = false;
    } else if (this.step && this.fine === (this.relapses < 2 ? UP : UP_CAREFUL)) {
      this.step--; this.fine = this.since = 0; this.recovered = true;
    } else if (!this.step && this.fine === FORGET) { this.relapses = 0; this.recovered = false; }
  }
  /** What phones are told they don't get for now. */
  get rest(): RemoteEngine['rest'] { return this.step === 3 ? 'all' : this.step === 2 ? 'scenes' : null; }
  allows(name: PictureName) { return this.step < (name === 'program' ? 3 : 2); }
  /** Frames a second, or undefined for all there are. */
  frames(name: PictureName) { return this.step ? name === 'program' ? 8 : 4 : undefined; }
}

/** Every change of a picture holds the page up a little, and a phone can say sixty times a second that it looks elsewhere.
 * So this runs at once, and then no more than five times a second, with what is true by then. */
export function paced(run: () => void) {
  let waiting = false, again = false;
  return function go() {
    if (waiting) { again = true; return; }
    waiting = true; setTimeout(() => { waiting = false; if (again) { again = false; go(); } }, 200);
    run();
  };
}

/** Bits a second for one picture to a phone inside the building, and to one that isn't, when so many are on.
 * A live stream needs the network too. */
export const pictureBitrates = (inside: number, outside: number, live: boolean) => ({
  inside: Math.floor(Math.min(1_000_000, (live ? 8_000_000 : 12_000_000) / inside)),
  outside: Math.floor(Math.min(350_000, (live ? 1_000_000 : 2_000_000) / outside)),
});

/** Chrome encodes anything larger with three threads, and on a busy computer those burn processor time waiting for each other: the scenes
 * of eight phones took five cores that way, and the recording lost nearly every picture. It also limits what many scenes can cost. */
const ONE_THREAD = 640 * 480;
/** How much smaller phones get the picture of all scenes, so that one thread is enough. Every tile keeps whole pixels, 16 by 9,
 * because phones cut them out by their place. */
export function scenesScale(scenes: number) {
  const { height } = multiviewCanvasSize(scenes), rows = height / MULTIVIEW_TILE_HEIGHT, full = MULTIVIEW_TILE_WIDTH / 16;
  let tile = Math.max(2, Math.min(full, Math.floor(Math.sqrt(ONE_THREAD / (MULTIVIEW_COLUMNS * 16 * rows * 9)))));
  if (tile * rows % 2) tile--;
  // A hair less, so that dividing by it never ends just below a whole number.
  return tile === full ? 1 : full / tile * (1 - 1e-9);
}

export interface PictureSetting { on: boolean; maxBitrate: number; maxFramerate: number | undefined; scaleResolutionDownBy: number }
const keyOf = ({ on, maxBitrate, maxFramerate, scaleResolutionDownBy }: PictureSetting) => on ? `${maxBitrate}/${maxFramerate}/${scaleResolutionDownBy}` : 'off';

/** One picture on its way to one phone. It starts off. A sender refuses a change while it is still busy with the
 * one before, so only the newest wish waits, and nothing is said when nothing changed. */
export class PictureSender {
  private wanted: PictureSetting | null = null;
  private given = 'off';
  private busy = false;
  private stopped = false;
  /** `track` is asked for each time the picture is turned on: the capture may have been released meanwhile. */
  constructor(readonly name: PictureName, private readonly sender: RTCRtpSender, private readonly track: () => MediaStreamTrack, private readonly failed: (error: unknown) => void) {}
  set(wanted: PictureSetting) { if (this.stopped) return; this.wanted = wanted; if (!this.busy) void this.give(); }
  /** The connection is over. Its picture goes off, and nothing asks for the capture after this. */
  stop() { if (this.wanted) this.set({ ...this.wanted, on: false }); this.stopped = true; }
  private async give() {
    this.busy = true;
    try {
      while (this.wanted && keyOf(this.wanted) !== this.given) {
        const wanted = this.wanted;
        if (wanted.on && this.given === 'off') { const track = this.track(); if (this.sender.track !== track) await this.sender.replaceTrack(track); }
        const parameters = this.sender.getParameters();
        Object.assign(parameters.encodings[0], { active: wanted.on, maxBitrate: wanted.maxBitrate, maxFramerate: wanted.maxFramerate, scaleResolutionDownBy: wanted.scaleResolutionDownBy });
        // The names in the scenes have to stay readable: rather fewer frames than a smaller picture.
        if (this.name === 'scenes') parameters.degradationPreference = 'maintain-resolution';
        await this.sender.setParameters(parameters);
        this.given = keyOf(wanted);
      }
    } catch (error) { this.failed(error); }
    this.busy = false;
  }
}

export interface PictureSource {
  /** A capture of Program or of all scenes, shared with windows that show the same: one stream until it is released. */
  capture(output: string): MediaStream;
  /** Phones are done with it. Windows may not be. */
  release(output: string): void;
  /** Program's frames in the last second, 0 before the first was measured. */
  fps(): number;
  /** The share of them that the recording and the stream get, the lower of both. Null without either, or while it isn't known. */
  kept(): number | null;
  /** A stream is live. */
  live(): boolean;
  /** How many scenes the picture of all scenes has. */
  scenes(): number;
}
/** A phone, as far as pictures go. */
export interface PicturePhone { connected: boolean; /** The connection stays inside the building. */ inside: boolean; shown: RemoteShown; pictures: PictureSender[] }

/** A capture is still drawn this long after the last phone looked away: people change pages and come back. */
const LINGER_MS = 10_000;
/** Shares out what all phones together may have, and keeps a capture only while one of them looks at it. */
export class PhonePictures {
  private readonly pace = new PicturePace();
  /** Captures in use, and when a phone last looked. */
  private readonly captures = new Map<PictureName, number>();
  constructor(private readonly source: PictureSource) {}
  get rest() { return this.pace.rest; }
  /** Once a second. True when phones have to be told something else. */
  measure() { const before = this.rest; this.pace.read(this.source.fps(), this.source.kept()); return this.rest !== before; }
  /** A phone looks at this capture, or did a moment ago, so it must not be released. */
  uses(output: string) { return [...this.captures.keys()].some(name => OUTPUTS[name] === output); }
  track(name: PictureName) { return this.source.capture(OUTPUTS[name]).getVideoTracks()[0]; }
  /** After every change, and once a second. */
  settle(phones: PicturePhone[], now: number) {
    const { pace, source } = this;
    const all = phones.flatMap(({ connected, inside, shown, pictures }) => pictures.map(picture => ({ picture, inside, on: connected && shown[picture.name] && pace.allows(picture.name) })));
    const on = all.filter(each => each.on), inside = on.filter(each => each.inside).length;
    const bitrate = pictureBitrates(inside, on.length - inside, source.live());
    for (const { picture } of on) this.captures.set(picture.name, now);
    const scale = { program: 1, scenes: scenesScale(source.scenes()) };
    for (const { picture, on, inside: near } of all) picture.set({ on, maxBitrate: near ? bitrate.inside : bitrate.outside, maxFramerate: pace.frames(picture.name), scaleResolutionDownBy: scale[picture.name] });
    // Drawing every scene is what an engine that can't keep up has to be spared first.
    for (const [name, at] of [...this.captures]) if (!pace.allows(name) || now - at >= LINGER_MS) this.release(name);
  }
  close() { for (const name of [...this.captures.keys()]) this.release(name); }
  private release(name: PictureName) { this.captures.delete(name); this.source.release(OUTPUTS[name]); }
}
