import { z } from 'zod';

// Both authenticated transports accept only measurements. A heartbeat cannot
// forge engine state, recording status or any other production control.
export const rendererHeartbeatSchema = z.object({
  fps: z.number().finite().min(0).max(240),
  levels: z.record(z.number().finite().min(0).max(1)),
  sources: z.record(z.enum(['ready', 'missing', 'loading', 'error'])),
  sourceErrors: z.record(z.string().max(500)),
  backgroundErrors: z.record(z.string().max(500)).default({}),
  tracking: z.record(z.object({
    state: z.enum(['loading', 'searching', 'following', 'error']), error: z.string().max(300).optional(),
  }).strict()).optional(),
  // By 'program' and the screens' ids. Only showings whose videos play once, because a workflow waits for their end.
  videos: z.record(z.object({
    run: z.string().max(80), state: z.enum(['loading', 'playing', 'paused', 'ended', 'error', 'none']),
    atMs: z.number().finite().min(0), leftMs: z.number().finite().min(0).nullable(),
  }).strict()).optional(),
  mediaSettledRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
}).strict();
