import type { NodeType, RunRecord, TaskDetail } from '@yes-chef/core/api';
import type { EventOf, Row, RunGroup } from '../../conversation';

/**
 * Task inputs and run-specific records. Even if the same node is rerun, inputs and outputs are not merged across
 * executions.
 */
export interface Step {
  key: string;
  name?: string;
  type?: NodeType;
  at: string;
  agent?: string;
  model?: string;
  continued?: boolean;
  attempt?: number;
  record?: RunRecord;
  rows: Row[];
}

export function taskSteps({ task, runs }: TaskDetail, groups: readonly RunGroup[]): Step[] {
  const byRun = new Map(groups.map((group) => [group.key, group]));
  const records = new Map(runs.map((record) => [record.run, record]));
  const start = groups.find((group) => !group.start);
  const steps: Step[] = [{ key: 'task', at: task.createdAt, rows: start?.rows ?? [] }];

  // Completion records and conversation events originate from separate requests. Failure to read events does not
  // affect the retention of completed outputs.
  const keys = new Set(records.keys());
  for (const group of groups) if (group.start) keys.add(group.key);
  if (task.current) keys.add(task.current.run);

  const attempts = new Map<string, number>();
  const sessions = new Set<string>();
  for (const key of keys) {
    const group = byRun.get(key);
    const record = records.get(key);
    const current = task.current?.run === key ? task.current : undefined;
    const run = record ?? current;
    const event = group?.start;
    const node = event?.node ?? run?.node ?? key;
    const attempt = (attempts.get(node) ?? 0) + 1;
    attempts.set(node, attempt);
    const session = event?.session ?? group?.session ?? run?.session;
    steps.push({
      key,
      name: event?.name || run?.nodeName,
      type: event?.type ?? run?.type,
      at: event?.at ?? run?.startedAt ?? task.createdAt,
      agent: event?.agent ?? run?.agent,
      model: event?.model ?? run?.model,
      continued: event?.sessionMode === 'continue' || (session !== undefined && sessions.has(session)),
      attempt,
      record,
      rows: group?.rows ?? [],
    });
    if (session) sessions.add(session);
  }
  return steps;
}

/** User messages and tools are shown in order, while state transitions are displayed condensed. */
export type StepInputEvent = EventOf<'prompt' | 'user' | 'condition' | 'plugin-start'>;

export function stepRows(step: Step) {
  let input: StepInputEvent | undefined;
  const conversation: Row[] = [];
  const history: Row[] = [];
  let failure = step.record?.error;
  for (const row of step.rows) {
    if (row.type === 'event') {
      const event = row.event;
      // Failed runs may retain error reasons from a prior state change, before the completion record.
      if (step.record?.status === 'failed' && event.kind === 'status' && event.reason === 'error' && event.message) {
        failure = event.message;
      }
      // Additional messages sent during completion confirmation serve as inputs for a new execution of the same
      // node.
      if (
        !input &&
        (event.kind === 'condition' ||
          event.kind === 'plugin-start' ||
          (step.type === 'agent' && (event.kind === 'prompt' || (event.kind === 'user' && conversation.length === 0))))
      ) {
        input = event;
        continue;
      }
      if (
        event.kind === 'status' ||
        event.kind === 'human' ||
        event.kind === 'node-end' ||
        event.kind === 'declared' ||
        (event.kind === 'plugin-end' && event.ok)
      ) {
        history.push(row);
        continue;
      }
    }
    conversation.push(row);
  }
  // During completion confirmation, the interface must remain available for responding, even in long
  // conversations.
  const canReply = conversation.some(
    (row) => row.type === 'text' && row.live && row.event.parts.some((part) => part.type === 'a2ui' && part.hasAction),
  );
  const fold =
    step.record?.status === 'done' &&
    !canReply &&
    (conversation.length > 4 ||
      conversation.some(
        (row) =>
          row.type === 'text' &&
          row.event.parts.some(
            (part) => part.type === 'text' && (part.text.length > 500 || part.text === step.record?.result),
          ),
      ));
  return { input, conversation, history, fold, failure };
}
