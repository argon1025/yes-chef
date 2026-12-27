import { problems } from '../problems.js';
import { CoreError, diagnostic, messages } from '../../errors.js';
import { defined, type JsonValue } from '../../json.js';
import type { TaskRecord } from '../../records.js';
import { kindOf } from '../../triggers/index.js';
import { inputProblems } from '../../triggers/input.js';
import { fixedItems, itemInput, selectItems, sourceKey } from '../../triggers/items.js';
import type { ScheduledSelection } from '../../triggers/types.js';
import type { TriggerDefinition, WorkflowDefinition } from '@yes-chef/workflow';
import { record, type TaskContext } from './state.js';
import { workflowLock, type WorkflowExecution } from '../runtime.js';
import { startNode } from './run.js';
import { initialTitle, inputText } from '../task-title.js';
import type { CreateTaskRequest } from '../contracts.js';
import type { EngineDeps } from '../ports.js';
import type { Upload } from '../../records.js';

type TriggerContext = TaskContext &
  WorkflowExecution & { lists: Pick<EngineDeps['lists'], 'get'>; workflows: Pick<EngineDeps['workflows'], 'revision'> };

type TriggerRequest =
  | ({ caller: 'ui'; uploads?: readonly Upload[] } & CreateTaskRequest)
  | { caller: 'cli'; input: JsonValue; trigger?: string }
  | { caller: 'schedule'; trigger: string; selection?: ScheduledSelection };

function pickTrigger(workflow: string, definition: WorkflowDefinition, request: TriggerRequest): TriggerDefinition {
  const { caller } = request;
  if (request.trigger === undefined) {
    const [first, second] = definition.triggers.filter((item) => kindOf(item).caller === caller);
    if (!first) {
      throw new CoreError(
        'FORBIDDEN',
        diagnostic('CLI_TRIGGER_MISSING', `Workflow ${workflow} has no CLI trigger.`, { workflow }),
      );
    }
    if (second)
      throw new CoreError(
        'INVALID',
        diagnostic('CLI_TRIGGER_REQUIRED', 'This workflow has multiple CLI triggers. Specify --trigger <trigger id>.'),
      );
    return first;
  }
  const trigger = definition.triggers.find((item) => item.id === request.trigger);
  if (!trigger) {
    throw new CoreError(
      'NOT_FOUND',
      diagnostic('TRIGGER_NOT_FOUND', `Trigger not found: ${request.trigger}`, { trigger: request.trigger }),
    );
  }
  if (kindOf(trigger).caller !== caller) {
    throw new CoreError(
      'FORBIDDEN',
      diagnostic(
        'TRIGGER_FORBIDDEN',
        `Cannot invoke trigger ${trigger.id} (${trigger.on}) from ${caller === 'ui' ? 'the UI' : caller === 'cli' ? 'the CLI' : 'Cron'}.`,
        { trigger: trigger.id, on: trigger.on, caller },
      ),
    );
  }
  return trigger;
}

async function selectedItems(
  ctx: TriggerContext,
  workflow: string,
  trigger: TriggerDefinition,
  request: TriggerRequest,
  batch: boolean,
) {
  const { from } = trigger;
  if (request.caller === 'schedule' && request.selection) {
    const { source, items, batch: scheduledBatch } = request.selection;
    if (!from || sourceKey(from) !== source || scheduledBatch !== batch) {
      throw new CoreError('CONFLICT', problems.listChanged(workflow, trigger.id));
    }
    return items;
  }
  const { items: ids, input } = request.caller === 'ui' ? request : {};
  if (!from) {
    if (ids)
      throw new CoreError(
        'INVALID',
        diagnostic('LIST_NOT_SUPPORTED', 'Cannot specify items for a trigger without a list.'),
      );
    return;
  }
  if (!ids?.length) throw new CoreError('INVALID', diagnostic('ITEM_REQUIRED', 'Select an item to create a task.'));
  if (input !== undefined)
    throw new CoreError('INVALID', diagnostic('ITEM_AND_INPUT', 'Cannot combine list selection with direct input.'));
  if (!batch && ids.length !== 1)
    throw new CoreError('INVALID', diagnostic('SINGLE_ITEM_REQUIRED', 'Select only one item per task.'));
  if (new Set(ids).size !== ids.length)
    throw new CoreError('INVALID', diagnostic('DUPLICATE_ITEM', 'Cannot select the same item more than once.'));
  const items = 'values' in from ? fixedItems(from.values) : ((await ctx.lists.get(workflow, trigger.id))?.items ?? []);
  return selectItems(items, ids);
}

