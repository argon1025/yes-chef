import { CoreError, diagnostic } from '../errors.js';
import { problems } from './problems.js';
/**
 * Handles retrieval, validation, storage, and deletion of workflow definitions, along with schedule registration.
 * Storage and deletion occur within a `workflowLock`, preventing other requests from saving or deleting a
 * workflow after it has been removed.
 */
import { ID_PATTERN } from '@yes-chef/workflow';
import type { WorkflowDetail, WorkflowSummary } from './contracts.js';
import { TASK_GROUP, canInterrupt } from '../records.js';
import { kindOf } from '../triggers/index.js';
import type { CronEntry } from '../triggers/types.js';
import { definitionSchema } from '../workflow/schema.js';
import type { Definitions } from './definitions.js';
import { defined } from '../json.js';
import { triggerKey, workflowLock, type Execution, type Runtime } from './runtime.js';
import { type WorkflowApi, type WorkflowSaveOptions } from './types.js';
import type { EngineDeps, OnSave } from './ports.js';

type WorkflowServices = Pick<Execution, 'emit' | 'lock' | 'newId' | 'signal'> &
  Pick<Runtime, 'getWorkflow'> &
  Pick<Definitions, 'validateWorkflow' | 'requireValid'> & {
    beginWorkflowReview(chat: string): void;
    onRemoved(id: string): Promise<void>;
    removeCron(workflow: string, trigger: string): Promise<void>;
    workflows: Omit<EngineDeps['workflows'], 'get'>;
    tasks: Pick<EngineDeps['tasks'], 'get' | 'list' | 'removeWorkflow' | 'removeTask'>;
    lists: Pick<EngineDeps['lists'], 'removeWorkflow'>;
    cron: ReturnType<EngineDeps['createCron']>;
  };

interface WorkflowLists {
  fetchingByAgent(workflow: string): boolean;
  forget(workflow: string): void;
}

function notFound(id: string): CoreError {
  return new CoreError('NOT_FOUND', problems.workflowMissing(id));
}

const NEW_ID_TRIES = 100;

