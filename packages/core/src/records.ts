import type { PendingRequest as Approval, SubagentSnapshot } from './agents/adapter.js';
import type { AgentSettings, ConditionOp, ListItem, NodeType, TaskMode, TriggerOn } from './workflow/types.js';
import type { JsonValue } from './json.js';

export interface TaskReasons {
  queued: never;
  running: never;
  waiting: never;
  'action-required': 'question' | 'approval' | 'review';
  stopped: 'error' | 'undeclared' | 'interrupted';
  finished: 'done' | 'closed';
}

export type TaskStatus = keyof TaskReasons;
export type TaskReason = TaskReasons[TaskStatus];
export type TaskState = {
  [S in TaskStatus]: [TaskReasons[S]] extends [never]
    ? { status: S; reason?: undefined }
    : { status: S; reason: TaskReasons[S] };
}[TaskStatus];
export type TaskGroup = 'active' | 'attention' | 'finished';

interface Cost {
  costUsd?: number;
  /** Cumulative session cost at the last turn end. The cost of the next turn is the increase from this value. */
  sessionCostUsd?: number;
}
interface Run extends Cost {
  run: string;
  node: string;
  nodeName: string;
  type: NodeType;
  agent?: string;
  model?: string;
  permission?: string;
  session?: string;
  startedAt: string;
}
export interface CurrentRun extends Run {
  done?: boolean;
  approval?: Approval;
  /** If terminated before the turn ends, this value is restored upon recovery. */
  declared?: { state: 'done'; result: JsonValue } | { state: 'ask' };
  use?: string;
  profile?: string;
  /** If a polling state exists, execution is skipped upon restart. */
  state?: JsonValue;
}

export interface RunRecord extends Run {
  status: 'done' | 'failed' | 'cancelled';
  result?: JsonValue;
  error?: string;
  endedAt: string;
}

export interface TaskProgress {
  done: number;
  total: number;
}
export interface TaskLast {
  kind: 'text' | 'tool' | 'subagent' | 'approval' | 'plugin' | 'user';
  text: string;
  at: string;
}
interface Snapshot {
  id: string;
  title: string;
  costUsd?: number;
  createdAt: string;
  updatedAt: string;
}
export interface TaskRecord extends Snapshot {
  workflow: string;
  trigger: {
    id: string;
    on: TriggerOn;
    /** Even if start settings change after execution, the original task's unit and target ID are preserved. */
    selection?: { mode: TaskMode; ids: string[] };
  };
  input: JsonValue;
  status: TaskStatus;
  reason?: TaskReason;
  message?: string;
  current: CurrentRun | null;
  progress?: TaskProgress;
  last?: TaskLast;
}

export type ChatStatus = 'idle' | 'running' | 'approval';
export interface ChatRecord extends Snapshot, Cost, AgentSettings {
  sessionId?: string;
  status: ChatStatus;
  approval?: Approval;
}
export interface ChatWorkflowRef {
  id: string;
  name: string;
}

export type TextPart =
  | { type: 'text'; text: string }
  | { type: 'a2ui'; surfaceId: string; messages: object[]; hasAction: boolean }
  | { type: 'a2ui-error'; raw: string; error: string };

export type HumanAction = 'proceed' | 'rerun' | 'close' | 'resume' | 'interrupt';
export type AgentEventBody =
  | { kind: 'text'; parts: TextPart[] }
  | { kind: 'tool'; name: string; input: unknown; startsSubagent: boolean }
  | { kind: 'subagent'; agent: SubagentSnapshot }
  | { kind: 'compact'; preTokens: number; postTokens: number | null }
  | ({ kind: 'approval-request' } & Approval)
  | { kind: 'approval-answer'; id: string; allow: boolean; answers?: string[][] }
  | { kind: 'turn-end'; ok: boolean; message?: string; costUsd?: number };

/** events.jsonl only feeds the UI. Recovery reads task.json and runs.jsonl. */
export type TaskEventBody =
  | AgentEventBody
  | { kind: 'task-created'; trigger: TaskRecord['trigger'] }
  | {
      kind: 'node-start';
      type: NodeType;
      name: string;
      agent?: string;
      model?: string;
      sessionMode?: 'new' | 'continue';
    }
  | { kind: 'prompt'; text: string }
  | { kind: 'user'; text: string; display?: string }
  | { kind: 'declared'; state: 'done' | 'ask'; result?: JsonValue }
  | { kind: 'declare-rejected'; errors: string[] }
  | { kind: 'stop-blocked'; count: number }
  | { kind: 'plugin-start'; use: string; input: JsonValue; profile?: string }
  | { kind: 'plugin-wait'; state: JsonValue; intervalSeconds: number }
  | { kind: 'plugin-end'; ok: boolean; error?: string }
  | { kind: 'condition'; left?: JsonValue; op: ConditionOp; right?: JsonValue; result: boolean }
  | { kind: 'notify'; title: string; body: string }
  | { kind: 'title'; title: string; previous: string }
  | { kind: 'node-end'; status: RunRecord['status']; error?: string }
  | { kind: 'status'; status: TaskStatus; reason?: TaskReason; message?: string; awaitingAnswer?: boolean }
  | { kind: 'human'; action: HumanAction };

export type ChatEventBody =
  | AgentEventBody
  | { kind: 'user'; text: string; workflows?: ChatWorkflowRef[] }
  | { kind: 'human'; action: 'interrupt' }
  | { kind: 'error'; message: string }
  | { kind: 'workflow-saved'; workflow: string; name: string; created: boolean }
  | { kind: 'profile-saved'; profile: string; plugin: string; type: string; name: string; created: boolean };

export interface EventStamp {
  seq: number;
  at: string;
}
export type TaskEventInput = TaskEventBody & { run?: string; node?: string; session?: string };
export type TaskEvent = TaskEventInput & EventStamp;
export type ChatEventInput = ChatEventBody & { session?: string };
export type ChatEvent = ChatEventInput & EventStamp;

export interface StoredList {
  items: ListItem[];
  fetchedAt: string;
  /** Baseline used to determine new item eligibility from the previous cycle. Not updated via manual refresh. */
  seen?: string[];
  seenSource?: string;
}

type StateOf = Pick<TaskRecord, 'status' | 'reason'>;

export const TASK_GROUP: Readonly<Record<TaskStatus, TaskGroup>> = {
  queued: 'active',
  running: 'active',
  waiting: 'active',
  'action-required': 'attention',
  stopped: 'attention',
  finished: 'finished',
};

export function isState<S extends TaskStatus>(task: StateOf, status: S, reason?: TaskReasons[S]): boolean {
  return task.status === status && (reason === undefined || task.reason === reason);
}

export function isLive(task: StateOf): boolean {
  return task.status === 'queued' || task.status === 'running' || isState(task, 'action-required', 'approval');
}

export function canInterrupt(task: StateOf): boolean {
  return isLive(task) || task.status === 'waiting';
}
