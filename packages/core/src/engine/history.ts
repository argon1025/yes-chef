import type { InstalledPlugins } from './ports.js';
import type { TaskDetail } from './contracts.js';
import type { ValueLookup } from '../nodes/bindings.js';
import type { RunRecord } from '../records.js';
import { nodeById } from '../workflow/graph.js';
import type { JsonValue } from '../json.js';
import type { AgentNode, WorkflowDefinition } from '../workflow/types.js';

const isDone = (run: RunRecord) => run.status === 'done';

// Even in plugins without an output schema in past records, the previous result might have been copied.
type NoResult = (run: RunRecord) => boolean;

function hasResult(run: RunRecord, noResult?: NoResult): run is RunRecord & { result: JsonValue } {
  return isDone(run) && (run.type === 'agent' || run.type === 'plugin') && run.result !== undefined && !noResult?.(run);
}

export function valueLookup(
  input: JsonValue,
  runs: readonly RunRecord[],
  { definition, noResult }: { definition?: WorkflowDefinition; noResult?: NoResult } = {},
): ValueLookup {
  return {
    input,
    result(nodeId) {
      const found = runs.findLast((run) => isDone(run) && run.node === nodeId);
      if (!found) return { status: 'not-run' };
      return hasResult(found, noResult) ? { status: 'done', value: found.result } : { status: 'no-result' };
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
  noResult?: NoResult,
): { node: string; result: JsonValue } | undefined {
  const found = runs.findLast((run) => hasResult(run, noResult) && run.node !== exceptNode);
  return found && { node: found.nodeName, result: found.result! };
}

export function latestResults(runs: readonly RunRecord[]): TaskDetail['results'] {
  const results: TaskDetail['results'] = Object.create(null);
  for (const run of runs) {
    if (!isDone(run)) continue;
    if (hasResult(run)) {
      results[run.node] = { name: run.nodeName, result: run.result };
    } else {
      delete results[run.node];
    }
  }
  return results;
}

// Even if there's no session in the final completion record, it does not revert to an older session.
export function chooseSession(node: AgentNode, runs: readonly RunRecord[]) {
  const { session } = node;
  if (session?.mode !== 'continue') return {};
  const source = runs.findLast((run) => run.node === session.from && isDone(run));
  if (source?.type !== 'agent' || !source.session) return { problem: 'missing' as const };
  if (source.agent !== node.agent) return { problem: 'agent' as const };
  if (source.model !== node.model) return { problem: 'model' as const };
  return { session: source.session };
}

export function resultlessRuns(definition: WorkflowDefinition, pluginNode: InstalledPlugins['pluginNode']): NoResult {
  return (run: RunRecord) => {
    if (run.type !== 'plugin') return false;
    const node = nodeById(definition, run.node);
    if (node?.type !== 'plugin') return false;
    const found = pluginNode(node.use);
    return found !== null && found.def.output === undefined;
  };
}
