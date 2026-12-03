type ChannelIdentity = { id: string; kind: string };

/** Reject new instances without deleting legacy channels or their saved work. */
export function scriptureChannelChangeError(before: ChannelIdentity[], after: ChannelIdentity[]): string | null {
  const previous = before.filter(channel => channel.kind === 'scripture');
  const next = after.filter(channel => channel.kind === 'scripture');
  if (next.some(channel => !previous.some(existing => existing.id === channel.id)) && (previous.length > 0 || next.length > 1))
    return 'Scripture already has one shared channel. Open Scripture from the dock.';
  if (previous.some(channel => !next.some(existing => existing.id === channel.id)))
    return 'Scripture is a permanent shared channel and cannot be removed or replaced.';
  return null;
}

/** Notes has one home; legacy channels keep their storage and output identities. */
export function notesChannelChangeError(before: ChannelIdentity[], after: ChannelIdentity[]): string | null {
  const previous = before.filter(channel => channel.kind === 'notes');
  const next = after.filter(channel => channel.kind === 'notes');
  if (next.some(channel => !previous.some(existing => existing.id === channel.id)) && (previous.length > 0 || next.length > 1))
    return 'Notes already has one shared channel. Create a workspace from Notes home.';
  if (previous.some(channel => !next.some(existing => existing.id === channel.id)))
    return 'Notes is a permanent shared channel. Its saved workspaces must be kept.';
  return null;
}
