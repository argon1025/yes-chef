import {
  keepPreviousData,
  skipToken,
  useMutation,
  useQuery,
  useQueries,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type * as Api from '@yes-chef/core/api';
import { MAX_ATTACHMENT_BYTES } from '@yes-chef/workflow';
import { isOlder } from './cache';
import * as api from './client';
import { queryKeys as keys } from './keys';
import * as read from './queries';
import * as sync from './sync';

export const FILE_PREVIEW_BYTES = 64 * 1024;

export function useFileMetadata(url: string | undefined) {
  return useQuery({
    queryKey: ['file-metadata', url],
    gcTime: 0,
    retry: false,
    queryFn: url
      ? async ({ signal }) => {
          const response = await fetch(url, { method: 'HEAD', signal });
          const mediaType = response.headers.get('content-type')?.split(';')[0];
          const length = response.headers.get('content-length');
          if (
            !response.ok ||
            !mediaType ||
            length === null ||
            !Number.isSafeInteger(Number(length)) ||
            Number(length) < 0
          )
            throw new Error('File unavailable.');
          return { mediaType, size: Number(length) };
        }
      : skipToken,
  });
}

export function useFileText(url: string) {
  return useQuery({
    queryKey: ['file-preview', url],
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(url, { signal, headers: { Range: `bytes=0-${FILE_PREVIEW_BYTES - 1}` } });
      if (!response.ok) throw new Error('Preview unavailable.');
      return response.text();
    },
  });
}

export const useHealth = () => useQuery({ queryKey: keys.health, queryFn: api.getHealth, staleTime: 0 });
export const useConfig = () => useQuery(read.configQuery);
export const useAgents = () =>
  useQuery({
    queryKey: keys.agents,
    queryFn: ({ client }) => {
      // Recheck hidden limits when the user refreshes the agent list after signing in.
      if (client.getQueryData(keys.agents)) {
        void client.refetchQueries({ queryKey: keys.agentUsage.all, type: 'active' }, { cancelRefetch: false });
      }
      return api.listAgents();
    },
  });
// Usage changes outside the workflow engine. Poll only while the app is visible.
const USAGE_INTERVAL = 5 * 60_000;
export const useAgentUsage = (id: string) =>
  useQuery({
    queryKey: keys.agentUsage.detail(id),
    queryFn: () => api.getAgentUsage(id),
    staleTime: USAGE_INTERVAL,
    refetchInterval: USAGE_INTERVAL,
    refetchOnWindowFocus: true,
  });
export const usePluginFolder = () => useQuery({ queryKey: keys.pluginFolder, queryFn: api.getPluginFolder });
export const useProfiles = (enabled = true) =>
  useQuery({ queryKey: keys.profiles, queryFn: api.listProfiles, enabled });
export const useWorkflows = () => useQuery({ queryKey: keys.workflows.list, queryFn: api.listWorkflows });
export const useWorkflow = (id: string) =>
  useQuery({ queryKey: keys.workflows.detail(id), queryFn: () => api.getWorkflow(id) });
export const useCron = (workflow: string, enabled: boolean) =>
  useQuery({ queryKey: keys.cron(workflow), queryFn: () => api.getCron(workflow), enabled });
export const useCronPreview = (workflow: string, trigger: string, period: Api.CronPeriod | null) =>
  useQuery({
    queryKey: keys.cronPreview(workflow, trigger, period),
    queryFn: period ? () => api.previewCron(workflow, trigger, period) : skipToken,
    staleTime: 0,
    gcTime: 0,
  });
export const useSetCronPause = (workflow: string, trigger: string) =>
  useWrite(
    (change: Api.SetCronPause) => api.setCronPause(workflow, trigger, change),
    (client, status) => sync.applyCron(client, workflow, status),
    (client) => sync.invalidate(client, keys.cron(workflow)),
  );
export const useList = (workflow: string, trigger: string) =>
  useQuery({ queryKey: keys.list(workflow, trigger), queryFn: () => api.getList(workflow, trigger) });
export const useUpdate = () =>
  useQuery({ queryKey: keys.update, queryFn: api.getUpdate, refetchInterval: 60 * 60 * 1000 });
