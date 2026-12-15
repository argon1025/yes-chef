// The engine's command and query results, as well as subscription events; HTTP error formats and request body are
// defined in api-types.ts.
import type { ProfileInput, ProfilePatch } from '../profiles/types.js';
import type { AppConfig } from '../config/types.js';
import type { Notification } from '../nodes/types.js';
import type { PluginMeta, ProfileDetailDef } from '../plugins/types.js';
import type { ChatEvent, ChatRecord, RunRecord, TaskEvent, TaskLast, TaskRecord } from '../records.js';
import type {
  Issue,
  ListItem,
  TriggerDefinition,
  PluginNodeShape,
  PluginSourceShape,
  WorkflowDefinition,
  WorkflowUi,
} from '../workflow/types.js';
import type { JsonSchema, JsonValue } from '../json.js';

export type {
  AgentInfo,
  Option,
  UserReply,
  UserQuestion,
  SubagentSnapshot,
  SubagentStatus,
} from '../agents/adapter.js';
export type { DefaultLanguage, Language } from '../languages.js';
export type { AppConfig, WorkflowGroup } from '../config/types.js';
export type { Notification } from '../nodes/types.js';
export type { PluginItem, PluginMarket, MarketPlugin, MarketCatalog, PluginChange } from '../plugins/types.js';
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
  TaskProgress,
  TaskLast,
  TaskRecord,
  ChatStatus,
  ChatRecord,
  ChatWorkflowRef,
  TextPart,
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
  WorkflowUi,
  NodeType,
  SessionSetting,
  AgentNode,
  AgentSettings,
  PluginNode,
  ConditionOp,
  ConditionNode,
  NodeDefinition,
  EdgeDefinition,
  TriggerOn,
  ItemSource,
  FixedSource,
  PluginSource,
  AgentSource,
  TriggerDefinition,
  ListItem,
  Issue,
  ValidationResult,
  PluginNodeShape,
  PluginSourceShape,
  ProfileRef,
} from '../workflow/types.js';

export type EngineErrorCode = 'NOT_FOUND' | 'INVALID' | 'CONFLICT' | 'FORBIDDEN';

export interface PluginFolder {
  path: string;
}

export interface PluginInfo extends PluginMeta {
  icon: boolean;
  error?: string;
  profiles: PluginProfileType[];
  nodes: PluginNodeInfo[];
  sources: PluginSourceInfo[];
}

export type ProfileDetailInfo = { id: string } & (
  Extract<ProfileDetailDef, { kind: 'label' }> | Omit<Extract<ProfileDetailDef, { kind: 'button' }>, 'execute'>
);

/** The return value or original error from the executed plugin is not exposed. */
export type ProfileActionResult = { ok: true } | { ok: false; reason: 'profile' | 'timeout' | 'failed' };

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
  error?: string;
  file?: string;
  triggers: TriggerDefinition[];
  counts: { active: number; attention: number; finished: number };
}

export interface WorkflowDetail {
  id: string;
  definition: WorkflowDefinition;
  errors: Issue[];
  warnings: Issue[];
}

export interface CreateTaskRequest {
  trigger: string;
  input?: JsonValue;
  items?: string[];
}

export interface TaskDetail {
  task: TaskRecord;
  results: Record<string, { name: string; result: JsonValue }>;
  runs: RunRecord[];
}

export interface CreateChatRequest extends ChatMessageRequest {
  agent: string;
  model: string;
}

export interface ChatMessageRequest {
  text: string;
  workflows?: string[];
  permission?: string;
}

export type DeclareResponse = { ok: true } | { ok: false; errors: string[] };

export interface ListState {
  status: 'idle' | 'fetching' | 'error';
  items: ListItem[];
  fetchedAt: string | null;
  error?: string;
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
  | { type: 'list'; workflow: string; trigger: string; list: ListState }
  | { type: 'notification'; notification: Notification }
  | { type: 'config'; config: AppConfig }
  | { type: 'plugins' }
  | { type: 'profiles' }
  | { type: 'chat'; chat: ChatRecord }
  | { type: 'chat-event'; chatId: string; event: ChatEvent }
  | { type: 'chat-deleted'; chatId: string };
