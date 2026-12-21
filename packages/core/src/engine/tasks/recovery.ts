import { problems } from '../problems.js';
// Restarting the app only restores task state. A declaration saved during an interrupted turn still takes effect, and
// other interrupted work becomes stopped. External calls and next nodes wait for the user.
import { canInterrupt, type TaskRecord } from '../../records.js';
import { setStatus, type TaskContext } from './state.js';
import { completeNodeRun } from './run.js';

export async function recover(ctx: TaskContext): Promise<void> {
  await ctx.tasks.load();
  const error = problems.interruptedByExit();
  for (const task of ctx.tasks.list()) {
    if (!canInterrupt(task)) continue;
    const declared = task.status === 'running' ? task.current?.declared : undefined;
    if (task.current) {
      // Since the approval process no longer exists, a response to that request cannot be provided.
      delete task.current.approval;
      delete task.current.declared;
    }
    if (declared) await settle(ctx, task, declared);
    else {
      setStatus(ctx, task, { status: 'stopped', reason: 'interrupted' }, error);
    }
  }
}

/** If a node execution is terminated before the turn ends, it is finalized without executing the next node. */
function settle(
  ctx: TaskContext,
  task: TaskRecord,
  declared: NonNullable<NonNullable<TaskRecord['current']>['declared']>,
): Promise<void> {
  return ctx.lock(task.id, async () => {
    if (declared.state === 'ask') {
      return setStatus(ctx, task, { status: 'action-required', reason: 'question' });
    }
    await completeNodeRun(ctx, task, declared.result, { recovering: true, files: declared.files });
  });
}
