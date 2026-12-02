import { z } from 'zod';

// Both authenticated transports accept only measurements. A heartbeat cannot
// forge engine state, recording status or any other production control.
export const rendererHeartbeatSchema = z.object({
  fps: z.number().finite().min(0).max(240),
  levels: z.record(z.number().finite().min(0).max(1)),
  sources: z.record(z.enum(['ready', 'missing', 'loading', 'error'])),
  sourceErrors: z.record(z.string().max(500)),
  backgroundErrors: z.record(z.string().max(500)).default({}),
  mediaSettledRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
}).strict();
