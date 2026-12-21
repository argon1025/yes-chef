import { atPointer, type ValueRef } from '@yes-chef/workflow';
import { CoreError, diagnostic } from '../../errors.js';
import type { RunRecord } from '../../records.js';
export function invalidRef(): never {
  throw new CoreError('INVALID', diagnostic('INPUT_REFERENCE', 'Select a value from a completed step of this task.'));
}

export function readRef(runs: readonly RunRecord[], ref: ValueRef) {
  const source = runs.find((r) => r.run === ref.runID && r.status === 'done');
  if (!source || source.result === undefined) invalidRef();
  const value = atPointer(source.result, ref.path);
  if (value === undefined) invalidRef();
  return { source, value };
}
