import { ref } from 'vue';
import type { ChannelGroup } from '@/lib/channel-groups';

/** One New channel dialog serves every entry point: the dock's Add channel
 * menu, each group's menu and the channel rails. */
export const newChannelKind = ref<ChannelGroup | null>(null);
export function openNewChannel(kind: ChannelGroup = 'presentation') { newChannelKind.value = kind; }

/** A presentation created to start from a document opens its import next. */
export const pendingDocumentImport = ref<{ channelId: string; kind: 'pdf' | 'powerpoint' } | null>(null);
