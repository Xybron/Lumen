import type { ListeningResult } from './worship.js';

/** One active audio producer, independent of the workspaces consuming it. */
export interface SharedListeningSession {
  id: string;
  channelId: string;
  source: 'scripture' | 'notes' | 'lyrics';
  ownerId: string;
  provider: 'assemblyai' | 'local';
  inputLabel?: string;
  mode?: 'assisted' | 'automatic';
  followReading?: boolean;
  startedAt: number;
  state: 'starting' | 'listening' | 'finishing';
  linkedNotes: number;
  linkedChannels: {channelId:string;kind:'scripture'|'lyrics'|'notes';mode?:'assisted'|'automatic';followReading?:boolean}[];
}

/** Latest transient update only; linking Notes never replays earlier speech. */
export interface SharedListeningSnapshot {
  session: SharedListeningSession | null;
  result: ListeningResult | null;
  final: boolean;
  /** Internal evidence gate; false on revisable, uncertain or draining turns. */
  trustedFinal?: boolean;
  clearWords?: boolean;
  turn: number;
}
