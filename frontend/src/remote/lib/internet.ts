/** Whether the computer can be reached through the internet, as far as this phone can see. A short break says nothing yet. */
export class Internet {
  on = true;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly graceMs: number, private readonly changed: () => void) {}
  set(reached: boolean) {
    if (!reached) { this.timer ??= setTimeout(() => this.show(false), this.graceMs); return; }
    this.close(); this.show(true);
  }
  close() { clearTimeout(this.timer); this.timer = undefined; }
  private show(on: boolean) { if (on !== this.on) { this.on = on; this.changed(); } }
}
