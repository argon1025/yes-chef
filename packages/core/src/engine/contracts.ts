// The engine's command and query results, as well as subscription events; HTTP error formats and request body are
// defined in api-types.ts.
import type { Diagnostic } from '../errors.js';
import type { CronPause, StoredCron } from '../records.js';
export type { CronPause, CronResult } from '../records.js';
export type { CoreErrorCode, Diagnostic } from '../errors.js';
import type { ProfileInput, ProfilePatch } from '../profiles/types.js';
import type { AppConfig } from '../config/types.js';
import type { Notification } from '../nodes/types.js';
import type { PluginMeta, ProfileDetailDef } from '../plugins/types.js';
import type { ChatEvent, ChatRecord, RunRecord, TaskEvent, TaskLast, TaskRecord } from '../records.js';
import type { ListItem, TriggerDefinition, WorkflowDefinition, WorkflowUi } from '@yes-chef/workflow';
import type { WorkflowIssues, PluginNodeShape, PluginSourceShape } from '../workflow/types.js';
import type { JsonSchema, JsonValue } from '../json.js';

export type {
  AgentInfo,
  AgentUsage,
  ModelOption,
  UsageWindow,
  Option,
  UserReply,
  UserQuestion,
  SubagentSnapshot,
  SubagentStatus,
} from '../agents/adapter.js';
export type { DefaultLanguage, Language } from '../languages.js';
export type { AppConfig, WorkflowGroup } from '../config/types.js';
export type { Notification } from '../nodes/types.js';
export type {
  PluginItem,
  PluginMarket,
  MarketPlugin,
  MarketCatalog,
  PluginChange,
  MarketChange,
  MarketSettings,
} from '../plugins/types.js';
export type { JsonObject, JsonValue, JsonSchema } from '../json.js';
export type { ProfileInfo } from '../profiles/types.js';
export type {
  TaskStatus,
  TaskReasons,
  TaskReason,
  TaskState,
  TaskGroup,
  CurrentRun,
  RunRecord,
  ResultFile,
  StoredFile,
  CompositionRequest,
  ReviewRequest,
  TaskProgress,
  TaskLast,
  TaskRecord,
  ChatStatus,
  ChatRecord,
  ChatWorkflowRef,
  HumanAction,
  AgentEventBody,
  TaskEventBody,
  ChatEventBody,
  TaskEvent,
  ChatEvent,
  EventStamp,
} from '../records.js';
export type {
  Binding,
  BuiltinRef,
  TemplateBinding,
  NodeBinding,
  WorkflowDefinition,
  WorkflowShare,
  SharedPlugin,
  WorkflowInspection,
  WorkflowUi,
  NodeType,
  SessionSetting,
  AgentNode,
  AgentSettings,
  PluginNode,
  ConditionOp,
  BranchCase,
  ComposeNode,
  ReviewNode,
  Draft,
  ValueRef,
  ReviewDecision,
  Location,
  RoundInput,
  FeedbackTarget,
  Round,
  HistoryEntry,
  SessionPolicy,
  SwitchNode,
  EndNode,
  NodeDefinition,
  EdgeDefinition,
  TriggerOn,
  ItemSource,
  FixedSource,
  PluginSource,
  AgentSource,
  TriggerDefinition,
  ListItem,
} from '@yes-chef/workflow';
export type {
  Issue,
  WorkflowIssues,
  ValidationResult,
  PluginNodeShape,
  PluginSourceShape,
  ProfileRef,
} from '../workflow/types.js';

export interface PluginFolder {
  path: string;
}

export interface PluginInfo extends PluginMeta {
  icon: boolean;
  error?: Diagnostic;
  profiles: PluginProfileType[];
  nodes: PluginNodeInfo[];
  sources: PluginSourceInfo[];
}

export type ProfileDetailInfo = { id: string } & (
  Extract<ProfileDetailDef, { kind: 'label' }> | Omit<Extract<ProfileDetailDef, { kind: 'button' }>, 'execute'>
);

export interface CommandAck {
  ok: true;
}

interface PluginLabel {
  name: string;
  title: string;
  description?: string;
}

export interface PluginProfileType extends PluginLabel {
  details?: ProfileDetailInfo[];
  schema: JsonSchema;
}
export interface PluginNodeInfo extends PluginLabel, PluginNodeShape {
  icon: boolean;
}
export interface PluginSourceInfo extends PluginLabel, PluginSourceShape {
  icon: boolean;
}

/**
 * The CLI sets `withoutSecrets` because it must not carry secrets. The engine saves the profile even if required
 * secrets are missing, and the user enters them in the UI.
 */
