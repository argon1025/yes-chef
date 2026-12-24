import { nodeById, type WorkflowDefinition } from '@yes-chef/workflow';
import { CoreError, diagnostic } from '../../errors.js';
import { problems } from '../problems.js';
import { prompts } from '../../prompts/index.js';
import type { AgentAdapter, UserReply } from '../../agents/adapter.js';
import { defined } from '../../json.js';
import { isState, type TaskEventBody, type TaskRecord } from '../../records.js';
import {
  fail,
  type AgentProc,
  type CompleteRun,
  persistTask,
  record,
  saveTask,
  setStatus,
  type TaskContext,
  type Live,
} from './state.js';
import { chargeTurn } from '../cost.js';
import { AgentTurn, reminders, type TurnEnd } from '../turn.js';
import { runNotFound } from '../types.js';

interface LaunchSpec {
  complete: CompleteRun;
  message: string;
  recordPrompt: boolean;
  definition?: WorkflowDefinition;
  resume?: string;
  compact?: boolean;
}

export async function launchAgent(ctx: TaskContext, task: TaskRecord, spec: LaunchSpec) {
  const { id, current } = task;
  const adapter = ctx.agents.get(current?.agent ?? '');
  if (!adapter) return fail(ctx, task, problems.unknownAgent(current?.agent ?? ''));
  if (current?.effort && current.model) {
    const problem = await ctx.agents.checkEffort(adapter.id, current.model, current.effort);
    if (problem) return fail(ctx, task, problem);
  }
  if (ctx.slots.tryAcquire()) return start(ctx, task, spec, adapter);
  const queued: Live = {
    kind: 'queued',
    leave: ctx.slots.wait(() => {
      ctx.background(id, () => {
        const fresh = ctx.tasks.get(id);
        if (ctx.live.get(id) !== queued || ctx.signal.aborted || !fresh) return ctx.slots.release();
        ctx.live.delete(id);
        start(ctx, fresh, spec, adapter);
      });
    }),
  };
  ctx.live.set(id, queued);
  if (task.status !== 'queued') setStatus(ctx, task, { status: 'queued' });
}

function start(ctx: TaskContext, task: TaskRecord, spec: LaunchSpec, adapter: AgentAdapter) {
  if (ctx.signal.aborted) return ctx.slots.release();
  const taskId = task.id;
  const current = task.current!;
  const { run, node, model } = current;
  if (!model) {
    ctx.slots.release();
    return fail(ctx, task, problems.modelRequired());
  }
  const definition = spec.definition ?? ctx.tasks.plan(taskId);
  const step = definition && nodeById(definition, node);
  if (!definition || step?.type !== 'agent') {
    ctx.slots.release();
    return fail(ctx, task, problems.nodeMissing(node));
  }
  const remind = reminders(prompts.stopReminder, (count) => recordAgent(ctx, proc, { kind: 'stop-blocked', count }));
  function rememberSession(id: string) {
    const latest = ctx.tasks.get(taskId);
    if (latest?.current?.run !== run || latest.current.session === id) return;
    latest.current.session = id;
    saveTask(ctx, latest);
  }
  const turn = new AgentTurn(ctx, taskId, {
    dispose: () => ctx.slots.release(),
    continued() {
      const latest = ctx.tasks.get(taskId);
      if (latest && ctx.live.get(taskId) === live) clearDeclaration(ctx, latest, proc);
    },
    session(id) {
      // An interrupted compaction must retry the unsent prompt, even if the adapter announced its session.
      if (!spec.resume) rememberSession(id);
    },
    sessionTokens(total) {
      const latest = ctx.tasks.get(taskId);
      if (ctx.live.get(taskId) !== live || latest?.current?.run !== run) return;
      const current = latest.current;
      if (current.sessionTokens === total) return;
      const base =
        current.sessionTokens ??
        (spec.resume
          ? ctx.tasks.runs(taskId).findLast((r) => r.session === spec.resume && r.sessionTokens !== undefined)
              ?.sessionTokens
          : undefined) ??
        0;
      // A lower total means the provider reset its counter. Keep usage on retries and user stops.
      latest.totalTokens = (latest.totalTokens ?? 0) + (total >= base ? total - base : total);
      current.sessionTokens = total;
      persistTask(ctx, latest);
    },
    record: (event) => recordAgent(ctx, proc, event),
    approval(request) {
      const latest = ctx.tasks.get(taskId);
      if (!latest?.current || !stillCurrent(latest, proc)) return;
      if (request) {
        latest.current.approval = request;
        setStatus(ctx, latest, { status: 'action-required', reason: 'approval' });
      } else {
        delete latest.current.approval;
        setStatus(ctx, latest, { status: 'running' });
      }
    },
    stop: () => (proc.declaration ? null : remind()),
    finish(event) {
      // On resume, a new process is spawned with the same run ID. The result is only reflected if the process is
      // its own in the task queue.
      if (ctx.live.get(taskId) !== live) return;
      ctx.live.delete(taskId);
      return finish(ctx, proc, event, spec);
    },
  });
  const proc: AgentProc = { taskId, run, node, turn };
  const live: Live = { kind: 'agent', proc };
  ctx.live.set(taskId, live);
  const reason = turn.start(adapter, {
    scope: {
      run,
      runKind: 'task',
      contract: { workflow: definition.name, node: step.name, output: step.output, inLoop: !!current.round },
    },
    cwd: ctx.tasks.workspaceDir(taskId),
    model,
    effort: current.effort,
    permissionMode: current.permission,
    resumeSessionId: spec.resume,
  });
  if (reason !== undefined) {
    ctx.live.delete(taskId);
    return fail(ctx, task, reason);
  }
  if (current.declared) {
    delete current.declared;
    saveTask(ctx, task);
  }
  if (task.status !== 'running') setStatus(ctx, task, { status: 'running' });
  const begin = () => {
    if (liveProcess(ctx, taskId) !== proc) return;
    if (spec.resume) rememberSession(spec.resume);
    if (spec.recordPrompt) recordAgent(ctx, proc, { kind: 'prompt', text: spec.message });
    turn.send(spec.message);
  };
  if (spec.compact && adapter.supports.compact)
    void ctx.track(turn.compact().then(() => ctx.background(taskId, begin)));
  else begin();
}

