import { openTicket, sealTicket, ticketNameOf, toBase64Url, type RemoteLinkParts } from '../../../../shared/remote-link.js';
import type { RemoteClient } from '../types';
import type { Via } from './attempts';

type Title = NonNullable<RemoteClient['title']>;
interface Person { token: string; name: string }
interface About { title?: Title; via?: { day: string; value: Via }; asked?: number }

/** A browser may forbid storage, or have none left. The page then works for this visit. */
function read<T>(key: string) { try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; } catch { return null; } }
function write(key: string, value: unknown) { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* See above. */ } }

const PREFIX = '__Host-lumen-', TICKETS = 8;
const tickets = () => document.cookie.split('; ').filter(cookie => cookie.startsWith(PREFIX)).map(cookie => cookie.slice(PREFIX.length).split('=') as [string, string]);
/** Only a cookie from the server lasts longer than a week in Safari. Without it nothing is lost today. */
async function post(name: string, ticket: string) {
  await fetch('/v1/ticket', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, ticket }), keepalive: true }).catch(() => {});
}
const today = () => new Date().toDateString();
const known = (person: Partial<Person> | null): person is Person => !!person && /^[\w-]{43}$/.test(person.token ?? '') && typeof person.name === 'string';
const stranger = (): Person => ({ token: toBase64Url(crypto.getRandomValues(new Uint8Array(32))), name: '' });

/** What this phone keeps from Sunday to Sunday: who it is, for each station, and what each link is called. */
export class Kept {
  /** This person has a ticket. */
  private sealed = false;
  /** One ticket after the other, or an older one could win. */
  private posting = Promise.resolve();
  private constructor(private readonly link: RemoteLinkParts, private readonly station: string, private readonly name: string, private person: Person, private about: About) {}
  /** Storage first. Then the ticket: Safari deletes storage after a while, and an icon on an iPhone's Home Screen starts with
   * nothing but the cookies. */
  static async open(link: RemoteLinkParts & { route: string }) {
    const name = await ticketNameOf(link), station = `lumen-remote/station/${link.route}`, stored = read<Person>(station);
    const ticket = known(stored) ? undefined : tickets().find(([other]) => other === name)?.[1];
    const sealed = ticket ? await openTicket(link, ticket) as Person | null : null;
    return new Kept(link, station, name, known(stored) ? stored : known(sealed) ? sealed : stranger(), read<About>(`lumen-remote/link/${name}`) ?? {});
  }
  get token() { return this.person.token; }
  get called() { return this.person.name; }
  set called(name: string) { this.person = { ...this.person, name }; this.keep(); }
  get title() { return this.about.title ?? null; }
  set title(title: Title | null) { if (title) this.tell({ title }); }
  /** The way that made a direct connection today. */
  get via(): Via { return this.about.via?.day === today() ? this.about.via.value : 'any'; }
  set via(value: Via) { this.tell({ via: { day: today(), value } }); }
  /** When the station was last asked for a direct connection. */
  get asked() { return this.about.asked ?? 0; }
  set asked(at: number) { this.tell({ asked: at }); }
  /** Before the station hears the token for the first time: it is how the station knows this phone again. */
  keep() { write(this.station, this.person); if (!this.sealed) this.seal(); }
  /** The same once more in a cookie that only this link can open. A few are enough, because they go along with every request. */
  seal() {
    this.sealed = true;
    const { person } = this;
    this.posting = this.posting.then(async () => {
      const others = tickets().map(([name]) => name).filter(name => name !== this.name);
      await post(this.name, await sealTicket(this.link, person));
      for (const old of others.slice(0, Math.max(0, others.length + 1 - TICKETS))) await post(old, '');
    });
  }
  /** From here on this phone is a stranger. */
  forget() {
    this.person = stranger(); this.about = {}; this.sealed = false;
    write(this.station, null); write(`lumen-remote/link/${this.name}`, null);
    this.posting = this.posting.then(() => post(this.name, ''));
  }
  private tell(news: About) { this.about = { ...this.about, ...news }; write(`lumen-remote/link/${this.name}`, this.about); }
}
