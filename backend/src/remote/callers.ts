import type { RemoteLogo, StationMessage } from '../../../shared/remote-control.js';
import type { StationKey } from '../../../shared/remote-link.js';
import type { JoinCodes } from './codes.js';
import type { Connection, Parting } from './connection.js';
import type { LinkStore, StoredLink } from './links.js';
import type { HeardAs } from './messages.js';
import type { JoinRequests } from './requests.js';
import type { RemoteCloud } from './types.js';
import type { Visit } from './visit.js';
import type { Visits } from './visits.js';

/** A connection of someone who isn't in yet. */
export interface Caller {
  connection: Connection;
  /** It isn't a stranger any more. */
  admit(): void;
  /** A direct connection, and the page that asked for it. */
  direct: { visit: Visit; n: number } | null;
  /** When the handshake was done. */
  since: number;
  hello: Pick<HeardAs<'hello'>, 'secret' | 'page' | 'n' | 'have'> & { hash: string; name: string; device: string } | null;
  link: StoredLink | null;
  /** What it was told last. */
  at: Extract<StationMessage, { t: 'wait' }>['for'] | 'refused' | null;
}
/** What the door needs from the rest. */
export interface JoiningOptions {
  /** Null while it is being replaced. */
  key(): StationKey | null; links: LinkStore; requests: JoinRequests; codes: JoinCodes; visits: Visits; parting: Parting; cloud: RemoteCloud;
  station(): string; logo?(): RemoteLogo | undefined; assertPlan(): void; clock(): number;
  /** Whether codes can be emailed, as far as is known. */
  email(): boolean | null;
  /** This computer has no way to the internet now. */
  offline(): boolean;
  /** What the dialog shows changed. A new request can't wait. */
  news(now?: boolean): void;
}
