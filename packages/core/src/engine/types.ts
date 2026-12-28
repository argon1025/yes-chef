export { LANGUAGES } from '../languages.js';
import { CoreError, diagnostic } from '../errors.js';
import type * as Api from './contracts.js';
import type { SystemApi } from '../system/types.js';
import type { ReadIcon } from '../plugins/types.js';
import type { Upload, WorkspaceFile } from '../records.js';

export { CoreError, diagnostic };
export type { Upload, WorkspaceFile };

export function runNotFound(run: string): CoreError {
  return new CoreError('NOT_FOUND', diagnostic('RUN_NOT_ACTIVE', `Node run ${run} is no longer active.`, { run }));
}

/**
 * Where a request came from. The CLI sends the conversation ID when the assistant runs it, and the engine logs the
 * workflows and profiles that request saves in the conversation. Unknown conversations are ignored.
 */
export interface RequestOrigin {
  chat?: string;
}

export interface WorkflowSaveOptions extends RequestOrigin {
  strict?: boolean;
}

/** A review is read-only. Each import step permits only the creation operations unlocked so far. */
export type ChatRestriction = 'review' | 'inspect' | 'create-profile' | 'create-workflow';

export interface ChatApi {
  chatRestriction(chat: string): ChatRestriction | undefined;
  /** Ordered by most recent changes. */
  listChats(): Api.ChatRecord[];
  getChat(id: string): Api.ChatRecord;
  getChatEvents(id: string, after?: number): Promise<Api.ChatEvent[]>;
  createChat(request: Api.CreateChatRequest, uploads?: readonly Upload[]): Promise<Api.ChatRecord>;
  setChatPermission(id: string, permission: string): Promise<Api.ChatRecord>;
  sendChatMessage(id: string, request: Api.ChatMessageRequest, uploads?: readonly Upload[]): Promise<Api.ChatRecord>;
  /** `path` is relative to the conversation workspace. */
  getChatFile(id: string, path: string): Promise<WorkspaceFile>;
  answerChatApproval(id: string, approval: string, reply: Api.UserReply): Promise<Api.ChatRecord>;
  interruptChat(id: string): Promise<Api.ChatRecord>;
  deleteChat(id: string): Promise<void>;
}

export interface PluginApi {
  listMarkets(): readonly Api.PluginMarket[];
  marketSettings(): Api.MarketSettings;
  changeMarket(request: Api.MarketChange): Promise<void>;
  browseMarket(id: string): Promise<Api.MarketCatalog>;
  changePlugin(request: Api.PluginChange, language?: Api.Language): Promise<Api.PluginInfo[]>;
  listPlugins(language?: Api.Language): Api.PluginInfo[];
  reloadPlugins(language?: Api.Language): Promise<Api.PluginInfo[]>;
  getPluginFolder(): Api.PluginFolder;
  getPluginIcon: ReadIcon;
  listProfiles(): Api.ProfileInfo[];
  createProfile(request: Api.CreateProfileRequest, origin?: RequestOrigin): Promise<Api.ProfileInfo>;
  updateProfile(id: string, request: Api.UpdateProfileRequest, origin?: RequestOrigin): Promise<Api.ProfileInfo>;
  runProfileAction(id: string, action: string): Promise<Api.CommandAck>;
  deleteProfile(id: string): Promise<void>;
}

export interface SharingApi {
  shareWorkflow(id: string, description?: string): Promise<Api.WorkflowShare>;
  inspectWorkflow(share: unknown, language?: Api.Language): Promise<Api.WorkflowInspection>;
  inspectAttachment(chat: string, filename: string): Promise<Api.WorkflowInspection>;
}

export interface WorkflowApi {
  reviewWorkflow(id: string, origin?: RequestOrigin): Promise<Api.WorkflowReview>;
  listWorkflows(): Promise<Api.WorkflowSummary[]>;
  getWorkflow(id: string): Promise<Api.WorkflowDetail>;
  getWorkflowSource(id: string): Promise<{ id: string; source: string }>;
  validateWorkflow(definition: unknown): Promise<Api.ValidationResult>;
  createWorkflow(
    id: string | undefined,
    definition: unknown,
    options?: WorkflowSaveOptions,
  ): Promise<Api.WorkflowDetail>;
  updateWorkflow(id: string, definition: unknown, options?: WorkflowSaveOptions): Promise<Api.WorkflowDetail>;
  getWorkflowSchema(): Api.JsonSchema;
  deleteTaskHistory(workflow: string, taskIds: readonly string[]): Promise<void>;
  deleteWorkflow(id: string): Promise<void>;
}

export interface TriggerApi {
  getCron(workflow: string): Promise<Api.CronStatus[]>;
  previewCron(workflow: string, trigger: string, period: Api.CronPeriod): Promise<Api.CronPreview>;
  setCronPause(workflow: string, trigger: string, request: Api.SetCronPause): Promise<Api.CronStatus>;
  createTask(workflow: string, request: Api.CreateTaskRequest, uploads?: readonly Upload[]): Promise<Api.TaskRecord>;
  triggerByCli(workflow: string, input: Api.JsonValue, trigger?: string): Promise<Api.TaskRecord>;
  getList(workflow: string, trigger: string): Promise<Api.ListState>;
  refreshList(workflow: string, trigger: string): Promise<Api.ListState>;
}

export interface ConversationApi extends ChatApi {
  listTasks(filter?: { workflow?: string; status?: Api.TaskStatus }): Api.TaskRecord[];
  getTask(id: string): Api.TaskDetail;
  /** `path` is relative to the task workspace. */
  getTaskFile(id: string, path: string): Promise<WorkspaceFile>;
  getTaskByRunId(run: string): Api.TaskDetail;
  getRunContext(run: string, view: Api.RunContextView): Promise<Api.RunContext>;
  getRunHistory(run: string, round?: number): Api.HistoryEntry[];
  getRunResult(run: string, node: string): Api.TaskDetail['results'][string];
  getTaskEvents(id: string, after?: number, limit?: number): Promise<Api.TaskEvent[]>;
  sendMessage(task: string, run: string, text: string, uploads?: readonly Upload[]): Promise<Api.TaskRecord>;
  answerApproval(task: string, approval: string, reply: Api.UserReply): Promise<Api.TaskRecord>;
  proceed(task: string, run: string): Promise<Api.TaskRecord>;
  rerun(task: string): Promise<Api.TaskRecord>;
  close(task: string, memo?: string): Promise<Api.TaskRecord>;
  submitComposition(task: string, run: string, draft: Api.Draft): Promise<Api.TaskRecord>;
  submitReview(task: string, run: string, decision: Api.ReviewDecision): Promise<Api.TaskRecord>;
  resume(task: string): Promise<Api.TaskRecord>;
  interrupt(task: string, memo?: string): Promise<Api.TaskRecord>;

  declareDone(run: string, raw: string): Promise<Api.CommandAck>;
  declareAsk(run: string): Promise<Api.CommandAck>;
}

export interface EngineApi extends PluginApi, WorkflowApi, SharingApi, TriggerApi, ConversationApi {
  readonly system: SystemApi;
  getConfig(): Api.AppConfig;
  updateConfig(patch: Partial<Api.AppConfig>): Promise<Api.AppConfig>;
  listAgents(): Promise<Api.AgentInfo[]>;
  getAgentUsage(id: string): Promise<Api.AgentUsage | null>;
  subscribe(listener: (event: Api.StreamEvent) => void): () => void;
}
