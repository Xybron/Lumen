import type { RemoteSections, StationMessage } from '../../../../shared/remote-control';

type State = Extract<StationMessage, { t: 'state' }>;
/** A version is <start>.<count>. Within one start of the station the count only rises; another start always wins. */
function newer(version: string, old: string | undefined) {
  if (old === undefined) return true;
  const at = version.lastIndexOf('.'), before = old.lastIndexOf('.');
  return version.slice(0, at) !== old.slice(0, before) || Number(version.slice(at + 1)) > Number(old.slice(before + 1));
}

/** What the station shows this phone, and which versions of it are here. */
export class Sections {
  /** A new object after every change. */
  values: Partial<RemoteSections> = {};
  private readonly versions = new Map<string, string>();
  have() { return Object.fromEntries(this.versions); }
  /** True when something changed. */
  apply({ set, drop }: State) {
    const news = Object.entries(set).filter(([name, { v }]) => newer(v, this.versions.get(name))), gone = drop.filter(name => this.versions.has(name));
    if (!news.length && !gone.length) return false;
    const values: Record<string, unknown> = { ...this.values };
    for (const [name, { v, d }] of news) { this.versions.set(name, v); values[name] = d; }
    for (const name of gone) { this.versions.delete(name); delete values[name]; }
    this.values = values as Partial<RemoteSections>;
    return true;
  }
  clear() { this.values = {}; this.versions.clear(); }
}
