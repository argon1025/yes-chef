import type { TaskDetail } from './contracts.js';
import type { ValueLookup } from '../nodes/bindings.js';
import type { RunRecord } from '../records.js';
import { nodeById } from '../workflow/graph.js';
import type { JsonValue } from '../json.js';
import type { AgentNode, WorkflowDefinition } from '../workflow/types.js';

function completedRun(runs: readonly RunRecord[], id: string) {
  return runs.findLast((run) => run.status === 'done' && run.node === id);
}

// Read the last completion per node, newest first. An output-free rerun supersedes an earlier value.
function* outputs(runs: readonly RunRecord[]) {
  const seen = new Set<string>();
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i]!;
    if (run.status !== 'done' || seen.has(run.node)) continue;
    seen.add(run.node);
    if (run.result !== undefined) yield { id: run.node, name: run.nodeName, result: run.result };
  }
}

export function valueLookup(
  input: JsonValue,
  runs: readonly RunRecord[],
  definition?: WorkflowDefinition,
): ValueLookup {
  return {
    input,
    result(nodeId) {
      const found = completedRun(runs, nodeId);
      if (!found) return { status: 'not-run' };
      return found.result !== undefined ? { status: 'done', value: found.result } : { status: 'no-result' };
    },
    name(nodeId) {
      const named = (name: string | undefined) => (name !== undefined && name.trim() !== '' ? name : undefined);
      const current = definition && nodeById(definition, nodeId)?.name;
      const recorded = runs.findLast((run) => run.node === nodeId)?.nodeName;
      return named(current) ?? named(recorded) ?? nodeId;
    },
  };
}

export function previousResult(
  runs: readonly RunRecord[],
  exceptNode?: string,
): { node: string; result: JsonValue } | undefined {
  for (const { id, name, result } of outputs(runs)) {
    if (id !== exceptNode) return { node: name, result };
  }
}

export function latestResults(runs: readonly RunRecord[]): TaskDetail['results'] {
  const results: TaskDetail['results'] = Object.create(null);
  for (const { id, name, result } of outputs(runs)) results[id] = { name, result };
  return results;
}

// Even if there's no session in the final completion record, it does not revert to an older session.
export function chooseSession(node: AgentNode, runs: readonly RunRecord[]) {
  const { session } = node;
  if (session?.mode !== 'continue') return {};
  const source = completedRun(runs, session.from);
  if (source?.type !== 'agent' || !source.session) return { problem: 'missing' as const };
  if (source.agent !== node.agent) return { problem: 'agent' as const };
  if (source.model !== node.model) return { problem: 'model' as const };
  return { session: source.session };
}
