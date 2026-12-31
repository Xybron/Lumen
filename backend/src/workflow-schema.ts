import { z } from 'zod';
import { FOLLOW_PROGRAM } from '../../shared/timers.js';
import { hasInstantLoop, WORKFLOW_LIMITS } from '../../shared/workflows.js';
import type { WorkflowFlow } from '../../shared/workflows.js';

const id = z.string().min(1).max(160), spot = z.number().finite().min(-100_000).max(100_000);
const onCanvas = { id, x: spot, y: spot };
const ShowsSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('scene'), sceneId: id }),
  z.object({ type: z.literal('slide'), channelId: id, itemId: id }),
]);
const CardSchema = z.discriminatedUnion('kind', [
  z.object({ ...onCanvas, kind: z.literal('start') }),
  z.object({ ...onCanvas, kind: z.literal('show'), shows: ShowsSchema, outputId: id.nullable() }),
  z.object({ ...onCanvas, kind: z.literal('music'), does: z.literal('fade-out') }),
]);
const LineSchema = z.object({ id, from: id, to: id,
  when: z.union([z.enum(['now', 'end', 'next']), z.number().int().min(WORKFLOW_LIMITS.minMs).max(WORKFLOW_LIMITS.maxMs)]) });
const flow = { cards: z.array(CardSchema).min(1).max(WORKFLOW_LIMITS.cards), lines: z.array(LineSchema).max(WORKFLOW_LIMITS.lines) };

/** What a run can rely on. A canvas never lets it come to these, so nobody has to understand them. */
function check({ cards, lines }: WorkflowFlow, ctx: z.RefinementCtx) {
  const issue = (message: string) => ctx.addIssue({ code: 'custom', message }), kinds = new Map(cards.map(card => [card.id, card.kind]));
  if (kinds.size !== cards.length || new Set(lines.map(line => line.id)).size !== lines.length) issue('Every card and line needs its own id.');
  if (cards.filter(card => card.kind === 'start').length !== 1) issue('A workflow has one start.');
  if (cards.some(card => card.kind === 'show' && !card.outputId && card.shows.type === 'scene' && card.shows.sceneId === FOLLOW_PROGRAM)) issue('Program can’t follow itself.');
  if (lines.some(({ from, to }) => from === to || !kinds.has(from) || !kinds.has(to) || kinds.get(to) === 'start')) issue('Every line leads from one card to another one.');
  else if (lines.some(({ from, when }) => when === 'end' && kinds.get(from) !== 'show')) issue('Only a video can end.');
  else if (hasInstantLoop({ cards, lines })) issue('A loop needs a time or a Next in it.');
}
export const WorkflowFlowSchema = z.object(flow).superRefine(check);
export const WorkflowInputSchema = z.object({ name: z.string().trim().min(1).max(WORKFLOW_LIMITS.name), ...flow }).superRefine(check);
/** workflows.json. */
export const WorkflowFileSchema = z.object({ version: z.literal(1), workflows: z.array(
  z.object({ id, rev: z.number().int().min(1), name: z.string().min(1).max(WORKFLOW_LIMITS.name), ...flow }).superRefine(check)).max(WORKFLOW_LIMITS.workflows) });

const run = z.string().min(1).max(160);
export const WorkflowCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('next'), run, step: z.number().int().min(0) }).strict(),
  z.object({ type: z.literal('pause'), run }).strict(), z.object({ type: z.literal('continue'), run }).strict(), z.object({ type: z.literal('stop'), run }).strict(),
]);