export const useCliLink = () => useQuery({ queryKey: keys.cliLink, queryFn: api.getCliLink });

export const useTasks = (filter?: api.TaskFilter) => useQuery(read.tasksQuery(filter));
export const useTask = (id: string) => useQuery(read.taskQuery(id));
export const useTaskEvents = (id: string) => useQuery(read.taskEventsQuery(id));
export const useChats = () => useQuery(read.chatsQuery());
export const useChat = (id: string) => useQuery(read.chatQuery(id));
export const useChatEvents = (id: string) => useQuery(read.chatEventsQuery(id));

export function usePlugins(enabled = true) {
  // Name and description are handled by the server for translation. Only subscribe to language changes, without
  // re-sending configuration settings.
  const { data } = useQuery({ ...read.configQuery, enabled: false, select: (config) => config.language });
  // An empty catalog would unmount open profile forms while their translated labels load.
  return useQuery({
    queryKey: keys.pluginList(data),
    queryFn: () => api.listPlugins(data),
    enabled,
    placeholderData: keepPreviousData,
  });
}

function useWrite<Result, Input = void>(
  mutationFn: (input: Input) => Promise<Result>,
  save: (client: QueryClient, result: Result, input: Input) => void,
  conflict?: (client: QueryClient, input: Input) => void,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (result, input) => save(client, result, input),
    onError(error, input) {
      if (error instanceof api.ApiRequestError && error.code === 'CONFLICT') conflict?.(client, input);
    },
  });
}

type ConfigChange = Partial<Api.AppConfig> | ((current: Api.AppConfig) => Partial<Api.AppConfig>);

// Settings that allow editing multiple screens, like a workflow group, are computed in sequence when their turn
// comes in the save queue.
export function useUpdateConfig() {
  const client = useQueryClient();
  const key = read.configQuery.queryKey;
  return useMutation({
    scope: { id: 'config' },
    async mutationFn(change: ConfigChange) {
      const patch = typeof change === 'function' ? change(await client.ensureQueryData(read.configQuery)) : change;
      const before = client.getQueryState(key)?.dataUpdateCount;
      const saved = await api.updateConfig(patch);
      const current = client.getQueryState(key);
      if (current?.dataUpdateCount === before) sync.replaceSnapshot(client, key, saved);
      else if (JSON.stringify(current?.data) !== JSON.stringify(saved)) {
        // The order of SSE and response for the same request is not guaranteed. If they differ, verify with the
        // server before the next save.
        await client.invalidateQueries({ queryKey: key, refetchType: 'all' });
      }
      return client.getQueryData(key) ?? saved;
    },
  });
}

export const useLinkCli = () =>
  useWrite(api.linkCli, (client, status) => sync.replaceSnapshot(client, keys.cliLink, status));

function savedWorkflow(client: QueryClient, detail: Api.WorkflowDetail) {
  sync.replaceSnapshot(client, keys.workflows.detail(detail.id), detail);
  sync.invalidate(client, keys.workflows.list, keys.workflows.triggers(detail.id));
}
// An ID can appear in the request body of a POST. PUT only distinguishes by the path of existing items.
export const useSaveWorkflow = (existingId?: string) =>
  useWrite(
    (body: Api.SaveWorkflowRequest) =>
      existingId === undefined ? api.createWorkflow(body) : api.updateWorkflow(existingId, body.definition),
    savedWorkflow,
  );
export const useShareWorkflow = () => useMutation({ mutationFn: api.shareWorkflow, gcTime: 0 });
export class WorkflowFileError extends Error {
  constructor(readonly reason: 'invalid' | 'tooLarge') {
    super(reason);
  }
}

// Include the read in the mutation so reset and superseding selections also discard late file reads.
export const useInspectWorkflow = () =>
  useMutation({
    gcTime: 0,
    mutationFn: async ({ file, language }: { file: File; language: Api.Language }) => {
      if (!file.name.toLowerCase().endsWith('.json')) throw new WorkflowFileError('invalid');
      if (file.size > MAX_ATTACHMENT_BYTES) throw new WorkflowFileError('tooLarge');
      let share: unknown;
      try {
        share = JSON.parse(await file.text());
      } catch {
        throw new WorkflowFileError('invalid');
      }
      return api.inspectWorkflow({ share, language });
    },
  });