function checkInput(definition: WorkflowDefinition, value: JsonValue | undefined): JsonValue {
  const errors = inputProblems(definition.input, value);
  if (errors.length > 0) {
    throw new CoreError(
      'INVALID',
      diagnostic('INPUT_SCHEMA', `The input does not match the workflow input schema: ${messages(errors)}`, {
        detail: errors,
      }),
    );
  }
  return definition.input ? (value ?? null) : inputText(value);
}

async function prepareTask(ctx: TriggerContext, workflow: string, request: TriggerRequest) {
  const definition = await ctx.requireDefinition(workflow);
  const trigger = pickTrigger(workflow, definition, request);
  const mode = definition.taskMode ?? 'each';
  const batch = mode === 'batch';
  const uploads = request.caller === 'ui' ? request.uploads : undefined;
  if (trigger.from && uploads?.length)
    throw new CoreError(
      'INVALID',
      diagnostic('ATTACHMENTS_NOT_SUPPORTED', 'Cannot attach files to a task created from a list.'),
    );
  const items = await selectedItems(ctx, workflow, trigger, request, batch);
  // Mapping and validation are performed per item, and only after that, tasks are grouped together.
  const supplied = request.caller === 'schedule' ? undefined : request.input;
  const values = items
    ? items.map((item) => checkInput(definition, itemInput(trigger, item)))
    : [checkInput(definition, kindOf(trigger).resolveInput(trigger, supplied))];
  const selection = items ? { mode, ids: items.map((item) => item.id) } : undefined;
  const input = batch ? values : values[0]!;
  const id = ctx.newId('task');
  const now = ctx.now();
  const task: TaskRecord = {
    id,
    workflow,
    title: initialTitle({ id: workflow, name: definition.name }, new Date(now)),
    trigger: defined({ id: trigger.id, on: trigger.on, selection }),
    input,
    status: 'queued',
    workflowRevision: await ctx.workflows.revision(workflow),
    improvementAt: null,
    current: null,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.tasks.create(task, definition, uploads);
  return ctx.tasks.get(id) ?? task;
}

export async function callTrigger(ctx: TriggerContext, workflow: string, request: TriggerRequest): Promise<TaskRecord> {
  // Hold the workflow lock from reading the definition and list until the task folder exists, so nobody can edit or
  // delete the workflow in between.
  const task = await ctx.lock(workflowLock(workflow), () => prepareTask(ctx, workflow, request));
  const { id, trigger: source } = task;
  // Record only the trigger. The file path identifies the workflow, and `task.json` already holds the input.
  record(ctx, id, { kind: 'task-created', trigger: source });
  ctx.emit({ type: 'task', task: structuredClone(task) });
  // Even if the start fails, the task has already been created, so return the existing task.
  await ctx
    .lock(id, async () => {
      const fresh = ctx.tasks.get(id);
      // Immediately after task creation, the user might have paused, terminated, or resumed.
      if (!ctx.signal.aborted && fresh?.status === 'queued' && !fresh.current) await startNode(ctx, fresh);
    })
    .catch((error: unknown) => ctx.log(`Could not start the first node of task ${id}.`, error));
  return ctx.tasks.get(id) ?? task;
}
