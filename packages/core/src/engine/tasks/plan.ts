import { WorkflowGraph, type NodeDefinition } from '@yes-chef/workflow';
import { diagnostic, errorMessage } from '../../errors.js';
import type { RunRecord, TaskRecord } from '../../records.js';
import { refsOf } from '../../workflow/refs.js';
import { localTimestamp } from '../local-time.js';
import { problems } from '../problems.js';
import { activeRuns, valueLookup, historyEntries } from './journal.js';
import { feedbackFor } from './feedback.js';
import { attachedPaths, fail, taskPlan, type TaskContext } from './state.js';

export type Plan = { graph: WorkflowGraph; path: RunRecord[]; runs: RunRecord[] };

/** Rebuild once on entry from a trigger, a user action, or an asynchronous completion. */
export function openPlan(ctx: TaskContext, task: TaskRecord): Plan | undefined {
  const read = taskPlan(ctx, task.id);
  if (!read.ok) {
    fail(ctx, task, read.error);
    return;
  }
  const graph = new WorkflowGraph(read.definition);
  if (graph.hasCycle()) {
    fail(ctx, task, diagnostic('cycle', 'Forward connections must not form a cycle.'));
    return;
  }
  if (graph.loops.invalid.size) {
    fail(ctx, task, diagnostic('repeat-path', 'Invalid loop boundary.'));
    return;
  }
  const runs = ctx.tasks.runs(task.id).slice();
  return { graph, runs, path: activeRuns(runs) };
}

export async function inputs(ctx: TaskContext, task: TaskRecord, plan: Plan, node: NodeDefinition) {
  const { graph, path } = plan;
  const lookup = valueLookup(task.input, path, graph.definition);
  const { round, startedAt } = task.current!;
  const refs = refsOf(node).map(({ ref }) => ref);
  // The template and the automatic prompt sections use the same round and file values.
  const feedback = node.type === 'agent' || refs.includes('$round.input') ? feedbackFor(plan.runs, round) : undefined;
  const attachments =
    node.type === 'agent' || refs.includes('$task.attachments') ? attachedPaths(ctx, task.id, task.attachments) : [];
  const values = { lookup, refs, feedback, attachments };
  if (!refs.some((ref) => ref.startsWith('$'))) return values;
  let shared: string | undefined;
  if (refs.includes('$workflow.shared')) {
    try {
      shared = await ctx.tasks.prepareShared(task.workflow);
    } catch (error) {
      fail(ctx, task, problems.sharedUnavailable(errorMessage(error)));
      return;
    }
  }
  const now = localTimestamp(startedAt);
  lookup.builtins = {
    '$round.input': feedback ?? task.input,
    '$round.number': round?.number ?? 1,
    $history: refs.includes('$history') ? historyEntries(plan.runs) : undefined,
    $now: now,
    $today: now.slice(0, 10),
    '$task.workspace': ctx.tasks.workspaceDir(task.id),
    '$workflow.shared': shared,
    '$task.title': task.title,
    '$task.id': task.id,
    '$task.createdAt': localTimestamp(task.createdAt),
    '$task.attachments': attachments,
    '$workflow.name': graph.definition.name,
    '$node.name': node.name,
    '$trigger.on': task.trigger.on,
  };
  return values;
}