export const useValidateWorkflow = () => useMutation({ mutationFn: api.validateWorkflow });
export function useDeleteTaskHistory() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: api.deleteTaskHistory,
    onSuccess: (_, { taskIds }) => sync.removeTasks(client, taskIds),
    onError: () => sync.invalidate(client, keys.tasks.lists, keys.workflows.list),
  });
}

export const useDeleteWorkflow = () =>
  useWrite(
    api.deleteWorkflow,
    (client, _, id) => {
      client.removeQueries({ queryKey: keys.workflows.detail(id) });
      client.removeQueries({ queryKey: keys.workflows.triggers(id) });
      sync.invalidate(client, keys.workflows.list);
      sync.removeWorkflowTasks(client, id);
    },
    (client, id) => sync.invalidate(client, keys.tasks.list({ workflow: id })),
  );

type WithId<T> = T & { id: string };
type WithFiles<T> = T & { files?: readonly File[] };
type Approval = { id: string; approval: string } & ({ allow: boolean } | { answers: string[][] });
export const useCreateTask = () =>
  useWrite(
    ({ workflow, files, ...request }: WithFiles<Api.CreateTaskRequest & { workflow: string }>) =>
      api.createTask(workflow, request, files),
    sync.applyCreatedTask,
  );
export const useSendMessage = () =>
  useWrite(
    ({ id, files, ...message }: WithFiles<WithId<Api.MessageRequest>>) => api.sendMessage(id, message, files),
    sync.applyTask,
  );
export const useAnswerApproval = () =>
  useWrite(
    ({ id, approval, ...reply }: Approval) => api.answerApproval(id, { id: approval, ...reply }),
    sync.applyTask,
  );
export const useTaskAction = () =>
  useWrite(
    ({ id, action, memo, run }: WithId<{ action: api.TaskAction; memo?: string; run?: string }>) =>
      api.runTaskAction(id, action, memo, run),
    sync.applyTask,
  );
export const useSubmitComposition = () =>
  useWrite(
    ({ id, run, draft }: WithId<{ run: string; draft: Api.Draft }>) => api.submitComposition(id, run, draft),
    sync.applyTask,
  );
export const useSubmitReview = () =>
  useWrite(
    ({ id, run, decision }: WithId<{ run: string; decision: Api.ReviewDecision }>) =>
      api.submitReview(id, run, decision),
    sync.applyTask,
  );

export const useCreateChat = () =>
  useWrite(
    ({ files, ...request }: WithFiles<Api.CreateChatRequest>) => api.createChat(request, files),
    (client, chat) => {
      sync.applyChat(client, chat);
      // SSE can arrive before the response to the initial request.
      const listed = client.getQueryData<Api.ChatRecord[]>(keys.chats.list)?.find((item) => item.id === chat.id);
      const newest = listed && isOlder(chat, listed) ? listed : chat;
      client.setQueryData<Api.ChatRecord>(keys.chats.detail(chat.id), (old) => old ?? newest);
    },
  );
export const useSetChatPermission = () =>
  useWrite(
    ({ id, permission }: WithId<{ permission: string }>) => api.setChatPermission(id, permission),
    sync.applyChat,
    (client, { id }) => sync.invalidate(client, keys.chats.list, keys.chats.detail(id)),
  );
export const useSendChatMessage = () =>
  useWrite(
    ({ id, files, ...message }: WithFiles<WithId<Api.ChatMessageRequest>>) => api.sendChatMessage(id, message, files),
    sync.applyChat,
  );
export const useAnswerChatApproval = () =>
  useWrite(
    ({ id, approval, ...reply }: Approval) => api.answerChatApproval(id, { id: approval, ...reply }),
    sync.applyChat,
  );
export const useInterruptChat = () => useWrite(api.interruptChat, sync.applyChat);
export const useDeleteChat = () =>
  useWrite(
    api.deleteChat,
    (client, _, id) => sync.removeChat(client, id, false),
    (client, id) => sync.invalidate(client, keys.chats.list, keys.chats.detail(id)),
  );

