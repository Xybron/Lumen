import type { Times } from './times';

/** With one picture moving the connection is fine, so there is no hurry about the other. */
const ALONE = 10_000;
/** Putting the picture into its element again helps at once or not at all. */
const REDRAW = 5000;

/** Whether one picture moves. An element can show an old frame for as long as it likes, so frames are counted. */
export class PictureWatch {
  /** New frames arrive and are shown. */
  moving = false;
  private decoded = 0; private decodedAt = -Infinity;
  private drawn = 0; private drawnAt = -Infinity;
  private expectedAt: number | null = null;
  private redrawnAt = -Infinity;
  constructor(private readonly times: Times) {}
  get expected() { return this.expectedAt !== null; }
  /** `drawn` counts the frames the element showed, or is null when nobody can tell, for example while it isn't on the page. */
  read(decoded: number, drawn: number | null, expected: boolean, now: number) {
    if (decoded > this.decoded) this.decodedAt = now;
    if (drawn !== null && drawn !== this.drawn) { this.drawn = drawn; this.drawnAt = now; }
    this.decoded = decoded; this.expectedAt = expected ? this.expectedAt ?? now : null;
    this.moving = now - this.decodedAt < this.times.moving && (drawn === null || now - this.drawnAt < this.times.moving);
  }
  /** Nobody looks, so the station sends nothing. That isn't standing still. */
  rest() { this.moving = false; this.expectedAt = null; }
  /** How long nothing came that should have come. */
  still(now: number) { return this.expectedAt === null ? 0 : now - Math.max(this.expectedAt, this.decodedAt); }
  /** Frames arrive and the element shows none of them. True once in a while, so that something can be done about it. */
  stuck(drawn: number | null, now: number) {
    if (drawn === null || this.expectedAt === null || now - this.decodedAt >= this.times.moving) return false;
    if (now - Math.max(this.expectedAt, this.drawnAt) < this.times.still || now - this.redrawnAt < REDRAW) return false;
    this.redrawnAt = now;
    return true;
  }
}

/** What to do about pictures that stand still: first look for another way, then start over, and that less and less often. */
export class Stillness {
  private restarted = false;
  private renewals = 0;
  private renewedAt = -Infinity;
  constructor(private readonly times: Times) {}
  check(watches: PictureWatch[], now: number): 'restart' | 'renew' | null {
    const still = watches.filter(watch => watch.expected).map(watch => watch.still(now)), { times } = this;
    if (!still.length || Math.max(...still) < times.still) {
      this.restarted = false;
      if (still.length && now - this.renewedAt > times.rtcRetry.at(-1)!) this.renewals = 0;
      return null;
    }
    const all = Math.min(...still);
    if (all < times.still + times.stillMore && Math.max(...still) < ALONE) {
      if (all < times.still || this.restarted) return null;
      this.restarted = true;
      return 'restart';
    }
    if (this.renewals && now - this.renewedAt < times.rtcRetry[Math.min(this.renewals, times.rtcRetry.length) - 1]) return null;
    this.renewals++; this.renewedAt = now; this.restarted = false;
    return 'renew';
  }
}
