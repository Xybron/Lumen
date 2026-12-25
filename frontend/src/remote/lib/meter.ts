/** The station sends five a second while there is something to hear. */
const QUIET = 1000;
/** Main audio's level. A meter that stands still would say that there still is something to hear, so it falls by itself. */
export class Meter {
  level = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly changed: () => void) {}
  set(level: number) {
    clearTimeout(this.timer); this.timer = undefined;
    if (level) this.timer = setTimeout(() => this.set(0), QUIET);
    if (level !== this.level) { this.level = level; this.changed(); }
  }
}
