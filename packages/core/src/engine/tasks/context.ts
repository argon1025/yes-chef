import { activeRuns, historyEntries } from './journal.js';
import { problems } from '../problems.js';
import { CoreError, diagnostic, errorMessage } from '../../errors.js';
import { defined } from '../../json.js';
import { producerSchema, nodeById, type AgentNode, type WorkflowDefinition } from '@yes-chef/workflow';
import { parseRef, refsOf } from '../../workflow/refs.js';
import { requireActiveRun } from './agent.js';
import type { RunContext, RunContextView, RunOutput, HistoryEntry } from '../contracts.js';
import { countProgress } from './progress.js';
import { taskPlan, requireTask, type TaskContext } from './state.js';
import { runNotFound } from '../types.js';

/** Output inspection and completion must agree on the task's pinned output contract. */
export function readAgentNode(ctx: TaskContext, taskId: string, id: string) {
  const read = taskPlan(ctx, taskId);
  if (!read.ok) return { ok: false as const, error: read.error };
  const node = nodeById(read.definition, id);
  if (!node) return { ok: false as const, error: problems.nodeMissing(id) };
  if (node.type !== 'agent') return { ok: false as const, error: problems.notAgent(id) };
  return { ok: true as const, definition: read.definition, node };
}

function outputOf(definition: WorkflowDefinition, node: AgentNode): RunOutput {
  const consumers = new Map<string, Set<string>>();
  for (const target of definition.nodes) {
    for (const { ref } of refsOf(target)) {
      if (parseRef(ref)?.source !== node.id) continue;
      if (!consumers.has(ref)) consumers.set(ref, new Set());
      consumers.get(ref)!.add(target.id);
    }
  }
  return {
    node: node.id,
    ...(node.output !== undefined ? { format: 'json', schema: producerSchema(node.output) } : { format: 'text' }),
    consumers: Object.fromEntries(Array.from(consumers, ([ref, ids]) => [ref, [...ids]])),
  };
}

export function getRunHistory(ctx: TaskContext, run: string, number?: number): HistoryEntry[] {
  const { taskId } = requireActiveRun(ctx, run);
  const current = requireTask(ctx, taskId).current;
  if (current?.run !== run) throw runNotFound(run);
  const runs = ctx.tasks.runs(taskId);
  if (number === undefined) return historyEntries(runs);
  if (!current.round || number < 1 || number >= current.round.number)
    throw new CoreError(
      'NOT_FOUND',
      diagnostic('ROUND_NOT_FOUND', 'Select an earlier round in this loop.', { round: number }),
    );
  return historyEntries(runs, { loop: current.round.loop, number });
}

/** Project only node metadata. Never send the complete definition, arguments, or historical results here. */
export async function getRunContext(ctx: TaskContext, run: string, view: RunContextView): Promise<RunContext> {
  const proc = requireActiveRun(ctx, run);
  return ctx.lock(proc.taskId, async () => {
    const task = requireTask(ctx, proc.taskId);
    const current = task.current;
    if (current?.run !== run || !proc.turn.active) throw runNotFound(run);
    const read = readAgentNode(ctx, task.id, current.node);
    if (!proc.turn.active) throw runNotFound(run);
    if (!read.ok) throw new CoreError('CONFLICT', read.error);
    const { definition, node } = read;
    if (view === 'output') return outputOf(definition, node);
    const runs = activeRuns(ctx.tasks.runs(task.id));
    if (view === 'map') {
      return {
        start: definition.start,
        current: node.id,
        completed: runs.filter((item) => item.status === 'done').map((item) => item.node),
        nodes: definition.nodes.map((item) => ({ id: item.id, name: item.name, type: item.type })),
        edges: definition.edges.map(({ from, to, when, repeat }) => defined({ from, to, when, repeat })),
      };
    }
    let shared: string;
    try {
      shared = await ctx.tasks.prepareShared(task.workflow);
    } catch (error) {
      throw new CoreError('CONFLICT', problems.sharedUnavailable(errorMessage(error)));
    }
    if (!proc.turn.active) throw runNotFound(run);
    return {
      workflow: { id: task.workflow, name: definition.name },
      task: defined({
        id: task.id,
        title: task.title,
        trigger: task.trigger.on,
        status: task.status,
        reason: task.reason,
        progress: countProgress(runs, current, definition),
      }),
      node: defined({
        id: node.id,
        name: node.name,
        round: current.round?.number ?? 1,
        sessionFrom: current.sessionFrom,
        previous: runs.findLast((item) => item.status === 'done')?.node,
        next: definition.edges.filter((edge) => edge.from === node.id).map((edge) => edge.to),
      }),
      paths: { workspace: ctx.tasks.workspaceDir(task.id), shared },
    };
  });
}