export function recordAgent(ctx: TaskContext, proc: AgentProc, body: TaskEventBody) {
  record(ctx, proc.taskId, body, { run: proc.run, node: proc.node, session: proc.turn.session });
}

// A declaration from before a follow-up must not complete the node, even during recovery.
export function clearDeclaration(ctx: TaskContext, task: TaskRecord, proc: AgentProc) {
  if (!proc.declaration || task.current?.run !== proc.run) return;
  delete proc.declaration;
  delete task.current.declared;
  saveTask(ctx, task);
}

function stillCurrent(task: TaskRecord, proc: AgentProc) {
  return task.current?.run === proc.run && (task.status === 'running' || isState(task, 'action-required', 'approval'));
}

function finish(ctx: TaskContext, proc: AgentProc, event: TurnEnd, spec: LaunchSpec) {
  const found = ctx.tasks.get(proc.taskId);
  const task = found && stillCurrent(found, proc) ? found : undefined;
  if (event.type === 'turn-end') {
    const costUsd = task && chargeTurn(task, ctx.tasks.runs(task.id), event.sessionCostUsd, spec.resume);
    recordAgent(
      ctx,
      proc,
      defined({ kind: 'turn-end', ok: event.ok, error: event.ok ? undefined : event.error, costUsd }),
    );
  }
  if (!task?.current) return;
  delete task.current.approval;
  delete task.current.declared;
  if (event.type === 'turn-end' && !event.ok) return fail(ctx, task, event.error);
  if (proc.declaration?.state === 'done')
    return spec.complete(ctx, task, proc.declaration.result, { files: proc.declaration.files });
  if (event.type === 'closed') return fail(ctx, task, problems.processClosed(event.message));
  if (proc.declaration) return setStatus(ctx, task, { status: 'action-required', reason: 'question' });
  setStatus(ctx, task, { status: 'stopped', reason: 'undeclared' }, problems.noDeclaration());
}

export function liveProcess(ctx: TaskContext, taskId: string) {
  const live = ctx.live.get(taskId);
  return live?.kind === 'agent' && !live.proc.turn.closed ? live.proc : undefined;
}

export function requireActiveRun(ctx: TaskContext, run: string) {
  for (const live of ctx.live.values())
    if (live.kind === 'agent' && live.proc.turn.active && live.proc.run === run) return live.proc;
  throw runNotFound(run);
}

export function answerApproval(ctx: TaskContext, task: TaskRecord, id: string, reply: UserReply) {
  if (
    !isState(task, 'action-required', 'approval') ||
    task.current?.approval?.id !== id ||
    !liveProcess(ctx, task.id)?.turn.answer(id, reply)
  )
    throw new CoreError(
      'CONFLICT',
      diagnostic('TASK_APPROVAL_EXPIRED', `Task ${task.id} is not waiting for a response to approval request ${id}.`, {
        task: task.id,
        approval: id,
      }),
    );
}
