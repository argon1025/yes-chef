import { describe, expect, it } from 'vitest';
import type { TaskState } from '../records.js';
import { noticeOf, type StatusNotice } from './task-state.js';

describe('noticeOf', () => {
  it.each<[TaskState, StatusNotice | null]>([
    [{ status: 'queued' }, null],
    [{ status: 'running' }, null],
    // The plugin asks the user for the response itself, so the engine sends no
    // notification.
    [{ status: 'waiting' }, null],
    [{ status: 'action-required', reason: 'question' }, 'question'],
    [{ status: 'action-required', reason: 'approval' }, 'approval'],
    [{ status: 'action-required', reason: 'review' }, 'review'],
    [{ status: 'stopped', reason: 'error' }, 'error'],
    [{ status: 'stopped', reason: 'undeclared' }, 'undeclared'],
    // It does not notify the user if the request originated from a direct user action or from re-launching the
    // app.
    [{ status: 'stopped', reason: 'interrupted' }, null],
    [{ status: 'finished', reason: 'done' }, null],
    [{ status: 'finished', reason: 'closed' }, null],
  ])('sends notification %s when %o', (state, kind) => {
    expect(noticeOf(state)).toBe(kind);
  });
});
