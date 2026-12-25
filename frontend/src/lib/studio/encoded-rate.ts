// How many pictures a second really are in a recording or a stream. When a computer has too much to do these lose
// pictures first, while Program is still drawn 30 times a second, and neither encoder says so. What both deliver is
// Matroska (WebM is too), with the time of every picture in it. This reads only those, from a copy, so nothing in
// here can hold up a recording or a stream, or break one.

const SEGMENT = 0x18538067, INFO = 0x1549a966, TRACKS = 0x1654ae6b, TRACK = 0xae, CLUSTER = 0x1f43b675, GROUP = 0xa0;
/** What counts is inside these. Everything else is passed over whole. */
const OUTER = new Set([SEGMENT, INFO, TRACKS, TRACK, CLUSTER, GROUP]);
const SCALE = 0x2ad7b1, NUMBER = 0xd7, KIND = 0x83, TIME = 0xe7, VALUES = new Set([SCALE, NUMBER, KIND, TIME]);
const SIMPLE = 0xa3, BLOCK = 0xa1;
const VIDEO = 1, MILLISECONDS = 1_000_000;

/** Pictures are counted over this much of the recording's own time. */
const WINDOW_MS = 2000;
/** With nothing for so long, the encoder stands still. A recording comes in pieces of two seconds. */
const STILL_MS = 6000;

/** Its first byte says how long a number is. Null when the rest of it hasn't come yet. */
function numberAt(data: Uint8Array, at: number, name = false) {
  if (at >= data.length) return null;
  const length = Math.clz32(data[at]) - 23;
  if (length > (name ? 4 : 8)) throw new Error('This isn’t Matroska.');
  if (at + length > data.length) return null;
  let value = name ? data[at] : data[at] & 0xff >> length, open = (data[at] | 0xff00 >> length) % 256 === 0xff;
  for (let i = 1; i < length; i++) { value = value * 256 + data[at + i]; open &&= data[at + i] === 0xff; }
  return { value, length, open };
}

export class EncodedRate {
  /** The start of something that isn't complete yet, and how much of the one before is still to be passed over. */
  private rest = new Uint8Array(0);
  private skip = 0;
  private track = 0; private video = -1; private cluster = 0;
  private first = Infinity; private newest = -Infinity; private pictures: number[] = [];
  private failed = false;
  private turn: Promise<void> = Promise.resolve();
  constructor(private readonly clock = () => performance.now(), private fedAt = clock()) {}

  /** What an encoder delivered. Nobody waits for this, and it never throws. */
  add(piece: Blob) {
    this.fedAt = this.clock();
    this.turn = this.turn.then(async () => { if (!this.failed) this.read(new Uint8Array(await piece.arrayBuffer())); }).catch(() => { this.failed = true; });
  }
  /** Pictures a second, or null while that isn't known. */
  get rate() {
    if (this.failed) return null;
    if (this.clock() - this.fedAt > STILL_MS) return 0;
    return this.newest - this.first < WINDOW_MS ? null : this.pictures.length * 1000 / WINDOW_MS;
  }

  /** The next piece. Pieces end anywhere. */
  read(piece: Uint8Array) {
    const data = new Uint8Array(this.rest.length + piece.length); data.set(this.rest); data.set(piece, this.rest.length);
    let at = 0;
    for (;;) {
      const passed = Math.min(this.skip, data.length - at);
      at += passed; this.skip -= passed;
      const next = this.skip ? null : this.element(data, at);
      if (next === null) { this.rest = data.slice(at); return; }
      at = next;
    }
  }
  /** Where the inside of this element begins, or null when more of it has to come first. */
  private element(data: Uint8Array, at: number) {
    const name = numberAt(data, at, true), size = name && numberAt(data, at + name.length);
    if (!size) return null;
    const id = name.value, inside = at + name.length + size.length, there = data.length - inside;
    if (OUTER.has(id)) return inside;
    if (size.open || VALUES.has(id) && size.value > 8) throw new Error('This isn’t what Lumen’s encoders write.');
    if (VALUES.has(id)) {
      if (there < size.value) return null;
      this.value(id, data.subarray(inside, inside + size.value).reduce((value, byte) => value * 256 + byte, 0));
    } else if (id === SIMPLE || id === BLOCK) {
      const track = numberAt(data, inside);
      if (!track || there < track.length + 2) return null;
      this.block(track.value, this.cluster + (data[inside + track.length] << 24 >> 16 | data[inside + track.length + 1]));
    }
    this.skip = size.value;
    return inside;
  }
  private value(id: number, value: number) {
    if (id === TIME) this.cluster = value;
    else if (id === NUMBER) this.track = value;
    // A track's number comes before its kind in everything Lumen writes.
    else if (id === KIND && value === VIDEO) this.video = this.track;
    else if (id === SCALE && value !== MILLISECONDS) throw new Error('This counts time in another way.');
  }
  /** Sound keeps coming while pictures don't, so its time counts as well. */
  private block(track: number, time: number) {
    this.first = Math.min(this.first, time); this.newest = Math.max(this.newest, time);
    if (track === this.video) this.pictures.push(time);
    while (this.pictures[0] <= this.newest - WINDOW_MS) this.pictures.shift();
  }
}
