import type { RemoteClient } from '../types';
import type { Times } from './times';

type Connection = RemoteClient['connection'];
/** What people are told about the connection: nothing at first, because most breaks are over before anyone sees them. */
export class Health {
  connection: Connection = 'quiet';
  private timer: ReturnType<typeof setTimeout> | undefined;
  private good = false;
  constructor(private readonly times: Times, private readonly changed: () => void) { this.break(); }
  set(good: boolean) {
    if (good === this.good) return;
    this.good = good;
    if (good) { clearTimeout(this.timer); this.show('on'); } else this.break();
  }
  /** A break begins, or the one there is counts from now: someone just came back to the page. */
  break() {
    this.good = false; clearTimeout(this.timer); this.show('quiet');
    this.timer = setTimeout(() => {
      this.show('reconnecting');
      this.timer = setTimeout(() => this.show('lost'), this.times.lost - this.times.quiet);
    }, this.times.quiet);
  }
  /** Nobody looks, so nobody has to be told anything. */
  rest() { this.good = false; clearTimeout(this.timer); this.show('quiet'); }
  close() { clearTimeout(this.timer); }
  private show(connection: Connection) { if (connection !== this.connection) { this.connection = connection; this.changed(); } }
}