export function createWorkflows(ctx: WorkflowServices, lists: WorkflowLists, onSaved: OnSave<WorkflowDetail>) {
  async function save(
    id: string,
    input: unknown,
    created: boolean,
    options?: WorkflowSaveOptions,
  ): Promise<WorkflowDetail> {
    const { definition, warnings } = await ctx.lock('plugins:write', async () => {
      const { definition, warnings } = ctx.requireValid(input);
      if (options?.strict && warnings.length)
        throw new CoreError(
          'INVALID',
          diagnostic('WORKFLOW_WARNINGS', 'Workflow not saved. Review validation warnings before proceeding.'),
          warnings,
        );
      await ctx.workflows.save(id, definition);
      return { definition, warnings };
    });
    await syncCron();
    ctx.emit({ type: 'workflows' });
    const detail = { id, definition, revision: await ctx.workflows.revision(id), errors: [], warnings };
    onSaved(options, detail, created);
    return detail;
  }

  function holdTasks<T>(ids: readonly string[], op: () => Promise<T>): Promise<T> {
    const lockNext = (i: number): Promise<T> => (i < ids.length ? ctx.lock(ids[i]!, () => lockNext(i + 1)) : op());
    return lockNext(0);
  }

  // The full list to be scheduled is applied in the order it is read.
  function syncCron() {
    return ctx.lock('cron:sync', async () => {
      if (ctx.signal.aborted) return;
      const stored = await ctx.workflows.list();
      const entries: CronEntry[] = [];
      for (const { id, definition } of stored) {
        if (!definition?.triggers.some((trigger) => trigger.on === 'cron')) continue;
        const checked = ctx.validateWorkflow(definition, 'stored');
        if (!checked.definition || checked.errors.length) continue;
        for (const trigger of checked.definition.triggers) {
          const cron = kindOf(trigger).schedule?.(trigger);
          if (cron !== undefined) entries.push({ key: triggerKey(id, trigger.id), cron });
        }
      }
      if (ctx.signal.aborted) return;
      ctx.cron.sync(entries);
    });
  }

  const api: WorkflowApi = {
    getWorkflowSchema: () => structuredClone(definitionSchema),
    async validateWorkflow(input) {
      return ctx.validateWorkflow(input);
    },
    async listWorkflows() {
      const counts = new Map<string, WorkflowSummary['counts']>();
      const empty = () => ({ active: 0, attention: 0, finished: 0 });
      for (const { workflow, status } of ctx.tasks.list()) {
        const count = counts.get(workflow) ?? empty();
        count[TASK_GROUP[status]]++;
        counts.set(workflow, count);
      }
      const stored = await ctx.workflows.list();
      return stored.map(({ id, definition, error, file }) =>
        defined({
          id,
          name: definition?.name.trim() ? definition.name : id,
          icon: definition?.ui.icon,
          error: error === undefined ? undefined : problems.workflowUnreadable(id, error),
          file,
          triggers: definition?.triggers ?? [],
          counts: counts.get(id) ?? empty(),
        }),
      );
    },
    async getWorkflow(id) {
      const stored = await ctx.getWorkflow(id);
      if (!stored) throw notFound(id);
      if (!stored.definition) {
        throw new CoreError('INVALID', problems.workflowUnreadable(id, stored.error));
      }
      // After saving, it's possible that plugins, plugin profiles, or adapters have changed, so we reevaluate the
      // current issue.
      const { errors, warnings } = ctx.validateWorkflow(stored.definition, 'stored');
      return { id, definition: stored.definition, revision: await ctx.workflows.revision(id), errors, warnings };
    },
    async reviewWorkflow(id, origin) {
      if (origin?.chat) ctx.beginWorkflowReview(origin.chat);
      const detail = await api.getWorkflow(id);
      const history = ctx.tasks.list().filter((task) => task.workflow === id);
      const tasks = history.filter((task) => {
        // Older tasks predate revision stamps. Use start time, never the time a late failure arrived.
        if (task.workflowRevision === undefined) return Date.parse(task.createdAt) >= Math.floor(detail.revision ?? 0);
        return task.workflowRevision === detail.revision;
      });
      // Keep the review small but include the newest signal even if its task started earlier.
      const recent = tasks.slice(-8).reverse();
      const latest = tasks.reduce<(typeof tasks)[number] | undefined>(
        (last, task) => ((task.improvementAt ?? '') > (last?.improvementAt ?? '') ? task : last),
        undefined,
      );
      if (latest && !recent.includes(latest)) recent.push(latest);
      const sample = recent.map(
        ({ id, status, reason, createdAt, updatedAt, trigger, totalTokens, costUsd, improvementAt }) => ({
          id,
          status,
          reason,
          createdAt,
          updatedAt,
          trigger: trigger.on,
          totalTokens,
          costUsd,
          improvementAt,
        }),
      );
      return { ...detail, totalTasks: tasks.length, priorTasks: history.length - tasks.length, sample };
    },
    async getWorkflowSource(id) {
      const source = await ctx.workflows.getSource(id);
      if (source === null) throw notFound(id);
      return { id, source };
    },
    async createWorkflow(id, definition, options) {
      if (id !== undefined && !ID_PATTERN.test(id)) {
        throw new CoreError(
          'INVALID',
          diagnostic(
            'WORKFLOW_ID_INVALID',
            `Workflow IDs may contain only ASCII letters, digits, underscores and hyphens: ${JSON.stringify(id)}`,
            { id },
          ),
        );
      }
      for (let tries = 0; tries < NEW_ID_TRIES; tries++) {
        const key = id ?? ctx.newId('workflow');
        // The existence and storage of automatically generated IDs are handled within the same critical section.
        const saved = await ctx.lock(workflowLock(key), async () => {
          if (await ctx.getWorkflow(key)) return null;
          return save(key, definition, true, options);
        });
        if (saved) return saved;
        if (id !== undefined)
          throw new CoreError('CONFLICT', diagnostic('WORKFLOW_EXISTS', `Workflow already exists: ${id}`, { id }));
      }
      throw new Error(`Could not generate a unique workflow ID in ${NEW_ID_TRIES} attempts.`);
    },
    updateWorkflow(id, definition, options) {
      return ctx.lock(workflowLock(id), async () => {
        const previous = await ctx.getWorkflow(id);
        if (!previous) throw notFound(id);
        const detail = await save(id, definition, false, options);
        const kept = new Set(detail.definition.triggers.filter((t) => t.on === 'cron').map((t) => t.id));
        for (const trigger of previous.definition?.triggers ?? []) {
          if (trigger.on === 'cron' && !kept.has(trigger.id)) await ctx.removeCron(id, trigger.id);
        }
        return detail;
      });
    },
    async deleteTaskHistory(workflow, taskIds) {
      const ids = [...new Set(taskIds)];
      if (!ids.length || ids.some((id) => !ID_PATTERN.test(id))) {
        throw new CoreError('INVALID', diagnostic('HISTORY_SELECTION', 'Select finished tasks to delete.'));
      }
      await ctx.lock(workflowLock(workflow), async () => {
        if (!(await ctx.getWorkflow(workflow))) throw notFound(workflow);
        const conflict = () =>
          new CoreError('CONFLICT', diagnostic('HISTORY_CHANGED', 'Select only finished tasks in this workflow.'));
        // Never take locks belonging to another workflow, even if a request mixes IDs.
        if (ids.some((id) => ctx.tasks.get(id)?.workflow !== workflow)) throw conflict();
        await holdTasks(ids, async () => {
          // Validate the entire selection while tasks cannot change state.
          if (ids.some((id) => ctx.tasks.get(id)?.status !== 'finished')) throw conflict();
          const removed: string[] = [];
          try {
            for (const id of ids) {
              await ctx.tasks.removeTask(id);
              removed.push(id);
            }
          } catch {
            throw new CoreError(
              'FAILED',
              diagnostic(
                'HISTORY_DELETE_FAILED',
                `Deleted ${removed.length} of ${ids.length} tasks. Check the remaining task folders and file permissions.`,
                { count: removed.length, total: ids.length },
              ),
            );
          } finally {
            if (removed.length) ctx.emit({ type: 'tasks-deleted', taskIds: removed });
          }
        });
      });
    },
    // Reject deletion while a task can still be interrupted or an agent is fetching a trigger list. Both use the
    // workflow folder.
    async deleteWorkflow(id) {
      await ctx.lock(workflowLock(id), async () => {
        if (!(await ctx.getWorkflow(id))) throw notFound(id);
        const ids = ctx.tasks
          .list()
          .filter((task) => task.workflow === id)
          .map((task) => task.id);
        // After each task completes, it checks the state of ongoing processing and holds the lock until deletion,
        // ensuring the state does not change during this period.
        await holdTasks(ids, async () => {
          const live = ids.filter((task) => {
            const found = ctx.tasks.get(task);
            return found !== undefined && canInterrupt(found);
          });
          if (live.length > 0) {
            throw new CoreError(
              'CONFLICT',
              diagnostic(
                'WORKFLOW_ACTIVE',
                `Pause the following active tasks before deleting the workflow: ${live.join(', ')}`,
                { tasks: live.join(', ') },
              ),
            );
          }
          if (lists.fetchingByAgent(id)) {
            throw new CoreError(
              'CONFLICT',
              diagnostic(
                'WORKFLOW_FETCHING',
                `Wait for the agent to finish fetching the trigger list before deleting workflow ${id}.`,
                { workflow: id },
              ),
            );
          }
          lists.forget(id);
          await ctx.tasks.removeWorkflow(id);
          await ctx.lists.removeWorkflow(id);
          await ctx.workflows.remove(id);
        });
        // Finish cleanup while the workflow lock still prevents reuse of this ID.
        await ctx.onRemoved(id);
      });
      await syncCron();
      // The screen receives this event and reads the workflow list and previously deleted tasks again.
      ctx.emit({ type: 'workflows' });
    },
  };
  return { api, syncCron };
}
