import type { RemoteArea, RemoteFailure, RemoteHolder } from '../../../shared/remote-control.js';

type Why = Exclude<RemoteFailure, 'busy'>;
// The phone has its own words for these. Only an `error` shows its message.
const WORDS: Record<Why, string> = {
  held: 'Someone else has this area.', changed: 'Someone else changed it first.', late: 'It took too long to arrive.',
  gone: 'It isn’t there any more.', area: 'This link doesn’t include this.', engine: 'The engine is off.',
  paused: 'Phones can’t control Lumen now.', error: 'Something went wrong on the computer. Try again.',
};
/** A tap that isn't carried out. Nothing changed, and nothing remembers it. */
export class Refused extends Error {
  constructor(readonly why: Why, message = WORDS[why], readonly held?: { by: RemoteHolder; area: RemoteArea }) { super(message); }
}
