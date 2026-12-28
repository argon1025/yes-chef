import type { Diagnostic } from './errors.js';
import type { PendingRequest as Approval, SubagentSnapshot } from './agents/adapter.js';
import type {
  AgentSettings,
  Round,
  RoundInput,
  Draft,
  JsonSchema,
  ListItem,
  NodeType,
  TaskMode,
  TriggerOn,
  WorkflowDefinition,
} from '@yes-chef/workflow';
import type { JsonValue } from './json.js';

export type TaskPlan = WorkflowDefinition;

export interface StoredFile {
  /** Relative to the workspace of the task or conversation that owns the file. */
  path: string;
  filename: string;
  size: number;
  mediaType: string;
}

export interface Upload {
  name: string;
  data: Uint8Array;
}

export interface WorkspaceFile {
  file: Omit<StoredFile, 'path'>;
  open(range?: { start: number; end: number }): Promise<ReadableStream<Uint8Array>>;
}

/** An occurrence has its own ID even when another result shares the file or display name. */
export interface ResultFile extends StoredFile {
  id: string;
  pointer: string;
  name: string;
}

export interface CompositionRequest {
  question: string;
  schema: JsonSchema;
  draft?: Draft;
}

export interface ReviewRequest {
  question: string;
  start: string;
}

export interface TaskReasons {
  queued: never;
  running: never;
  'action-required': 'question' | 'approval' | 'review';
  stopped: 'error' | 'undeclared' | 'interrupted';
  finished: 'done' | 'closed' | 'failed';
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
  effort?: string;
  permission?: string;
  session?: string;
  /** Last session total included in the task, used to count only the increase on resume. */
  sessionTokens?: number;
  startedAt: string;
  round?: Round;
}
export interface CurrentRun extends Run {
  done?: boolean;
  /** The node whose session was selected when this run started. */
  sessionFrom?: string;
  approval?: Approval;
  composition?: CompositionRequest;
  review?: ReviewRequest;
  /** If terminated before the turn ends, this value is restored upon recovery. */
  declared?: { state: 'done'; result: JsonValue; files?: ResultFile[] } | { state: 'ask' };
  use?: string;
  profile?: string;
  /** If a polling state exists, execution is skipped upon restart. */
  state?: JsonValue;
}

export interface RunRecord extends Run {
  repeat?: RoundInput;
  status: 'done' | 'failed' | 'cancelled';
  result?: JsonValue;
  files?: ResultFile[];
  error?: Diagnostic;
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
  /** Sum of tokens reported by agent sessions. Absent when no usage was reported. */
  totalTokens?: number;
  /** Definition revision captured under the workflow lock at task creation. */
  workflowRevision?: number;
  /** Latest invitation to review the workflow. Null if no qualifying activity, absent in legacy records. */
  improvementAt?: string | null;
  trigger: {
    id: string;
    on: TriggerOn;
    /** Even if start settings change after execution, the original task's unit and target ID are preserved. */
    selection?: { mode: TaskMode; ids: string[] };
  };
  input: JsonValue;
  /** Files sent with the task input. Every node that receives the input receives these too. */
  attachments?: StoredFile[];
  status: TaskStatus;
  reason?: TaskReason;
  statusMemo?: string;
  error?: Diagnostic;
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

export type HumanAction = 'proceed' | 'rerun' | 'close' | 'resume' | 'interrupt';
export type AgentEventBody =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; name: string; input: unknown; startsSubagent: boolean }
  | { kind: 'subagent'; agent: SubagentSnapshot }
  | { kind: 'compact'; preTokens: number; postTokens: number | null }
  | ({ kind: 'approval-request' } & Approval)
  | { kind: 'approval-answer'; id: string; allow: boolean; answers?: string[][] }
  | { kind: 'turn-end'; ok: boolean; error?: Diagnostic; costUsd?: number };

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
      effort?: string;
      sessionMode?: 'new' | 'continue';
    }
  | { kind: 'prompt'; text: string }
  | { kind: 'user'; text: string; attachments?: StoredFile[] }
  | { kind: 'declared'; state: 'done' | 'ask'; result?: JsonValue }
  | { kind: 'declare-rejected'; error: Diagnostic }
  | { kind: 'stop-blocked'; count: number }
  | { kind: 'plugin-start'; use: string; input: JsonValue; profile?: string }
  | { kind: 'plugin-wait'; state: JsonValue; intervalSeconds: number }
  | { kind: 'plugin-end'; ok: boolean; error?: Diagnostic }
  | { kind: 'compose'; question: string }
  | { kind: 'review'; question: string }
  | { kind: 'switch'; left?: JsonValue; branch: string }
  | { kind: 'notify'; title: string; body: string }
  | { kind: 'title'; title: string; previous: string }
  | { kind: 'node-end'; status: RunRecord['status']; error?: Diagnostic }
  | {
      kind: 'status';
      status: TaskStatus;
      reason?: TaskReason;
      statusMemo?: string;
      error?: Diagnostic;
      awaitingAnswer?: boolean;
    }
  | { kind: 'human'; action: HumanAction };

export type ChatEventBody =
  | AgentEventBody
  | { kind: 'user'; text: string; workflows?: ChatWorkflowRef[]; attachments?: StoredFile[] }
  | { kind: 'human'; action: 'interrupt' }
  | { kind: 'error'; error: Diagnostic }
  | { kind: 'plugins-required'; plugins: string[] }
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

export interface CronPause {
  /** Inclusive start and exclusive end, in UTC. A null end requires manual resumption. */
  startAt: string;
  endAt: string | null;
}

export type CronResult =
  | { kind: 'completed'; created: number }
  | { kind: 'failed'; created: number; failed: number; error: Diagnostic }
  | { kind: 'skipped'; reason: 'paused' | 'busy' };

export interface StoredCron {
  pause: CronPause | null;
  /** Kept separately because skips can fill the entire history. */
  lastRunAt: string | null;
  recent: { scheduledAt: string; result: CronResult }[];
}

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
  'action-required': 'attention',
  stopped: 'attention',
  finished: 'finished',
};

export function isState<S extends TaskStatus>(task: StateOf, status: S, reason?: TaskReasons[S]): boolean {
  return task.status === status && (reason === undefined || task.reason === reason);
}

export function canInterrupt(task: StateOf): boolean {
  return TASK_GROUP[task.status] === 'active' || isState(task, 'action-required', 'approval');
}

/** null is valid plugin state. An absent state means the plugin has not started polling. */
export function hasPollingState(
  current?: CurrentRun | null,
): current is CurrentRun & { use: string; state: JsonValue } {
  return current?.type === 'plugin' && !current.done && current.use !== undefined && current.state !== undefined;
}

/** A polling plugin can resume without repeating its external request. */
export function needsQuitConfirmation(task: Pick<TaskRecord, 'status' | 'reason' | 'current'>): boolean {
  return canInterrupt(task) && !hasPollingState(task.current);
}