export function useRefreshList() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ workflow, trigger }: { workflow: string; trigger: string }) => api.refreshList(workflow, trigger),
    onMutate({ workflow, trigger }) {
      const key = keys.list(workflow, trigger);
      return { key, version: client.getQueryState(key)?.dataUpdateCount ?? 0 };
    },
    onSuccess(list, _, start) {
      if (!start) return;
      const current = client.getQueryState<Api.ListState>(start.key);
      // Fast data sources can emit completion events before the refresh response. If the GET completes
      // simultaneously, maintain the screen's completion state and re-verify.
      if (
        list.status === 'fetching' &&
        current?.data &&
        current.dataUpdateCount !== start.version &&
        current.data.status !== 'fetching'
      ) {
        return sync.invalidate(client, start.key);
      }
      sync.replaceSnapshot(client, start.key, list);
    },
  });
}

export const useMarkets = (enabled = true) => useQuery({ queryKey: keys.markets, queryFn: api.listMarkets, enabled });
export const useMarketSettings = () => useQuery({ queryKey: keys.marketSettings, queryFn: api.marketSettings });
export const useChangeMarket = () => useWrite(api.changeMarket, (client) => sync.invalidate(client, keys.markets));
export interface MarketEntry {
  market: Api.PluginMarket;
  plugin: Api.MarketPlugin;
  revision: string;
  busy: boolean;
}

/** Keep each offer tied to the store and revision that supplied it. Ignore stale results after a failed refresh. */
export function useMarketCatalogs(markets: readonly Api.PluginMarket[]) {
  const queries = useQueries({
    queries: markets.map(({ id }) => ({
      queryKey: keys.catalog(id),
      queryFn: () => api.browseMarket(id),
      staleTime: 60_000,
    })),
  });
  return markets.map((market, index) => {
    const query = queries[index]!;
    const catalog = query.isSuccess ? query.data : undefined;
    const entries: MarketEntry[] =
      catalog?.plugins.map((plugin) => ({ market, plugin, revision: catalog.revision, busy: query.isFetching })) ?? [];
    return { market, query, entries };
  });
}

export const useChangePlugin = () => usePluginWrite(api.changePlugin);
export const useReloadPlugins = () => usePluginWrite<void>((_, language) => api.reloadPlugins(language));
function usePluginWrite<T>(mutationFn: (input: T, language?: Api.Language) => Promise<Api.PluginInfo[]>) {
  const client = useQueryClient();
  const language = () => client.getQueryData(read.configQuery.queryKey)?.language;
  return useMutation({
    mutationFn: (input: T) => mutationFn(input, language()),
    onMutate: language,
    onSuccess(plugins, _, initial) {
      if (language() === initial) sync.replaceSnapshot(client, keys.pluginList(initial), plugins);
      else sync.invalidate(client, keys.plugins);
      sync.invalidate(client, keys.workflows.all, keys.profiles);
    },
  });
}

function savedProfile(client: QueryClient, profile: Api.ProfileInfo) {
  sync.updateLoaded<Api.ProfileInfo[]>(client, keys.profiles, (old) => {
    const i = old.findIndex((item) => item.id === profile.id);
    return i < 0 ? [...old, profile] : old.with(i, profile);
  });
}
export const useSaveProfile = () =>
  useWrite((body: Api.CreateProfileRequest | WithId<Api.UpdateProfileRequest>) => {
    if (!('id' in body)) return api.createProfile(body);
    const { id, ...change } = body;
    return api.updateProfile(id, change);
  }, savedProfile);
export const useProfileAction = (id: string) =>
  useMutation({ retry: false, mutationFn: (action: string) => api.runProfileAction(id, action) });
export const useDeleteProfile = () =>
  useWrite(api.deleteProfile, (client, _, id) => {
    sync.updateLoaded<Api.ProfileInfo[]>(client, keys.profiles, (old) => old.filter((item) => item.id !== id));
    sync.invalidate(client, keys.workflows.all);
  });
