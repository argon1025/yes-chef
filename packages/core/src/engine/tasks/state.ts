import { failedStep } from '../../records/improvement.js';
import { join } from 'node:path';
import { CoreError, diagnostic, type Diagnostic } from '../../errors.js';
import { defined, type JsonValue } from '../../json.js';
import type { StatusNotice } from '../../nodes/types.js';
import type {
  ResultFile,
  CurrentRun,
  StoredFile,
  TaskEventBody,
  TaskEventInput,
  TaskRecord,
  TaskState,
} from '../../records.js';
import { summarizeEvent } from '../last-event.js';
import type { Semaphore } from '../semaphore.js';
import type { Runtime, Execution } from '../runtime.js';
import type { AgentTurn } from '../turn.js';
import type { EngineDeps, InstalledPlugins } from '../ports.js';

export interface TaskContext extends Execution, Pick<Runtime, 'track'>, Pick<InstalledPlugins, 'pluginNode'> {
  tasks: Omit<EngineDeps['tasks'], 'removeWorkflow' | 'removeTask'>;
  readonly live: Map<string, Live>;
  readonly slots: Semaphore;
}

export interface AgentProc {
  taskId: string;
  run: string;
  node: string;
  turn: AgentTurn;
  declaration?: CurrentRun['declared'];
}

export type CompleteRun = (
  ctx: TaskContext,
  task: TaskRecord,
  result: JsonValue | undefined,
  options?: { files?: ResultFile[] },
) => Promise<void>;

export type Live =
  | { kind: 'queued'; leave: () => void }
  | { kind: 'agent'; proc: AgentProc }
  | { kind: 'plugin'; abort: AbortController };

export function stopLive(ctx: TaskContext, taskId: string, interrupt: boolean) {
  const live = ctx.live.get(taskId);
  ctx.live.delete(taskId);
  if (live?.kind === 'agent') live.proc.turn.close(interrupt);
  if (live?.kind === 'queued') live.leave();
  if (live?.kind === 'plugin') live.abort.abort();
}

/** Persist a checkpoint without reordering tasks or refreshing the task list. */
export function persistTask(ctx: TaskContext, task: TaskRecord): void {
  ctx.track(ctx.tasks.save(task)).catch((error: unknown) => ctx.log(`Could not save task ${task.id}.`, error));
}

export function saveTask(ctx: TaskContext, task: TaskRecord): void {
  task.updatedAt = ctx.now();
  persistTask(ctx, task);
  // The store keeps the last-event summary in memory, so send the store's copy of the task.
  ctx.emit({ type: 'task', task: ctx.tasks.get(task.id) ?? structuredClone(task) });
}

export function record(
  ctx: TaskContext,
  taskId: string,
  body: TaskEventBody,
  envelope: { run?: string; node?: string; session?: string } = {},
): void {
  const input = { ...body, ...defined(envelope) } as TaskEventInput;
  let workspace: string;
  try {
    workspace = ctx.tasks.workspaceDir(taskId);
  } catch (error) {
    // Tasks that are deleted along with a workflow have no place to be recorded since they don't exist in the
    // store.
    ctx.log(`Could not record an event for task ${taskId}.`, error);
    return;
  }
  const last = summarizeEvent(body, { at: ctx.now(), workspace });
  // Reordered in the order they were called, so the recording order matches, and late write operations do not
  // overwrite new summaries.
  if (last) ctx.tasks.setLast(taskId, last);
  void ctx.track(
    ctx.tasks.appendEvent(taskId, input).then(
      (event) => ctx.emit({ type: 'task-event', taskId, event, ...(last !== null && { last }) }),
      (error: unknown) => ctx.log(`Could not record an event for task ${taskId}.`, error),
    ),
  );
}

export function recordFor(ctx: TaskContext, task: TaskRecord, body: TaskEventBody): void {
  const current = task.current;
  record(ctx, task.id, body, current ? { run: current.run, node: current.node, session: current.session } : {});
}

export function noticeOf(state: TaskState): StatusNotice | null {
  switch (state.status) {
    case 'action-required':
      return state.reason;
    case 'stopped':
      return state.reason === 'interrupted' ? null : state.reason;
    default:
      return null;
  }
}

export function setStatus(
  ctx: TaskContext,
  task: TaskRecord,
  state: TaskState,
  error?: Diagnostic,
  memo?: string,
): void {
  const statusMemo = memo?.trim();
  if (statusMemo) task.statusMemo = statusMemo;
  else delete task.statusMemo;
  task.status = state.status;
  if (state.reason === undefined) delete task.reason;
  else task.reason = state.reason;
  if (error === undefined) delete task.error;
  else task.error = error;
  if (failedStep(state)) task.improvementAt = ctx.now();
  saveTask(ctx, task);
  const awaitingAnswer = state.reason === 'approval' && task.current?.approval?.questions ? true : undefined;
  recordFor(ctx, task, defined({ kind: 'status', ...state, statusMemo: task.statusMemo, error, awaitingAnswer }));
  const kind = awaitingAnswer ? 'question' : noticeOf(state);
  if (kind) notifyStatus(ctx, task, kind, error);
}

export function fail(ctx: TaskContext, task: TaskRecord, error: Diagnostic): void {
  setStatus(ctx, task, { status: 'stopped', reason: 'error' }, error);
}

function notifyStatus(ctx: TaskContext, task: TaskRecord, kind: StatusNotice, error?: Diagnostic): void {
  const { id, workflow, title } = task;
  const node = task.current?.nodeName ?? '';
  const tool = task.current?.approval?.tool;
  ctx.notify(
    defined({
      kind,
      taskId: id,
      workflow,
      workflowName: ctx.tasks.plan(id)?.name ?? workflow,
      node,
      task: title,
      tool,
      error,
    }),
  );
}

export function taskPlan(ctx: TaskContext, id: string) {
  const definition = ctx.tasks.plan(id);
  return definition
    ? { ok: true as const, definition }
    : {
        ok: false as const,
        error: diagnostic('PLAN_UNAVAILABLE', 'The execution plan is missing or unreadable. Start a new task.'),
      };
}

/** Records keep paths relative to the workspace. Agents and plugins need absolute ones. */
export function attachedPaths(ctx: TaskContext, id: string, files: readonly StoredFile[] = []) {
  return files.map((file) => join(ctx.tasks.workspaceDir(id), file.path));
}

export function requireTask(ctx: TaskContext, id: string): TaskRecord {
  const task = ctx.tasks.get(id);
  if (!task) throw new CoreError('NOT_FOUND', diagnostic('TASK_NOT_FOUND', `Task not found: ${id}`, { task: id }));
  return task;
}
