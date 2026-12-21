import {
  atPointer,
  joinPointer,
  nodeById,
  sessionMismatch,
  type AgentNode,
  type HistoryEntry,
  type Loop,
  type Round,
  type WorkflowDefinition,
} from '@yes-chef/workflow';
import type { TaskDetail } from '../contracts.js';
import type { ValueLookup } from '../../nodes/bindings.js';
import type { RunRecord } from '../../records.js';
import { defined, type JsonValue } from '../../json.js';
import { parseRef } from '../../workflow/refs.js';

/** Normal bindings see only the live path. A request ends a pass, including branches skipped on the next pass. */
export function activeRuns(runs: readonly RunRecord[]) {
  const path: RunRecord[] = [];
  for (const record of runs) {
    if (record.status !== 'done') continue;
    if (record.repeat) {
      while (path.length && path.at(-1)?.round?.loop === record.node) path.pop();
    } else path.push(record);
  }
  return path;
}

export function historyEntries(runs: readonly RunRecord[], scope?: Round): HistoryEntry[] {
  return runs.flatMap((r) => {
    if (r.status !== 'done' || (scope && (r.round?.loop !== scope.loop || r.round.number !== scope.number))) return [];
    return [defined({ runID: r.run, node: r.node, round: r.round, result: r.result, input: r.repeat })];
  });
}

/** Count successful user requests only. Failed attempts, restoration and retries stay in their original pass. */
export function pass(runs: readonly RunRecord[], loop?: Loop) {
  if (!loop) return;
  const last = runs.findLast((r) => r.status === 'done' && r.node === loop.edge.from && r.repeat);
  return { loop: loop.edge.from, number: (last?.round?.number ?? 0) + 1 };
}

export function completedRun(runs: readonly RunRecord[], node: string) {
  return runs.findLast((r) => r.node === node && r.status === 'done');
}

export function valueLookup(
  input: JsonValue,
  path: readonly RunRecord[],
  definition?: WorkflowDefinition,
): ValueLookup {
  return {
    input,
    name(id) {
      const label = definition && nodeById(definition, id)?.name;
      return label?.trim() ? label : completedRun(path, id)?.nodeName?.trim() || id;
    },
    result(id) {
      const entry = completedRun(path, id);
      if (!entry) return { status: 'not-run' };
      return entry.result === undefined ? { status: 'no-result' } : { status: 'done', value: entry.result };
    },
  };
}

export function latestResults(path: readonly RunRecord[]): TaskDetail['results'] {
  const results: TaskDetail['results'] = Object.create(null);
  for (const r of path) {
    if (r.status !== 'done') continue;
    if (r.result === undefined) delete results[r.node];
    else results[r.node] = { name: r.nodeName, result: r.result };
  }
  return results;
}

export function previousResult(path: readonly RunRecord[], exclude?: string) {
  const seen = new Set<string>(exclude ? [exclude] : []);
  // After a review, implicit handoff stops at the start of the accepted pass.
  // Explicit bindings can still read inputs from before the loop.
  let boundary: Round | undefined;
  for (let i = path.length - 1; i >= 0; i--) {
    const r = path[i]!;
    if (r.status !== 'done' || seen.has(r.node)) continue;
    if (boundary && (r.round?.loop !== boundary.loop || r.round.number !== boundary.number)) return;
    if (r.type === 'review') boundary = r.round;
    seen.add(r.node);
    if (r.result !== undefined) return { id: r.node, node: r.nodeName, result: r.result, hasFiles: !!r.files?.length };
  }
}

export function linkedFiles(source: RunRecord, pointer: string, dest: string) {
  return (
    source.files?.flatMap((file) => {
      if (file.pointer !== pointer && !file.pointer.startsWith(pointer + '/')) return [];
      return [{ ...file, pointer: dest + file.pointer.slice(pointer.length) }];
    }) ?? []
  );
}

/** Bindings with dots use the same literal-key precedence as readProperty. */
export function resultFiles(path: RunRecord[], ref: string) {
  const key = parseRef(ref);
  if (!key) return;
  const source = completedRun(path, key.source);
  if (!source?.files || source.result === undefined) return;
  let pointer = '';
  let rest = key.property;
  while (rest) {
    const here = atPointer(source.result, pointer);
    if (!here || typeof here !== 'object') return;
    const dot = rest.indexOf('.');
    const field = dot < 0 || Object.hasOwn(here, rest) ? rest : rest.slice(0, dot);
    pointer = joinPointer(pointer, field);
    rest = rest === field ? undefined : rest.slice(dot + 1);
  }
  const files = linkedFiles(source, pointer, '');
  return files.length ? files : undefined;
}

export function agentSession(node: AgentNode, runs: RunRecord[], path: RunRecord[], loop?: Loop) {
  const { session: initial } = node;
  const current = pass(runs, loop);
  const repeating = current && current.number > 1;
  const mode = repeating ? loop?.edge.repeat.session : initial?.mode;
  if (!mode || mode === 'new') return {};
  const prior = repeating
    ? runs.findLast(
        (r) =>
          r.status === 'done' &&
          r.node === node.id &&
          r.round?.loop === current.loop &&
          r.round.number === current.number - 1,
      )
    : initial?.mode === 'continue'
      ? completedRun(path, initial.from)
      : undefined;
  if (!prior?.session || prior.type !== 'agent') return repeating ? {} : { problem: 'missing' as const };
  const problem = sessionMismatch(node, prior);
  if (problem) return { problem };
  const compact = repeating ? mode === 'compact' : initial?.mode === 'continue' && initial.compact;
  return { session: prior.session, sessionFrom: prior.node, compact };
}
