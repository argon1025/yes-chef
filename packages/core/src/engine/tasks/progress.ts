import type { CurrentRun, RunRecord, TaskProgress } from '../../records.js';
import { WorkflowGraph, type WorkflowDefinition } from '@yes-chef/workflow';

export function countProgress(
  runs: readonly RunRecord[],
  current: Pick<CurrentRun, 'node' | 'done'>,
  definition: WorkflowDefinition | WorkflowGraph | undefined,
  { finished = false }: { finished?: boolean } = {},
): TaskProgress {
  const doneNodes = new Set(runs.filter((run) => run.status === 'done').map((run) => run.node));
  const ended = current.done === true;
  if (!ended) doneNodes.delete(current.node);
  const done = doneNodes.size;
  if (finished) return { done, total: done };
  // If the branch has not been determined yet, use the longest path among the remaining paths.
  const remaining = definition
    ? (definition instanceof WorkflowGraph ? definition : new WorkflowGraph(definition)).remaining(current.node, ended)
    : Number(!ended);
  return { done, total: done + remaining };
}
