import type { NodeType, RunRecord, TaskDetail, TaskEvent } from '@yes-chef/core/api';
import type { EventOf, Row, RunGroup } from '../../conversation';

/**
 * Task inputs and run-specific records. Even if the same node is rerun, inputs and outputs are not merged across
 * executions.
 */
export interface Step {
  key: string;
  node?: string;
  name?: string;
  type?: NodeType;
  agent?: string;
  model?: string;
  effort?: string;
  continued?: boolean;
  round?: number;
  record?: RunRecord;
  rows: Row[];
}

export function taskSteps({ task, runs }: TaskDetail, groups: readonly RunGroup[]): Step[] {
  const byRun = new Map(groups.map((group) => [group.key, group]));
  const records = new Map(runs.map((record) => [record.run, record]));
  const steps: Step[] = [{ key: 'task', rows: groups.find((group) => !group.start)?.rows ?? [] }];

  // Completion records and conversation events originate from separate requests. Failure to read events does not
  // affect the retention of completed outputs.
  const keys = new Set(records.keys());
  for (const group of groups) if (group.start) keys.add(group.key);
  if (task.current) keys.add(task.current.run);

  const sessions = new Set<string>();
  for (const key of keys) {
    const group = byRun.get(key);
    const record = records.get(key);
    const run = record ?? (task.current?.run === key ? task.current : undefined);
    const event = group?.start;
    const node = event?.node ?? run?.node ?? key;
    const session = event?.session ?? group?.session ?? run?.session;
    steps.push({
      key,
      node,
      name: event?.name || run?.nodeName,
      type: event?.type ?? run?.type,
      agent: event?.agent ?? run?.agent,
      model: event?.model ?? run?.model,
      effort: event?.effort ?? run?.effort,
      continued: event?.sessionMode ? event.sessionMode === 'continue' : session !== undefined && sessions.has(session),
      round: run?.round?.number,
      record,
      rows: group?.rows ?? [],
    });
    if (session) sessions.add(session);
  }
  return steps;
}

/** User messages and tools are shown in order, while state transitions are displayed condensed. */
export type StepInputEvent = EventOf<'prompt' | 'user' | 'switch' | 'compose' | 'review' | 'plugin-start'>;
export interface HistoryItem {
  event: TaskEvent;
  changes?: { count: number; events: TaskEvent[] };
}

function routine(event: EventOf<'status'>) {
  return (
    !event.statusMemo &&
    !event.error &&
    (event.status === 'running' || event.status === 'queued' || event.status === 'action-required')
  );
}

export function stepRows(step: Step) {
  let input: StepInputEvent | undefined;
  // Routine status updates can occur between every two calls. Interruptions must still separate them.
  const history: TaskEvent[] = [];
  const batches: Row[][] = [];
  let batch: Row[] | undefined;
  for (const row of step.rows) {
    if (row.type === 'event') {
      const event = row.event;
      if (
        !input &&
        (event.kind === 'switch' ||
          event.kind === 'compose' ||
          event.kind === 'review' ||
          event.kind === 'plugin-start' ||
          (step.type === 'agent' && (event.kind === 'prompt' || (event.kind === 'user' && !batches.length))))
      ) {
        input = event;
        batch = undefined;
        continue;
      }
      if (
        event.kind === 'status' ||
        event.kind === 'human' ||
        event.kind === 'node-end' ||
        event.kind === 'declared' ||
        (event.kind === 'plugin-end' && event.ok)
      ) {
        history.push(event);
        if (event.kind !== 'status' || !routine(event)) batch = undefined;
        continue;
      }
    }
    if (!batch) {
      batch = [];
      batches.push(batch);
    }
    batch.push(row);
  }
  return { input, batches, history };
}

/** Show a single current state for routine transitions. Keep stops, failures and user notes visible. */
export function statusHistory(history: TaskEvent[]) {
  const items: HistoryItem[] = [];
  let pending: TaskEvent[] = [];
  function flush() {
    if (!pending.length) return;
    const states = pending.filter((event) => event.kind === 'status');
    if (states.length > 1) items.push({ event: states.at(-1)!, changes: { count: states.length, events: pending } });
    else for (const event of pending) items.push({ event });
    pending = [];
  }
  for (const event of history) {
    // Each new question can have a declaration between the running and waiting events.
    if ((event.kind === 'status' && routine(event)) || (event.kind === 'declared' && event.state === 'ask')) {
      pending.push(event);
    } else {
      flush();
      items.push({ event });
    }
  }
  flush();
  return items;
}
