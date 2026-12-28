import { CoreError, diagnostic } from '../errors.js';
import type { TaskDetail } from './contracts.js';
import type { TaskRecord } from '../records.js';
import { answerApproval, requireActiveRun } from './tasks/agent.js';
import { getRunContext, getRunHistory } from './tasks/context.js';
import { createChats } from './chats.js';
import { createRuntime } from './runtime.js';
import { Semaphore } from './semaphore.js';
import { stopLive, requireTask, type Live } from './tasks/state.js';
import { callTrigger } from './tasks/create.js';
import type { DeclareCommand } from './turn.js';
import { declareTask } from './tasks/declare.js';
import { activeRuns, latestResults } from './tasks/journal.js';
import * as human from './tasks/actions.js';
import { createCronRuntime } from './cron.js';
import { createLists } from './lists.js';
import { createPlugins } from './plugins.js';
import { recover } from './tasks/recovery.js';
import type { Engine, EngineDeps } from './ports.js';
import { readable } from './files.js';
import { createDefinitions } from './definitions.js';
import { createSharing } from './sharing.js';
import { createWorkflows } from './workflows.js';

export function createEngine(deps: EngineDeps): Engine {
  const lifetime = new AbortController();
  const runtime = createRuntime(deps, lifetime.signal);
  const { execution, idle, subscribe, listAgents, track, getConfig, workflowName, getWorkflow } = runtime;
  const { log, emit, signal, lock, newId, agents } = execution;
  const { tasks, profiles, pluginData, pluginDir, validate, checkCron } = deps;
  const chats = createChats({ ...execution, track, workflowName }, deps.chats);
  const plugins = createPlugins(
    {
      log,
      emit,
      profiles,
      pluginData,
      pluginDir,
      plugins: deps.plugins,
      lock,
      tasks,
      workflows: deps.workflows,
      fetchingPlugin: (id: string): boolean => lists.fetchingPlugin(id),
    },
    (origin, { id: profile, plugin, type, name }, created) => {
      chats.recordSaved(origin?.chat, { kind: 'profile-saved', profile, plugin, type, name, created });
    },
  );
  const { validateWorkflow, requireValid, ...definitions } = createDefinitions({
    getWorkflow,
    agentIds: agents.ids,
    permissionModes: runtime.permissionModes,
    agentInfo: runtime.agentInfo,
    pluginRules: plugins.pluginRules,
    validate,
    checkCron,
  });
  const services = { ...execution, ...definitions, lists: deps.lists };
  const ctx = {
    ...execution,
    tasks,
    track,
    pluginNode: plugins.pluginNode,
    slots: new Semaphore(() => getConfig().maxConcurrentAgents),
    live: new Map<string, Live>(),
  };
  const triggers = { ...ctx, ...definitions, lists: deps.lists, workflows: deps.workflows };
  const lists = createLists(
    { ...services, listTasks: () => tasks.list(), pluginSource: plugins.pluginSource },
    (workflow, trigger, selection) => callTrigger(triggers, workflow, { caller: 'schedule', trigger, selection }),
  );
  const cron = deps.createCron((key) => {
    if (signal.aborted) return;
    void track(schedules.fire(key)).catch((error: unknown) => log(`Could not process Cron job ${key}.`, error));
  });
  const schedules = createCronRuntime(
    { ...execution, ...definitions },
    deps.cronStore,
    cron,
    lists.prepare,
    (workflow, trigger) => callTrigger(triggers, workflow, { caller: 'schedule', trigger }),
  );
  const workflows = createWorkflows(
    {
      signal,
      removeCron: schedules.remove,
      beginWorkflowReview: chats.beginWorkflowReview,
      async onRemoved(id) {
        schedules.forget(id);
        // The workflow was already removed. Its deletion cannot be retried.
        try {
          const config = await deps.config.forgetWorkflow(id);
          if (config) emit({ type: 'config', config });
        } catch (error) {
          log(`Could not remove workflow ${id} from sidebar settings.`, error);
        }
      },
      emit,
      lock,
      newId,
      getWorkflow,
      validateWorkflow,
      requireValid,
      workflows: deps.workflows,
      lists: deps.lists,
      tasks,
      cron,
    },
    lists,
    (origin, { id: workflow, definition }, created) => {
      chats.recordSaved(origin?.chat, { kind: 'workflow-saved', workflow, name: definition.name, created });
    },
  );
  // A plugin reload or profile edit can fix a definition without saving the workflow again.
  subscribe((event) => {
    if (event.type === 'plugins' || event.type === 'profiles')
      void workflows.syncCron().catch((error: unknown) => log('Could not refresh workflow schedules.', error));
  });
  const declare = (run: string, command: DeclareCommand) =>
    lists.owns(run) ? lists.declare(run, command) : declareTask(ctx, run, command);

  function act(taskId: string, op: (task: TaskRecord) => void | Promise<void>): Promise<TaskRecord> {
    return lock(taskId, async () => {
      await op(requireTask(ctx, taskId));
      return requireTask(ctx, taskId);
    });
  }

  function detail(taskId: string): TaskDetail {
    const task = requireTask(ctx, taskId);
    const runs = tasks.runs(taskId);
    return { task, results: latestResults(activeRuns(runs)), runs };
  }

  return {
    system: deps.system,
    notify: execution.notify,
    async start() {
      await recover(ctx);
      await chats.start();
      await workflows.syncCron();
    },

    async stop() {
      lifetime.abort();
      // We must remove from the queue first to avoid launching a pending task that was waiting for a returned
      // slot.
      for (const [taskId, live] of [...ctx.live]) {
        if (live.kind === 'queued') stopLive(ctx, taskId, false);
      }
      for (const taskId of [...ctx.live.keys()]) stopLive(ctx, taskId, false);
      lists.stop();
      chats.stop();
      cron.stop();
      await idle();
    },

    idle,
    getConfig,

    async updateConfig(patch) {
      const config = await deps.config.update(patch);
      emit({ type: 'config', config });
      // Once the limit is increased, the waiting task immediately receives the slot.
      ctx.slots.wake();
      return config;
    },
    listAgents,
    getAgentUsage: runtime.getAgentUsage,
    ...plugins.api,
    ...workflows.api,
    ...createSharing({
      getWorkflow: workflows.api.getWorkflow,
      requireValid,
      getPlugin: (id) => deps.plugins.get(id),
      browseMarket: plugins.api.browseMarket,
      getChatFile: chats.api.getChatFile,
      beginWorkflowImport: chats.beginWorkflowImport,
    }),
    ...schedules.api,
    listTasks(filter = {}) {
      return tasks
        .list()
        .filter(
          (task) =>
            (filter.workflow === undefined || task.workflow === filter.workflow) &&
            (filter.status === undefined || task.status === filter.status),
        )
        .reverse();
    },
    getTask: (id) => ({ ...detail(id), definition: tasks.plan(id) }),
    async getTaskFile(id, path) {
      requireTask(ctx, id);
      return readable(tasks.openFile(id, path));
    },

    // Calling CLI inside a node is only valid for agent nodes. Plugin nodes use `ctx.task` to handle the task.
    getTaskByRunId: (run) => detail(requireActiveRun(ctx, run).taskId),
    getRunContext: (run, view) => getRunContext(ctx, run, view),
    getRunHistory: (run, round) => getRunHistory(ctx, run, round),
    getRunResult(run, node) {
      const result = detail(requireActiveRun(ctx, run).taskId).results[node];
      if (!result)
        throw new CoreError(
          'NOT_FOUND',
          diagnostic('RESULT_NOT_FOUND', `No completed result for node ${node} in this task.`, { node }),
        );
      return result;
    },

    async getTaskEvents(id, after, limit) {
      requireTask(ctx, id);
      const events = await tasks.events(id, after);
      return limit === undefined ? events : events.slice(0, limit);
    },
    createTask: (workflow, request, uploads) => callTrigger(triggers, workflow, { ...request, caller: 'ui', uploads }),
    triggerByCli: (workflow, input, trigger) => callTrigger(triggers, workflow, { caller: 'cli', input, trigger }),

    sendMessage: (task, run, text, uploads) =>
      act(task, (record) => human.sendMessage(ctx, record, run, text, uploads)),
    answerApproval: (task, approval, reply) => act(task, (record) => answerApproval(ctx, record, approval, reply)),
    proceed: (task, run) => act(task, (record) => human.proceed(ctx, record, run)),
    rerun: (task) => act(task, (record) => human.rerun(ctx, record)),
    close: (task, memo) => act(task, (record) => human.close(ctx, record, memo)),
    submitComposition: (task, run, draft) => act(task, (record) => human.submitComposition(ctx, record, run, draft)),
    submitReview: (task, run, decision) => act(task, (record) => human.submitReview(ctx, record, run, decision)),
    resume: (task) => act(task, (record) => human.resume(ctx, record)),
    interrupt: (task, memo) => act(task, (record) => human.interrupt(ctx, record, memo)),
    declareDone: (run, raw) => declare(run, { state: 'done', raw }),
    declareAsk: (run) => declare(run, { state: 'ask' }),

    ...chats.api,
    getList: lists.get,
    refreshList: lists.refresh,
    subscribe,
  };
}
