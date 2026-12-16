import { CoreError, diagnostic } from '../errors.js';
import { problems } from './problems.js';
import { prompts } from '../prompts/index.js';
import type { AgentAdapter, UserReply } from '../agents/adapter.js';
import { defined } from '../json.js';
import { isState, type TaskEventBody, type TaskRecord } from '../records.js';
import {
  fail,
  type AgentProc,
  type CompleteRun,
  record,
  saveTask,
  setStatus,
  type TaskContext,
  type Live,
} from './task-state.js';
import { chargeTurn } from './cost.js';
import { AgentTurn, reminders, type TurnEnd } from './turn.js';
import { runNotFound } from './types.js';

interface LaunchSpec {
  complete: CompleteRun;
  message: string;
  recordPrompt: boolean;
  resume?: string;
  compact?: boolean;
}

export function launchAgent(ctx: TaskContext, task: TaskRecord, spec: LaunchSpec) {
  const { id, current } = task;
  const adapter = ctx.agents.get(current?.agent ?? '');
  if (!adapter) return fail(ctx, task, problems.unknownAgent(current?.agent ?? ''));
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
  const errors: string[] = [];
  let fixed = false;
  const remind = reminders(prompts.stopReminder, (count) => recordAgent(ctx, proc, { kind: 'stop-blocked', count }));
  const turn = new AgentTurn(ctx, taskId, {
    dispose: () => ctx.slots.release(),
    session(id) {
      const latest = ctx.tasks.get(taskId);
      if (latest?.current?.run !== run || latest.current.session === id) return;
      latest.current.session = id;
      saveTask(ctx, latest);
    },
    parse(text) {
      const parts = ctx.a2ui()?.parse(text);
      if (!parts) return [{ type: 'text', text }];
      for (const part of parts) if (part.type === 'a2ui-error') errors.push(part.error);
      return parts;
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
    stop() {
      if (errors.length && !fixed) {
        fixed = true;
        const text = prompts.a2uiFix(errors.join('\n'));
        recordAgent(ctx, proc, { kind: 'prompt', text });
        return text;
      }
      return proc.declaration ? null : remind();
    },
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
  const reason = turn.start(adapter, () => ({
    run,
    runKind: 'task',
    cwd: ctx.tasks.workspaceDir(taskId),
    model,
    permissionMode: current.permission,
    resumeSessionId: spec.resume,
    systemPrompt: prompts.system({ a2uiSnippet: ctx.a2ui()?.promptSnippet }),
  }));
  if (reason !== undefined) {
    ctx.live.delete(taskId);
    return fail(ctx, task, reason);
  }
  if (current.declared || (spec.resume !== undefined && current.session !== spec.resume)) {
    delete current.declared;
    if (spec.resume !== undefined) current.session = spec.resume;
    saveTask(ctx, task);
  }
  if (task.status !== 'running') setStatus(ctx, task, { status: 'running' });
  const begin = () => {
    if (liveProcess(ctx, taskId) !== proc) return;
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
  if (proc.declaration?.state === 'done') return spec.complete(ctx, task, proc.declaration.result);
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

export function userMessage(text: string, display?: string): TaskEventBody {
  return defined({ kind: 'user', text, display });
}
