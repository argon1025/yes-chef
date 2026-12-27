import type { RunRecord, TaskEvent, TaskEventBody, TaskRecord, TaskStatus } from '../records.js';

// A signal only invites a review. Keep the original timestamp across unrelated task updates.
export function failedStep({ status, reason }: Pick<TaskRecord, 'status' | 'reason'>) {
  return (
    (status === 'stopped' && (reason === 'error' || reason === 'undeclared')) ||
    (status === 'finished' && reason === 'failed')
  );
}

export function repeatedReview(run: RunRecord) {
  return run.type === 'review' && run.status === 'done' && !!run.repeat && (run.round?.number ?? 0) >= 2;
}

export function intervened(status: TaskStatus, event: TaskEventBody) {
  return (event.kind === 'user' && status === 'running') || (event.kind === 'human' && event.action === 'rerun');
}

// Older tasks have no summary. A response to a requested question isn't an unsolicited instruction.
export function previousImprovement(task: TaskRecord, runs: RunRecord[], events: TaskEvent[]) {
  if (failedStep(task)) return task.updatedAt;
  let latest = runs.findLast((run) => repeatedReview(run) || run.status === 'failed')?.endedAt;
  let status: TaskStatus = 'queued';
  for (const event of events) {
    if (event.kind === 'status') status = event.status;
    if (intervened(status, event) && (!latest || event.at > latest)) latest = event.at;
  }
  return latest;
}
