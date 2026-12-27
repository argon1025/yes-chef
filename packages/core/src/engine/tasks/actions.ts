import { intervened } from '../../records/improvement.js';
import { assemble } from './composition.js';
import { validateFeedback } from './feedback.js';
import type { Draft, ReviewDecision } from '@yes-chef/workflow';
import { openPlan } from './plan.js';
import { CoreError, diagnostic } from '../../errors.js';
import { defined } from '../../json.js';
import { problems } from '../problems.js';
import { prompts } from '../../prompts/index.js';
import {
  canInterrupt,
  hasPollingState,
  isState,
  type HumanAction,
  type StoredFile,
  type TaskRecord,
  type Upload,
} from '../../records.js';
import { clearDeclaration, launchAgent, liveProcess, recordAgent } from './agent.js';
import { attachedPaths, saveTask, stopLive, recordFor, setStatus, type TaskContext } from './state.js';
import { advance, completeNodeRun, cancelCurrent, startNode } from './run.js';
import { resumePolling } from './plugin.js';

function canRerun(task: TaskRecord): boolean {
  return task.status === 'stopped' || (task.status === 'action-required' && task.reason !== 'approval');
}

function conflict(task: TaskRecord, what: string): CoreError {
  const state = task.reason ? `${task.status}/${task.reason}` : task.status;
  return new CoreError(
    'CONFLICT',
    diagnostic('TASK_STATE', `Cannot ${what} for task ${task.id} in state ${state}.`, { task: task.id, state }),
  );
}

function human(ctx: TaskContext, task: TaskRecord, action: HumanAction) {
  const event = { kind: 'human' as const, action };
  if (intervened(task.status, event)) task.improvementAt = ctx.now();
  recordFor(ctx, task, event);
}

/** Find the process or saved session that receives a message. */
function recipient(ctx: TaskContext, task: TaskRecord, run: string) {
  const current = task.current;
  if (current?.type !== 'agent' || current.done || current.run !== run) throw conflict(task, 'send a message');
  if (task.status === 'running' || isState(task, 'action-required', 'approval')) {
    const proc = liveProcess(ctx, task.id);
    if (proc) return { proc };
  } else if (task.status === 'action-required' || task.status === 'stopped') {
    if (current.session && task.reason !== 'review') return { session: current.session };
  }
  throw conflict(task, 'send a message');
}

export async function sendMessage(
  ctx: TaskContext,
  task: TaskRecord,
  run: string,
  text: string,
  uploads?: readonly Upload[],
): Promise<void> {
  let target = recipient(ctx, task, run);
  let attachments: StoredFile[] | undefined;
  if (uploads?.length) {
    attachments = await ctx.tasks.saveAttachments(task.id, uploads);
    try {
      // The process can end while the files are being saved.
      target = recipient(ctx, task, run);
    } catch (error) {
      await ctx.tasks.removeAttachments(task.id, attachments);
      throw error;
    }
  }
  const event = defined({ kind: 'user' as const, text, attachments });
  const message = prompts.message({ text, attachments: attachedPaths(ctx, task.id, attachments) });
  if (target.proc) {
    // If sent during a turn, the agent reads it sequentially.
    clearDeclaration(ctx, task, target.proc);
    recordAgent(ctx, target.proc, event);
    if (intervened(task.status, event)) {
      task.improvementAt = ctx.now();
      saveTask(ctx, task);
    }
    target.proc.turn.followUp(message);
    return;
  }
  recordFor(ctx, task, event);
  return launchAgent(ctx, task, { message, complete: completeNodeRun, recordPrompt: false, resume: target.session });
}

export async function submitComposition(ctx: TaskContext, task: TaskRecord, run: string, draft: Draft) {
  const c = task.current;
  if (
    !isState(task, 'action-required', 'question') ||
    c?.type !== 'compose' ||
    c.done ||
    c.run !== run ||
    !c.composition
  )
    throw conflict(task, 'submit a result');
  const plan = openPlan(ctx, task);
  if (!plan) return;
  const { result, files } = assemble(plan.runs, draft, c.composition.schema);
  return completeNodeRun(ctx, task, result, { files }, plan);
}

export async function submitReview(ctx: TaskContext, task: TaskRecord, run: string, decision: ReviewDecision) {
  const c = task.current;
  if (
    !isState(task, 'action-required', 'question') ||
    c?.type !== 'review' ||
    c.done ||
    c.run !== run ||
    !c.review ||
    !c.round
  )
    throw conflict(task, 'review this round');
  const plan = openPlan(ctx, task);
  if (!plan) return;
  if (decision.action === 'finish') return completeNodeRun(ctx, task, undefined, {}, plan);
  const input = decision.input;
  await validateFeedback(ctx, task.id, plan.runs, c.round, input);
  return completeNodeRun(ctx, task, undefined, { repeat: structuredClone(input) }, plan);
}

export async function proceed(ctx: TaskContext, task: TaskRecord, run: string): Promise<void> {
  if (!isState(task, 'action-required', 'review') || task.current?.run !== run || !task.current.done)
    throw conflict(task, 'confirm and proceed');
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
    return launchAgent(ctx, task, {
      message: prompts.resume,
      complete: completeNodeRun,
      recordPrompt: true,
      resume: current.session,
    });
  }
  if (hasPollingState(current)) {
    // Polling state means the request was already sent. Skip `execute` so it is not sent again.
    setStatus(ctx, task, { status: 'running' });
    return resumePolling(ctx, task, completeNodeRun);
  }
  // Restart the node if neither a session nor polling state survives. This includes plugin nodes interrupted during
  // `execute`, so their external request may repeat.
  return restartNode(ctx, task);
}

export function interrupt(ctx: TaskContext, task: TaskRecord, memo?: string): void {
  if (!canInterrupt(task)) throw conflict(task, 'interrupt execution');
  human(ctx, task, 'interrupt');
  // A node waiting for an external response keeps its polling state. Resuming continues with the response check.
  stopLive(ctx, task.id, true);
  if (task.current) delete task.current.approval;
  setStatus(ctx, task, { status: 'stopped', reason: 'interrupted' }, problems.interruptedByUser(), memo);
}

export function close(ctx: TaskContext, task: TaskRecord, memo?: string): void {
  if (task.status === 'finished') throw conflict(task, 'end the task');
  human(ctx, task, 'close');
  stopLive(ctx, task.id, true);
  cancelCurrent(ctx, task);
  if (task.current) delete task.current.approval;
  if (task.current) {
    delete task.current.composition;
    delete task.current.review;
  }
  setStatus(ctx, task, { status: 'finished', reason: 'closed' }, undefined, memo);
}
