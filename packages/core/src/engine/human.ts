import { canInterrupt, isState, type HumanAction, type TaskRecord } from '../records.js';
import { liveProcess, recordAgent, userMessage } from './agent-run.js';
import { stopLive, recordFor, setStatus, type TaskContext } from './task-state.js';
import { continueRun, resumeWaiting, advance, cancelCurrent, startNode } from './node-runner.js';
import { canResumeWaiting } from './plugin-node.js';
import { EngineError } from './types.js';

function canRerun(task: TaskRecord): boolean {
  return task.status === 'stopped' || (task.status === 'action-required' && task.reason !== 'approval');
}

function conflict(task: TaskRecord, what: string): EngineError {
  const state = task.reason ? `${task.status}/${task.reason}` : task.status;
  return new EngineError('CONFLICT', `Cannot ${what} for task ${task.id} in state ${state}.`);
}

function human(ctx: TaskContext, task: TaskRecord, action: HumanAction) {
  recordFor(ctx, task, { kind: 'human', action });
}

export async function sendMessage(
  ctx: TaskContext,
  task: TaskRecord,
  text: string,
  display: string | undefined,
): Promise<void> {
  const current = task.current;
  if (current?.type !== 'agent') throw conflict(task, 'send a message');
  if (task.status === 'running' || isState(task, 'action-required', 'approval')) {
    // If sent during a turn, the agent reads it sequentially.
    const proc = liveProcess(ctx, task.id);
    if (!proc) throw conflict(task, 'send a message');
    recordAgent(ctx, proc, userMessage(text, display));
    proc.turn.followUp(text);
    return;
  }
  if (task.status === 'action-required' || task.status === 'stopped') {
    // Executions already marked as completed cannot be continued and instead initiate a new conversation with the
    // same node.
    if (!current.session || (!current.done && task.reason === 'review')) throw conflict(task, 'send a message');
    return continueRun(ctx, task, text, false, display);
  }
  throw conflict(task, 'send a message');
}

export async function proceed(ctx: TaskContext, task: TaskRecord): Promise<void> {
  if (!isState(task, 'action-required', 'review')) throw conflict(task, 'confirm and proceed');
  human(ctx, task, 'proceed');
  await advance(ctx, task);
}

export async function rerun(ctx: TaskContext, task: TaskRecord): Promise<void> {
  if (!canRerun(task)) throw conflict(task, 'rerun the node');
  human(ctx, task, 'rerun');
  await restartNode(ctx, task);
}

async function restartNode(ctx: TaskContext, task: TaskRecord): Promise<void> {
  stopLive(ctx, task.id, true);
  cancelCurrent(ctx, task);
  return startNode(ctx, task, task.current?.node);
}

export async function resume(ctx: TaskContext, task: TaskRecord): Promise<void> {
  if (!isState(task, 'stopped', 'interrupted')) {
    throw conflict(task, 'resume execution');
  }
  human(ctx, task, 'resume');
  const current = task.current;
  if (current?.type === 'agent' && current.session !== undefined && !current.done) {
    const message = ctx.text().resume();
    return continueRun(ctx, task, message, true);
  }
  if (canResumeWaiting(current)) {
    // Polling state means the request was already sent. Skip `execute` so it is not sent again.
    setStatus(ctx, task, { status: 'waiting' });
    return resumeWaiting(ctx, task);
  }
  // Restart the node if neither a session nor polling state survives. This includes plugin nodes interrupted during
  // `execute`, so their external request may repeat.
  return restartNode(ctx, task);
}

export function interrupt(ctx: TaskContext, task: TaskRecord): void {
  if (!canInterrupt(task)) throw conflict(task, 'interrupt execution');
  human(ctx, task, 'interrupt');
  // A node waiting for an external response keeps its polling state. Resuming continues with the response check.
  stopLive(ctx, task.id, true);
  if (task.current) delete task.current.approval;
  setStatus(ctx, task, { status: 'stopped', reason: 'interrupted' }, ctx.text().reason.interruptedByUser());
}

export function close(ctx: TaskContext, task: TaskRecord): void {
  if (task.status === 'finished') throw conflict(task, 'end the task');
  human(ctx, task, 'close');
  stopLive(ctx, task.id, true);
  cancelCurrent(ctx, task);
  if (task.current) delete task.current.approval;
  setStatus(ctx, task, { status: 'finished', reason: 'closed' });
}
