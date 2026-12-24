import { z } from 'zod';

// Zod for the agent ↔ station protocol (the dedicated /agent socket).

export const AgentInputSchema = z.object({
  inputId: z.string().min(1).max(200),
  label: z.string().max(200),
  signal: z.enum(['sdi', 'hdmi', 'ndi', 'test', 'file']),
  transport: z.enum(['ndi', 'srt', 'rtmp']),
  uri: z.string().max(2000).optional(),
});

export const AgentInputHealthSchema = z.object({
  inputId: z.string().max(200),
  state: z.enum(['idle', 'streaming', 'error', 'no-signal']),
});

export const AgentRegisterSchema = z.object({
  t: z.literal('agent-register'),
  agentId: z.string().max(200),
  name: z.string().max(200),
  platform: z.string().max(200).optional(),
  version: z.string().max(200).optional(),
  inputs: z.array(AgentInputSchema).max(64),
});

export const AgentHeartbeatSchema = z.object({
  t: z.literal('agent-heartbeat'),
  agentId: z.string().max(200),
  status: z.enum(['online', 'degraded']),
  inputs: z.array(AgentInputHealthSchema).max(64),
});
