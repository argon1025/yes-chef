import { ID_PATTERN } from '@yes-chef/workflow';
import type { Diagnostic } from '../errors.js';
import { SerialQueue } from '../serial.js';
import { registerAgents } from '../agents/registry.js';
import { modelIssue } from '../workflow/rules.js';
import type { Definitions } from './definitions.js';
import type { StreamEvent } from './contracts.js';
import type { Notification } from '../nodes/types.js';
import { problems } from './problems.js';
import { randomId } from './ids.js';
import type { EngineDeps } from './ports.js';

export type Runtime = ReturnType<typeof createRuntime>;
export type Execution = Runtime['execution'];
export type WorkflowExecution = Execution & Pick<Definitions, 'requireDefinition' | 'readDefinition'>;

export const triggerKey = (workflow: string, trigger: string) => `${workflow}/${trigger}`;
// If both locking is required, acquisition occurs only based on task execution order within the workflow.
export const workflowLock = (workflow: string) => `workflow:${workflow}`;

// The concrete implementations of the repository and SDK are not passed along. Each feature's additional ports are
// selected by the assembly module.
export function createRuntime(deps: EngineDeps, signal: AbortSignal) {
  const inflight = new Set<Promise<unknown>>();
  const queue = new SerialQueue();
  const listeners = new Set<(event: StreamEvent) => void>();
  const now = deps.now ?? (() => new Date());
  const config = () => deps.config.get();
  const log = deps.log ?? ((message: string, error?: unknown) => console.error(message, error));
  const getWorkflow = async (id: string) => (ID_PATTERN.test(id) ? deps.workflows.get(id) : null);

  function emit(event: StreamEvent) {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch (error) {
        log('A subscriber failed to handle an event.', error);
      }
    }
  }

  function track<T>(promise: Promise<T>) {
    inflight.add(promise);
    const remove = () => inflight.delete(promise);
    void promise.then(remove, remove);
    return promise;
  }
  const lock = <T>(key: string, op: () => T | Promise<T>) => track(queue.run(key, op));

  // The execution capability shared among tasks, lists, and assistant conversations. Access to settings and stored
  // definitions is injected individually.
  const { get, ids, last, permissionModes, info, list: listAgents, usage } = registerAgents(deps.adapters, signal);
  const execution = {
    signal,
    cliBinDir: deps.cliBinDir,
    apiUrl: deps.apiUrl,
    now: () => now().toISOString(),
    newId: deps.newId ?? randomId,
    agents: {
      get,
      ids,
      async checkEffort(agent: string, model: string, effort: string): Promise<Diagnostic | undefined> {
        const adapter = get(agent);
        if (!adapter) return problems.unknownAgent(agent);
        const catalog = await info(adapter);
        return catalog.error ?? modelIssue(catalog, model, effort);
      },
    },
    log,
    emit,
    lock,
    notify(notification: Notification) {
      emit({ type: 'notification', notification });
      try {
        deps.osNotify?.(notification);
      } catch (error) {
        log('Could not send an OS notification.', error);
      }
    },
    background(key: string, op: () => unknown) {
      void lock(key, op).catch((error: unknown) => log(`Unhandled error (${key}).`, error));
    },
  };

  return {
    execution,
    getConfig: config,
    listAgents,
    getAgentUsage: (id: string) => track(usage(id)),
    agentInfo: last,
    permissionModes,
    track,
    getWorkflow,
    async workflowName(id: string) {
      const stored = await getWorkflow(id).catch(() => null);
      return stored && (stored.definition?.name ?? id);
    },
    subscribe(listener: (event: StreamEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async idle() {
      for (;;) {
        while (inflight.size > 0) await Promise.allSettled([...inflight]);
        await deps.tasks.flush();
        await deps.chats.flush();
        await deps.pluginData.flush();
        // Post-processing for external completions (plugins, compact) may be queued for the next iteration.
        await new Promise((resolve) => setImmediate(resolve));
        if (inflight.size === 0) return;
      }
    },
  };
}
