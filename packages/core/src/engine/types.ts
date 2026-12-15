import type * as Api from './contracts.js';
import type { SystemApi } from '../system/types.js';
import type { ReadIcon } from '../plugins/types.js';

export class EngineError extends Error {
  constructor(
    readonly code: Api.EngineErrorCode,
    message: string,
    readonly issues?: Api.Issue[],
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

export function runNotFound(run: string): EngineError {
  return new EngineError(
    'NOT_FOUND',
    `Node run ${run} is no longer active. Completed runs cannot accept declarations.`,
  );
}

/**
 * Where a request came from. The CLI sends the conversation ID when the assistant runs it, and the engine logs the
 * workflows and profiles that request saves in the conversation. Unknown conversations are ignored.
 */
export interface RequestOrigin {
  chat?: string;
}

export interface ChatApi {
  /** Ordered by most recent changes. */
  listChats(): Api.ChatRecord[];
  getChat(id: string): Api.ChatRecord;
  getChatEvents(id: string, after?: number): Promise<Api.ChatEvent[]>;
  createChat(request: Api.CreateChatRequest): Promise<Api.ChatRecord>;
  sendChatMessage(id: string, request: Api.ChatMessageRequest): Promise<Api.ChatRecord>;
  answerChatApproval(id: string, approval: string, reply: Api.UserReply): Promise<Api.ChatRecord>;
  interruptChat(id: string): Promise<Api.ChatRecord>;
  deleteChat(id: string): Promise<void>;
}

export interface PluginApi {
  listMarkets(): readonly Api.PluginMarket[];
  browseMarket(id: string): Promise<Api.MarketCatalog>;
  changePlugin(request: Api.PluginChange): Promise<Api.PluginInfo[]>;
  listPlugins(): Api.PluginInfo[];
  reloadPlugins(): Promise<Api.PluginInfo[]>;
  getPluginFolder(): Api.PluginFolder;
  getPluginIcon: ReadIcon;
  listProfiles(): Api.ProfileInfo[];
  createProfile(request: Api.CreateProfileRequest, origin?: RequestOrigin): Promise<Api.ProfileInfo>;
  updateProfile(id: string, request: Api.UpdateProfileRequest, origin?: RequestOrigin): Promise<Api.ProfileInfo>;
  runProfileAction(id: string, action: string): Promise<Api.ProfileActionResult>;
  deleteProfile(id: string): Promise<void>;
}

export interface WorkflowApi {
  listWorkflows(): Promise<Api.WorkflowSummary[]>;
  getWorkflow(id: string): Promise<Api.WorkflowDetail>;
  validateWorkflow(definition: unknown): Promise<Api.ValidationResult>;
  createWorkflow(id: string | undefined, definition: unknown, origin?: RequestOrigin): Promise<Api.WorkflowDetail>;
  updateWorkflow(id: string, definition: unknown, origin?: RequestOrigin): Promise<Api.WorkflowDetail>;
  getWorkflowSchema(): Api.JsonSchema;
  deleteWorkflow(id: string): Promise<void>;
}

export interface TriggerApi {
  createTask(workflow: string, request: Api.CreateTaskRequest): Promise<Api.TaskRecord>;
  triggerByCli(workflow: string, input: Api.JsonValue): Promise<Api.TaskRecord>;
  getList(workflow: string, trigger: string): Promise<Api.ListState>;
  refreshList(workflow: string, trigger: string): Promise<Api.ListState>;
}

export interface ConversationApi extends ChatApi {
  listTasks(filter?: { workflow?: string; status?: Api.TaskStatus }): Api.TaskRecord[];
  getTask(id: string): Api.TaskDetail;
  getTaskByRunId(run: string): Api.TaskDetail;
  getTaskEvents(id: string, after?: number, limit?: number): Promise<Api.TaskEvent[]>;
  sendMessage(task: string, text: string, display?: string): Promise<Api.TaskRecord>;
  answerApproval(task: string, approval: string, reply: Api.UserReply): Promise<Api.TaskRecord>;
  proceed(task: string): Promise<Api.TaskRecord>;
  rerun(task: string): Promise<Api.TaskRecord>;
  close(task: string): Promise<Api.TaskRecord>;
  resume(task: string): Promise<Api.TaskRecord>;
  interrupt(task: string): Promise<Api.TaskRecord>;

  declareDone(run: string, raw: string): Promise<Api.DeclareResponse>;
  declareAsk(run: string): Promise<Api.DeclareResponse>;
}

export interface EngineApi extends PluginApi, WorkflowApi, TriggerApi, ConversationApi {
  readonly system: SystemApi;
  getConfig(): Api.AppConfig;
  updateConfig(patch: Partial<Api.AppConfig>): Promise<Api.AppConfig>;
  listAgents(): Promise<Api.AgentInfo[]>;
  subscribe(listener: (event: Api.StreamEvent) => void): () => void;
}
