import type { ChannelKind } from '@/types';

export const CHANNEL_GROUPS = [
  { kind: 'presentation', label: 'Presentation', single: 'presentation' },
  { kind: 'scripture', label: 'Scripture', single: 'Scripture channel' },
  { kind: 'lyrics', label: 'Lyrics', single: 'Lyrics channel' },
  { kind: 'notes', label: 'Notes', single: 'Notes channel' },
  { kind: 'timer', label: 'Timers', single: 'timer' },
] as const;
export type ChannelGroup = typeof CHANNEL_GROUPS[number]['kind'];
export function channelGroup(kind: ChannelKind): ChannelGroup {
  return kind === 'prayer' || kind === 'announcement' ? 'presentation' : kind;
}
export function channelGroupInfo(kind: ChannelGroup) { return CHANNEL_GROUPS.find(group => group.kind === kind)!; }
