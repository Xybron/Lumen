export type PictureName = 'program' | 'tiles';
export const PICTURES = ['program', 'tiles'] as const;

function video() {
  const element = document.createElement('video');
  // No autoplay: in Low Power Mode Safari would draw its own controls over a video that may not start.
  element.muted = element.defaultMuted = element.playsInline = true;
  element.disableRemotePlayback = true;
  return element;
}

/** The two video elements, made once for the whole visit: one that a tap allowed to play may play from then on. */
export class Pictures {
  readonly program = video();
  readonly tiles = video();
  /** The phone wants a tap first. */
  blocked = false;
  /** This element shows a new frame. */
  drew: (name: PictureName) => void = () => {};
  /** Frames each element showed so far. */
  private readonly shown = { program: 0, tiles: 0 };
  constructor(private readonly changed: () => void) {
    for (const name of PICTURES) {
      this.count(name);
      // Nobody here pauses. A phone call does, and so does a move to another place on the page.
      this[name].addEventListener('pause', () => this.keep(name));
    }
  }
  /** Inside a tap, or when someone comes back. Without a picture yet, it still counts as allowed. */
  play(inTap: boolean) { for (const name of PICTURES) if (this[name].paused && (inTap || this[name].srcObject)) this.start(name); }
  /** Plays what should be playing. */
  keep(name: PictureName) { if (this[name].srcObject && this[name].paused && !this.blocked && !document.hidden) this.start(name); }
  /** A new connection. The last frame stays until there is a new one. */
  show(name: PictureName, track: MediaStreamTrack) {
    const put = () => { if (track.readyState === 'live') { this[name].srcObject = new MediaStream([track]); this.start(name); } };
    if (!this[name].srcObject || !track.muted) put(); else track.addEventListener('unmute', put, { once: true });
  }
  /** The element is stuck on an old frame. */
  again(name: PictureName) { this[name].srcObject = new MediaStream((this[name].srcObject as MediaStream).getTracks()); this.start(name); }
  /** Frames shown so far, or null where nobody can tell. */
  drawn(name: PictureName) { return 'requestVideoFrameCallback' in this[name] && this[name].isConnected ? this.shown[name] : null; }
  clear() { for (const name of PICTURES) this[name].srcObject = null; }

  private count(name: PictureName) { this[name].requestVideoFrameCallback?.(() => { this.shown[name]++; this.drew(name); this.count(name); }); }
  private start(name: PictureName) {
    this[name].play().then(() => this.block(false), (error: DOMException) => { if (error.name === 'NotAllowedError') this.block(true); });
  }
  private block(blocked: boolean) { if (blocked !== this.blocked) { this.blocked = blocked; this.changed(); } }
}
