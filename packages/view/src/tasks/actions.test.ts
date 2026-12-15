import type { NodeType, TaskRecord } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { agentRun, task } from '../test/records';
import { messageBlock, resumeMode, taskActions } from './actions';

describe('resumeMode', () => {
  it('continues only if an agent session or plugin is polling', () => {
    expect(resumeMode(agentRun({ session: 'active' }))).toBe('session');
    expect(resumeMode(agentRun({ session: 'closed', done: true }))).toBe(
      'restart',
    );
    expect(
      resumeMode(agentRun({ type: 'plugin', use: 'demo/poll', state: null })),
    ).toBe('poll');
    expect(resumeMode(agentRun({ type: 'plugin', use: 'demo/poll' }))).toBe(
      'restart',
    );
    expect(resumeMode(null)).toBe('restart');
  });
});

type State = Pick<TaskRecord, 'status' | 'reason'>;

describe('taskActions', () => {
  // The engine rejects any other action in each state.
  it.each<[State, string[]]>([
    [{ status: 'queued' }, ['interrupt', 'close']],
    [{ status: 'running' }, ['interrupt', 'close']],
    [{ status: 'waiting' }, ['interrupt', 'close']],
    [{ status: 'action-required', reason: 'approval' }, ['interrupt', 'close']],
    [{ status: 'action-required', reason: 'question' }, ['rerun', 'close']],
    [
      { status: 'action-required', reason: 'review' },
      ['proceed', 'rerun', 'close'],
    ],
    [{ status: 'stopped', reason: 'error' }, ['rerun', 'close']],
    [{ status: 'stopped', reason: 'undeclared' }, ['rerun', 'close']],
    [
      { status: 'stopped', reason: 'interrupted' },
      ['resume', 'rerun', 'close'],
    ],
    [{ status: 'finished', reason: 'done' }, []],
    [{ status: 'finished', reason: 'closed' }, []],
  ])('operations available in %o are %j', (state, actions) => {
    expect(taskActions(state)).toEqual(actions);
  });
});

describe('messageBlock', () => {
  const agent = agentRun({ session: 'S1' });
  it('cannot bypass to a new conversation if no continuing session', () => {
    expect(
      messageBlock({ status: 'stopped', reason: 'error', current: agentRun() }),
    ).toEqual({ reason: 'noSession' });
  });

  it.each<State>([
    { status: 'running' },
    { status: 'action-required', reason: 'approval' },
    { status: 'action-required', reason: 'question' },
    { status: 'action-required', reason: 'review' },
    { status: 'stopped', reason: 'undeclared' },
    { status: 'stopped', reason: 'error' },
    { status: 'stopped', reason: 'interrupted' },
  ])('can send a message if the agent node is %o', (state) => {
    expect(messageBlock(task({ ...state, current: agent }))).toBeNull();
  });

  it.each<State>([
    { status: 'finished', reason: 'done' },
    { status: 'finished', reason: 'closed' },
  ])('cannot treat as completed task if it is %o', (state) => {
    expect(messageBlock(task({ ...state, current: agent }))).toEqual({
      reason: 'finished',
    });
  });

  it('cannot send if in waiting state', () => {
    expect(messageBlock(task({ status: 'queued', current: null }))).toEqual({
      reason: 'queued',
    });
  });

  it.each<NodeType>(['plugin', 'condition'])(
    'cannot send to %s node',
    (type) => {
      expect(
        messageBlock(
          task({
            status: 'stopped',
            reason: 'error',
            current: agentRun({ type }),
          }),
        ),
      ).toEqual({ reason: 'not-agent', type });
    },
  );

  it('cannot send if no starting node', () => {
    expect(
      messageBlock(task({ status: 'stopped', reason: 'error', current: null })),
    ).toEqual({
      reason: 'no-node',
    });
  });
});
