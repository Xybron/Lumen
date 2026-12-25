import type { RemoteClient } from '../types';
import { words } from '../words';

type Which = 'program' | 'tiles';
const broken = ({ connection }: RemoteClient) => connection === 'reconnecting' || connection === 'lost';
/** Why a picture isn't live, in words. `small` fits the little one on the other tabs. Null when it is live,
 * or when nobody needs to know yet. */
export interface PictureNote { text: string; small: string; retry?: true }
export function pictureNote(client: RemoteClient, which: Which): PictureNote | null {
  const say = words.pictures, { connection, pictures } = client, { state } = pictures, engine = client.sections.engine;
  if (broken(client)) return { text: words.reconnecting, small: words.reconnecting };
  if (engine?.state === 'starting') return { text: say.engine, small: say.engineSmall };
  if (state === 'off' || engine?.state === 'off' || engine?.state === 'error') return { text: say.off, small: say.offSmall };
  if (engine?.rest === 'all' || engine?.rest === 'scenes' && which === 'tiles') return { text: say.rest, small: say.restSmall };
  if (state === 'none') return { text: pictures.why === 'full' ? say.full : say.none, small: say.noneSmall, ...(pictures.why !== 'browser' && { retry: true as const }) };
  if (pictures.blocked) return { text: say.blocked, small: say.blocked };
  if (connection === 'quiet') return null;
  return state === 'starting' || !pictures.moving[which] ? { text: say.coming, small: say.comingSmall } : null;
}
/** Something is in the element, maybe old. Never shown when nothing can come any more. */
export const hasPicture = ({ pictures, sections }: RemoteClient) => (pictures.state === 'on' || pictures.state === 'starting') && sections.engine?.state === 'on';
/** What it shows was true a while ago. It never looks like a live one. */
export const isOld = (client: RemoteClient, which: Which) => broken(client) || !client.pictures.moving[which];