interface ProfileOptions {
  withoutSecrets?: boolean;
}
export type CreateProfileRequest = ProfileInput & ProfileOptions;
export type UpdateProfileRequest = ProfilePatch & ProfileOptions;

export interface WorkflowSummary {
  id: string;
  icon?: WorkflowUi['icon'];
  name: string;
  error?: Diagnostic;
  file?: string;
  triggers: TriggerDefinition[];
  counts: { active: number; attention: number; finished: number };
}

export interface WorkflowDetail extends WorkflowIssues {
  id: string;
  /** Modification time of the saved workflow.json in milliseconds, including fractional precision. */
  revision?: number;
  definition: WorkflowDefinition;
}

export interface WorkflowReview extends WorkflowDetail {
  /** Only tasks created against the current revision are included. */
  totalTasks: number;
  priorTasks: number;
  sample: (Pick<
    TaskRecord,
    'id' | 'status' | 'reason' | 'createdAt' | 'updatedAt' | 'totalTokens' | 'costUsd' | 'improvementAt'
  > & { trigger: TaskRecord['trigger']['on'] })[];
}

export interface CreateTaskRequest {
  trigger: string;
  input?: JsonValue;
  items?: string[];
}

export interface TaskDetail {
  definition?: WorkflowDefinition;
  task: TaskRecord;
  results: Record<string, { name: string; result: JsonValue }>;
  runs: RunRecord[];
}

export type RunContextView = 'summary' | 'map' | 'output';

export interface RunSummary {
  workflow: { id: string; name: string };
  task: Pick<TaskRecord, 'id' | 'title' | 'status' | 'reason' | 'progress'> & { trigger: TriggerDefinition['on'] };
  node: { id: string; name: string; round: number; sessionFrom?: string; previous?: string; next: string[] };
  paths: { workspace: string; shared: string };
}

export interface RunMap {
  start: string;
  current: string;
  /** Completed node IDs in execution order. A re-run can repeat a node. */
  completed: string[];
  nodes: { id: string; name: string; type: RunRecord['type'] }[];
  edges: WorkflowDefinition['edges'];
}

export interface RunOutput {
  node: string;
  format: 'json' | 'text';
  schema?: JsonSchema;
  /** Explicit result references mapped to the IDs of the nodes that read them. */
  consumers: Record<string, string[]>;
}

export type RunContext = RunSummary | RunMap | RunOutput;

export interface CreateChatRequest {
  agent: string;
  model: string;
  effort?: string;
  text: string;
  workflows?: string[];
  permission?: string;
}

export interface ChatMessageRequest {
  text: string;
  /** Omit to preserve the selection. An empty string restores the CLI default. */
  effort?: string;
  /** Sequence of the last assistant message seen when responding. Used to reject duplicate or stale replies. */
  replyTo?: number;
  workflows?: string[];
  permission?: string;
}

export interface CronStatus extends StoredCron {
  trigger: string;
  runningAt: string | null;
  nextRunAt: string | null;
}

export type CronPeriod = 'once' | 'hour' | 'today' | 'hold' | CronPause;

export interface CronPreview {
  pause: CronPause;
  firstAt: string | null;
  count: number | null;
  more: boolean;
}

export interface SetCronPause {
  pause: CronPause | null;
  /** Reject a stale preview if the first affected appointment has passed or changed. */
  firstAt?: string;
}

export interface ListState {
  status: 'idle' | 'fetching' | 'error';
  items: ListItem[];
  fetchedAt: string | null;
  error?: Diagnostic;
  taken: string[];
}

export type { UpdateInfo, CliLinkStatus } from '../system/types.js';

export type StreamEvent =
  | { type: 'task'; task: TaskRecord }
  /**
   * An event was added to a task. `last` is present when the event changes the task's last-event summary. The engine
   * does not send a separate `task` event for that change, so the UI must apply `last` to the task.
   */
  | { type: 'task-event'; taskId: string; event: TaskEvent; last?: TaskLast }
  | { type: 'workflows' }
  | { type: 'cron'; workflow: string; status: CronStatus }
  | { type: 'tasks-deleted'; taskIds: string[] }
  | { type: 'list'; workflow: string; trigger: string; list: ListState }
  | { type: 'notification'; notification: Notification }
  | { type: 'config'; config: AppConfig }
  | { type: 'plugins' }
  | { type: 'markets' }
  | { type: 'profiles' }
  | { type: 'chat'; chat: ChatRecord }
  | { type: 'chat-event'; chatId: string; event: ChatEvent }
  | { type: 'chat-deleted'; chatId: string };
