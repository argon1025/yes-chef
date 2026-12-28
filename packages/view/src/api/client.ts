import { withQuery } from './paths';
import type * as Api from '@yes-chef/core/api';
import { ApiRequestError } from '../errors';
export { ApiRequestError } from '../errors';

function isApiError(body: unknown): body is Api.ApiError {
  if (typeof body !== 'object' || body === null) return false;
  const error = (body as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return false;
  const { code, reason, message } = error as Record<string, unknown>;
  return typeof code === 'string' && typeof reason === 'string' && typeof message === 'string';
}

const GATEWAY_STATUSES = [502, 503, 504];

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

// Files travel with the message, so an unsent draft leaves nothing on the server.
function form(body: unknown, files: readonly File[]) {
  const data = new FormData();
  data.set('body', JSON.stringify(body));
  for (const file of files) data.append('files', file, file.name);
  return data;
}

async function request<T>(method: Method, path: string, body?: unknown, files?: readonly File[]): Promise<T> {
  let response: Response;
  try {
    response = await fetch(
      path,
      body === undefined
        ? { method }
        : files?.length
          ? { method, body: form(body, files) }
          : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    );
  } catch {
    throw offline(0);
  }

  if (response.status === 204) return undefined as T;

  const { status } = response;
  const parsed: unknown = await response.json().catch(() => undefined);
  if (response.ok) {
    if (parsed !== undefined) return parsed as T;
    throw new ApiRequestError({
      code: 'INTERNAL',
      reason: 'BAD_RESPONSE',
      message: 'Could not read the response.',
      status,
    });
  }
  if (isApiError(parsed)) {
    throw new ApiRequestError({ ...parsed.error, status });
  }
  if (GATEWAY_STATUSES.includes(status)) throw offline(status);
  throw new ApiRequestError({
    code: 'INTERNAL',
    reason: 'HTTP_ERROR',
    params: { status },
    message: `Request failed (HTTP ${status}).`,
    status,
  });
}

function offline(status: number) {
  return new ApiRequestError({
    code: 'UNAVAILABLE',
    reason: 'UNAVAILABLE',
    message: 'Could not connect to the workflow engine.',
    status,
  });
}

const segment = encodeURIComponent;
const eventsPath = (path: string, after?: number) => withQuery(`${path}/events`, { after: after?.toString() });
const workflowPath = (id: string) => `/api/workflows/${segment(id)}`;
const triggerPath = (workflow: string, trigger: string) => `${workflowPath(workflow)}/triggers/${segment(trigger)}`;
const taskPath = (id: string) => `/api/tasks/${segment(id)}`;
const profilePath = (id: string) => `/api/profiles/${segment(id)}`;
const chatPath = (id: string) => `/api/chats/${segment(id)}`;

export const getHealth = () => request<Api.Health>('GET', '/api/health');
export const getConfig = () => request<Api.AppConfig>('GET', '/api/config');
export const updateConfig = (patch: Partial<Api.AppConfig>) => request<Api.AppConfig>('PUT', '/api/config', patch);
export const listAgents = () => request<Api.AgentInfo[]>('GET', '/api/agents');
export const getAgentUsage = (id: string) => request<Api.AgentUsage | null>('GET', `/api/agents/${segment(id)}/usage`);

export const listMarkets = () => request<Api.PluginMarket[]>('GET', '/api/plugin-markets');
export const marketSettings = () => request<Api.MarketSettings>('GET', '/api/plugin-market-settings');
export const changeMarket = (change: Api.MarketChange) => request<void>('POST', '/api/plugin-markets/change', change);
export const browseMarket = (id: string) => request<Api.MarketCatalog>('GET', '/api/plugin-markets/' + segment(id));
export const changePlugin = (change: Api.PluginChange, language?: Api.Language) =>
  request<Api.PluginInfo[]>('POST', withQuery('/api/plugins/change', { language }), change);
export const listPlugins = (language?: Api.Language) =>
  request<Api.PluginInfo[]>('GET', withQuery('/api/plugins', { language }));
export const reloadPlugins = (language?: Api.Language) =>
  request<Api.PluginInfo[]>('POST', withQuery('/api/plugins/reload', { language }));
export const getPluginFolder = () => request<Api.PluginFolder>('GET', '/api/plugins/folder');
export const listProfiles = () => request<Api.ProfileInfo[]>('GET', '/api/profiles');
export const createProfile = (body: Api.CreateProfileRequest) =>
  request<Api.ProfileInfo>('POST', '/api/profiles', body);
export const updateProfile = (id: string, body: Api.UpdateProfileRequest) =>
  request<Api.ProfileInfo>('PUT', profilePath(id), body);
export const runProfileAction = (id: string, action: string) =>
  request<Api.CommandAck>('POST', profilePath(id) + '/actions/' + segment(action));
export const deleteProfile = (id: string) => request<void>('DELETE', profilePath(id));

export const listWorkflows = () => request<Api.WorkflowSummary[]>('GET', '/api/workflows');
export const createWorkflow = (body: Api.SaveWorkflowRequest) =>
  request<Api.WorkflowDetail>('POST', '/api/workflows', body);
export const shareWorkflow = ({ id, description }: { id: string; description?: string }) =>
  request<Api.WorkflowShare>('POST', workflowPath(id) + '/share', { description });
export const inspectWorkflow = ({ share, language }: { share: unknown; language: Api.Language }) =>
  request<Api.WorkflowInspection>('POST', '/api/workflows/inspect', { share, language });
export const validateWorkflow = (definition: unknown) =>
  request<Api.ValidationResult>('POST', '/api/workflows/validate', { definition });
export const getWorkflow = (id: string) => request<Api.WorkflowDetail>('GET', workflowPath(id));
export const updateWorkflow = (id: string, definition: unknown) =>
  request<Api.WorkflowDetail>('PUT', workflowPath(id), { definition });
export const deleteTaskHistory = ({ workflow, taskIds }: { workflow: string; taskIds: string[] }) =>
  request<void>('POST', `${workflowPath(workflow)}/history/delete`, { taskIds });
export const deleteWorkflow = (id: string) => request<void>('DELETE', workflowPath(id));

export const createTask = (workflow: string, body: Api.CreateTaskRequest, files?: readonly File[]) =>
  request<Api.TaskRecord>('POST', `${workflowPath(workflow)}/tasks`, body, files);
export const getCron = (workflow: string) => request<Api.CronStatus[]>('GET', `${workflowPath(workflow)}/cron`);
export const previewCron = (workflow: string, trigger: string, period: Api.CronPeriod) =>
  request<Api.CronPreview>('POST', `${triggerPath(workflow, trigger)}/cron/preview`, { period });
export const setCronPause = (workflow: string, trigger: string, change: Api.SetCronPause) =>
  request<Api.CronStatus>('PUT', `${triggerPath(workflow, trigger)}/cron/pause`, change);
export const getList = (workflow: string, trigger: string) =>
  request<Api.ListState>('GET', `${triggerPath(workflow, trigger)}/list`);
export const refreshList = (workflow: string, trigger: string) =>
  request<Api.ListState>('POST', `${triggerPath(workflow, trigger)}/list/refresh`);

export interface TaskFilter {
  workflow?: string;
  status?: Api.TaskStatus;
}

export const listTasks = (filter: TaskFilter = {}) =>
  request<Api.TaskRecord[]>('GET', withQuery('/api/tasks', { workflow: filter.workflow, status: filter.status }));

export const getTask = (id: string) => request<Api.TaskDetail>('GET', taskPath(id));
export const getTaskEvents = (id: string, after?: number) =>
  request<Api.TaskEvent[]>('GET', eventsPath(taskPath(id), after));
export const sendMessage = (id: string, body: Api.MessageRequest, files?: readonly File[]) =>
  request<Api.TaskRecord>('POST', `${taskPath(id)}/message`, body, files);
export const answerApproval = (id: string, body: Api.ApprovalRequest) =>
  request<Api.TaskRecord>('POST', `${taskPath(id)}/approval`, body);
export type TaskAction = Api.HumanAction;
export const runTaskAction = (id: string, action: TaskAction, memo?: string, run?: string) =>
  request<Api.TaskRecord>(
    'POST',
    `${taskPath(id)}/${action}`,
    action === 'proceed' ? { run } : memo ? { memo } : undefined,
  );
export const submitComposition = (id: string, run: string, draft: Api.Draft) =>
  request<Api.TaskRecord>('POST', taskPath(id) + '/compose', { run, draft });
export const submitReview = (id: string, run: string, decision: Api.ReviewDecision) =>
  request<Api.TaskRecord>('POST', taskPath(id) + '/review', { run, ...decision });

export const listChats = () => request<Api.ChatRecord[]>('GET', '/api/chats');
export const createChat = (body: Api.CreateChatRequest, files?: readonly File[]) =>
  request<Api.ChatRecord>('POST', '/api/chats', body, files);
export const getChat = (id: string) => request<Api.ChatRecord>('GET', chatPath(id));
export const getChatEvents = (id: string, after?: number) =>
  request<Api.ChatEvent[]>('GET', eventsPath(chatPath(id), after));
export const setChatPermission = (id: string, permission: string) =>
  request<Api.ChatRecord>('POST', `${chatPath(id)}/permission`, { permission });
export const sendChatMessage = (id: string, body: Api.ChatMessageRequest, files?: readonly File[]) =>
  request<Api.ChatRecord>('POST', `${chatPath(id)}/message`, body, files);
export const answerChatApproval = (id: string, body: Api.ApprovalRequest) =>
  request<Api.ChatRecord>('POST', `${chatPath(id)}/approval`, body);
export const interruptChat = (id: string) => request<Api.ChatRecord>('POST', `${chatPath(id)}/interrupt`);
export const deleteChat = (id: string) => request<void>('DELETE', chatPath(id));

export const getUpdate = () => request<Api.UpdateInfo>('GET', '/api/update');
export const getCliLink = () => request<Api.CliLinkStatus>('GET', '/api/cli-link');
export const linkCli = () => request<Api.CliLinkStatus>('POST', '/api/cli-link');
