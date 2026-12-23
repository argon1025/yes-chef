import type { QueryClient } from '@tanstack/react-query';
import type {
  ChatEvent,
  ChatRecord,
  ListState,
  StreamEvent,
  TaskEvent,
} from '@yes-chef/core/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNotifications } from '../app/notifications';
import { stubEventSource, type FakeEventSource } from '../test/event-source';
import { json, stubFetch } from '../test/fetch';
import {
  chat,
  chatEvent,
  config,
  task,
  taskDetail,
  userEvent,
  workflowSummary,
} from '../test/records';
import { queryKeys } from './keys';
import { chatEventsQuery, taskEventsQuery } from './queries';
import { createQueryClient } from './query-client';
import { applyStreamEvent } from './sync';
import { connectStream, useStreamStatus } from './stream';

const LATER = '2026-12-11T00:00:09.000Z';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
  useNotifications.setState(useNotifications.getInitialState());
  useStreamStatus.setState({ status: 'connecting' });
});

const isInvalidated = (queryKey: readonly unknown[]) =>
  client.getQueryState(queryKey)?.isInvalidated ?? false;

describe('applyStreamEvent: task', () => {
  it('removes deleted tasks from every loaded list and only clears their histories', () => {
    const kept = task({ id: 'keep' });
    const list = [task({ id: 'a' }), kept, task({ id: 'b' })];
    const byWorkflow = queryKeys.tasks.list({ workflow: 'pr-review' });
    client.setQueryData(queryKeys.tasks.list(), list);
    client.setQueryData(byWorkflow, list);
    client.setQueryData(queryKeys.workflows.list, [workflowSummary()]);
    for (const { id } of list) {
      client.setQueryData(queryKeys.tasks.detail(id), taskDetail({ id }));
      client.setQueryData(queryKeys.tasks.events(id), [userEvent(1)]);
    }
    applyStreamEvent(client, { type: 'tasks-deleted', taskIds: ['a', 'b'] });
    expect(client.getQueryData(queryKeys.tasks.list())).toEqual([kept]);
    expect(client.getQueryData(byWorkflow)).toEqual([kept]);
    for (const id of ['a', 'b']) {
      expect(client.getQueryData(queryKeys.tasks.detail(id))).toBeUndefined();
      expect(client.getQueryData(queryKeys.tasks.events(id))).toBeUndefined();
    }
    expect(client.getQueryData(queryKeys.tasks.detail('keep'))).toBeDefined();
    expect(client.getQueryData(queryKeys.tasks.events('keep'))).toBeDefined();
    expect(isInvalidated(queryKeys.tasks.detail('keep'))).toBe(false);
    expect(isInvalidated(queryKeys.workflows.list)).toBe(true);
  });

  it('adds tasks to the condition list according to the condition', () => {
    const running = { workflow: 'pr-review', status: 'running' } as const;
    client.setQueryData(queryKeys.tasks.list(), [task({ id: 'a' })]);
    client.setQueryData(queryKeys.tasks.list(running), [task({ id: 'a' })]);
    client.setQueryData(queryKeys.tasks.list({ workflow: 'other' }), []);

    applyStreamEvent(client, {
      type: 'task',
      task: task({
        id: 'a',
        status: 'action-required',
        reason: 'question',
        updatedAt: LATER,
      }),
    });

    expect(client.getQueryData(queryKeys.tasks.list())).toEqual([
      task({
        id: 'a',
        status: 'action-required',
        reason: 'question',
        updatedAt: LATER,
      }),
    ]);
    expect(client.getQueryData(queryKeys.tasks.list(running))).toEqual([]);
    expect(
      client.getQueryData(queryKeys.tasks.list({ workflow: 'other' })),
    ).toEqual([]);
  });

  it('updates the task details but keeps the result and node execution records unchanged', () => {
    const detail = {
      ...taskDetail(),
      runs: [],
      results: { n1: { name: 'Review', result: 'Looks good' } },
    };
    client.setQueryData(queryKeys.tasks.detail('t1'), detail);

    applyStreamEvent(client, {
      type: 'task',
      task: task({
        status: 'action-required',
        reason: 'review',
        updatedAt: LATER,
      }),
    });

    expect(client.getQueryData(queryKeys.tasks.detail('t1'))).toEqual({
      ...detail,
      task: task({
        status: 'action-required',
        reason: 'review',
        updatedAt: LATER,
      }),
    });
  });

  it('does not create a detail cache for tasks that have never been viewed', () => {
    applyStreamEvent(client, { type: 'task', task: task() });

    expect(client.getQueryData(queryKeys.tasks.detail('t1'))).toBeUndefined();
  });

  it('reads the task count from the workflow list again', () => {
    client.setQueryData(queryKeys.workflows.list, [workflowSummary()]);

    applyStreamEvent(client, { type: 'task', task: task() });

    expect(isInvalidated(queryKeys.workflows.list)).toBe(true);
  });
});

describe('applyStreamEvent: task-event', () => {
  const taskEvent = (event: TaskEvent): StreamEvent => ({
    type: 'task-event',
    taskId: 't1',
    event,
  });

  it('increments the sequence in the received records and discards duplicates', () => {
    client.setQueryData(queryKeys.tasks.events('t1'), [
      userEvent(1),
      userEvent(2),
    ]);

    applyStreamEvent(client, taskEvent(userEvent(3)));
    applyStreamEvent(client, taskEvent(userEvent(3)));

    expect(
      client
        .getQueryData<TaskEvent[]>(queryKeys.tasks.events('t1'))
        ?.map((e) => e.seq),
    ).toEqual([1, 2, 3]);
    expect(isInvalidated(queryKeys.tasks.events('t1'))).toBe(false);
  });

  it('ignores tasks that have never been opened', () => {
    applyStreamEvent(client, taskEvent(userEvent(1)));

    expect(client.getQueryData(queryKeys.tasks.events('t1'))).toBeUndefined();
  });

  it('reads the records again if any are missing in the middle', () => {
    client.setQueryData(queryKeys.tasks.events('t1'), [userEvent(1)]);

    applyStreamEvent(client, taskEvent(userEvent(3)));

    expect(isInvalidated(queryKeys.tasks.events('t1'))).toBe(true);
  });

  it('after node execution completes, reads the result and node execution records from the task details again', () => {
    client.setQueryData(queryKeys.tasks.detail('t1'), taskDetail());

    applyStreamEvent(
      client,
      taskEvent({
        seq: 5,
        at: LATER,
        run: 'r1',
        kind: 'node-end',
        status: 'done',
      }),
    );

    expect(isInvalidated(queryKeys.tasks.detail('t1'))).toBe(true);
  });

  describe('generates the summary of the last event', () => {
    const last = {
      kind: 'tool',
      text: 'Bash pnpm test',
      at: LATER,
    } as const;
    const eventWithLast = (event: TaskEvent): StreamEvent => ({
      type: 'task-event',
      taskId: 't1',
      event,
      last,
    });

    it('updates only the summary from task lists and task details, keeping updatedAt unchanged', () => {
      const running = { status: 'running' } as const;
      client.setQueryData(queryKeys.tasks.list(), [
        task({ id: 'other' }),
        task(),
      ]);
      client.setQueryData(queryKeys.tasks.list(running), [task()]);
      client.setQueryData(queryKeys.tasks.detail('t1'), taskDetail());

      applyStreamEvent(client, eventWithLast(userEvent(3)));

      expect(client.getQueryData(queryKeys.tasks.list())).toEqual([
        task({ id: 'other' }),
        task({ last }),
      ]);
      expect(client.getQueryData(queryKeys.tasks.list(running))).toEqual([
        task({ last }),
      ]);
      expect(client.getQueryData(queryKeys.tasks.detail('t1'))).toEqual(
        taskDetail({ last }),
      );
    });

    it('keeps task not in list and does not create detail cache if no detail has been viewed', () => {
      const list = [task({ id: 'other' })];
      client.setQueryData(queryKeys.tasks.list(), list);

      applyStreamEvent(client, eventWithLast(userEvent(3)));

      expect(client.getQueryData(queryKeys.tasks.list())).toBe(list);
      expect(client.getQueryData(queryKeys.tasks.detail('t1'))).toBeUndefined();
    });

    it('returns the same object if no changes', () => {
      const list = [task({ last })];
      const detail = taskDetail({ last });
      client.setQueryData(queryKeys.tasks.list(), list);
      client.setQueryData(queryKeys.tasks.detail('t1'), detail);

      applyStreamEvent(client, eventWithLast(userEvent(3)));

      expect(client.getQueryData(queryKeys.tasks.list())).toBe(list);
      expect(client.getQueryData(queryKeys.tasks.detail('t1'))).toBe(detail);
    });

    it('keeps task unchanged if no summary exists', () => {
      const list = [task()];
      client.setQueryData(queryKeys.tasks.list(), list);

      applyStreamEvent(client, taskEvent(userEvent(3)));

      expect(client.getQueryData(queryKeys.tasks.list())).toBe(list);
    });
  });

  it('adds received records to the list after initial fetch completes', async () => {
    let answer: (response: Response) => void = () => {};
    stubFetch({
      'GET /api/tasks/t1/events': () =>
        new Promise<Response>((resolve) => (answer = resolve)),
    });
    const fetching = client.fetchQuery(taskEventsQuery('t1'));

    applyStreamEvent(client, taskEvent(userEvent(3)));
    answer(json([userEvent(1), userEvent(2)]));
    await fetching;

    await vi.waitFor(() =>
      expect(
        client
          .getQueryData<TaskEvent[]>(queryKeys.tasks.events('t1'))
          ?.map((e) => e.seq),
      ).toEqual([1, 2, 3]),
    );
  });
});

describe('applies stream event: other events', () => {
  it('reads workflow list and detail again', () => {
    client.setQueryData(queryKeys.workflows.list, []);
    client.setQueryData(queryKeys.workflows.detail('pr-review'), {});

    applyStreamEvent(client, { type: 'workflows' });

    expect(isInvalidated(queryKeys.workflows.list)).toBe(true);
    expect(isInvalidated(queryKeys.workflows.detail('pr-review'))).toBe(true);
  });

  it("refreshes existing trigger's fixed list cache on workflow change", () => {
    const key = queryKeys.list('pr-review', 't4');
    client.setQueryData(key, {
      status: 'idle',
      items: [],
      taken: [],
      fetchedAt: null,
    });
    applyStreamEvent(client, { type: 'workflows' });
    expect(isInvalidated(key)).toBe(true);
  });

  it('reads workflow list and task detail again. Removes tasks from deleted workflows without separate notification', () => {
    client.setQueryData(queryKeys.tasks.list(), [task()]);
    client.setQueryData(queryKeys.tasks.list({ workflow: 'pr-review' }), [
      task(),
    ]);
    client.setQueryData(queryKeys.tasks.detail('t1'), taskDetail());
    client.setQueryData(queryKeys.tasks.events('t1'), []);

    applyStreamEvent(client, { type: 'workflows' });

    expect(isInvalidated(queryKeys.tasks.list())).toBe(true);
    expect(isInvalidated(queryKeys.tasks.list({ workflow: 'pr-review' }))).toBe(
      true,
    );
    expect(isInvalidated(queryKeys.tasks.detail('t1'))).toBe(true);
    // Records only show tasks with detailed information, so they are not re-read.
    expect(isInvalidated(queryKeys.tasks.events('t1'))).toBe(false);
  });

  it('reads plugin list and workflow fetch again', () => {
    // If the node or trigger format changes, the workflow validation results
    // also change.
    client.setQueryData(queryKeys.plugins, []);
    client.setQueryData(queryKeys.workflows.list, []);
    client.setQueryData(queryKeys.workflows.detail('pr-review'), {});

    applyStreamEvent(client, { type: 'plugins' });

    expect(isInvalidated(queryKeys.plugins)).toBe(true);
    expect(isInvalidated(queryKeys.workflows.list)).toBe(true);
    expect(isInvalidated(queryKeys.workflows.detail('pr-review'))).toBe(true);
  });

  it('keeps profile list and workflow fetch updated', () => {
    // When a selected plugin profile is deleted, a warning appears during
    // workflow inspection.
    client.setQueryData(queryKeys.profiles, []);
    client.setQueryData(queryKeys.workflows.detail('pr-review'), {});

    applyStreamEvent(client, { type: 'profiles' });

    expect(isInvalidated(queryKeys.profiles)).toBe(true);
    expect(isInvalidated(queryKeys.workflows.detail('pr-review'))).toBe(true);
  });

  it("updates the trigger's list cache", () => {
    const list: ListState = {
      status: 'idle',
      items: [{ id: 'PR-1', title: 'Retry payment', data: { pr: '1' } }],
      fetchedAt: LATER,
      taken: [],
    };

    applyStreamEvent(client, {
      type: 'list',
      workflow: 'pr-review',
      trigger: 't4',
      list,
    });

    expect(client.getQueryData(queryKeys.list('pr-review', 't4'))).toEqual(
      list,
    );
  });

  it('invalidates the store tabs, settings and catalogs together', () => {
    const keys = [
      queryKeys.markets,
      queryKeys.marketSettings,
      queryKeys.catalog('team'),
    ];
    for (const key of keys) client.setQueryData(key, []);
    applyStreamEvent(client, { type: 'markets' });
    for (const key of keys)
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it('updates the config cache', () => {
    applyStreamEvent(client, {
      type: 'config',
      config: config({ language: 'en' }),
    });

    expect(client.getQueryData(queryKeys.config)).toEqual(
      config({ language: 'en' }),
    );
  });
});

describe('applies stream event: assistant conversation', () => {
  const said = (seq: number) =>
    chatEvent(seq, { kind: 'user', text: `${seq}` });
  const chatEventOf = (event: ChatEvent): StreamEvent => ({
    type: 'chat-event',
    chatId: 'c-1',
    event,
  });
  const seqs = () =>
    client
      .getQueryData<ChatEvent[]>(queryKeys.chats.events('c-1'))
      ?.map((e) => e.seq);
  const listIds = () =>
    client
      .getQueryData<ChatRecord[]>(queryKeys.chats.list)
      ?.map((item) => item.id);

  it('adds or updates conversation in conversation list and orders by most recent change, then updates held conversations', () => {
    client.setQueryData(queryKeys.chats.list, [
      chat({ id: 'c-2', updatedAt: '2026-12-11T00:00:05.000Z' }),
      chat({ id: 'c-1' }),
    ]);
    client.setQueryData(queryKeys.chats.detail('c-1'), chat());

    applyStreamEvent(client, {
      type: 'chat',
      chat: chat({ status: 'running', updatedAt: LATER }),
    });
    applyStreamEvent(client, {
      type: 'chat',
      chat: chat({ id: 'c-3', updatedAt: '2026-12-11T00:00:07.000Z' }),
    });

    expect(listIds()).toEqual(['c-1', 'c-3', 'c-2']);
    expect(
      client.getQueryData<ChatRecord>(queryKeys.chats.detail('c-1'))?.status,
    ).toBe('running');
  });

  it('ignores older states than held, and does not create caches for conversations never opened', () => {
    client.setQueryData(
      queryKeys.chats.detail('c-1'),
      chat({ status: 'running', updatedAt: LATER }),
    );

    applyStreamEvent(client, { type: 'chat', chat: chat() });
    applyStreamEvent(client, { type: 'chat', chat: chat({ id: 'c-9' }) });

    expect(
      client.getQueryData<ChatRecord>(queryKeys.chats.detail('c-1'))?.status,
    ).toBe('running');
    expect(client.getQueryData(queryKeys.chats.detail('c-9'))).toBeUndefined();
    expect(client.getQueryData(queryKeys.chats.list)).toBeUndefined();
  });

  it('increments record sequence by seq in held records and discards duplicates', () => {
    client.setQueryData(queryKeys.chats.events('c-1'), [said(1), said(2)]);

    applyStreamEvent(client, chatEventOf(said(3)));
    applyStreamEvent(client, chatEventOf(said(3)));

    expect(seqs()).toEqual([1, 2, 3]);
    expect(isInvalidated(queryKeys.chats.events('c-1'))).toBe(false);
  });

  it('ignores conversations with no open history', () => {
    applyStreamEvent(client, chatEventOf(said(1)));

    expect(client.getQueryData(queryKeys.chats.events('c-1'))).toBeUndefined();
  });

  it('reads again if records are missing between chat events', () => {
    client.setQueryData(queryKeys.chats.events('c-1'), [said(1)]);

    applyStreamEvent(client, chatEventOf(said(3)));

    expect(isInvalidated(queryKeys.chats.events('c-1'))).toBe(true);
  });

  it('keeps chat-event added after query completion', async () => {
    let answer: (response: Response) => void = () => {};
    stubFetch({
      'GET /api/chats/c-1/events': () =>
        new Promise<Response>((resolve) => (answer = resolve)),
    });
    const fetching = client.fetchQuery(chatEventsQuery('c-1'));

    applyStreamEvent(client, chatEventOf(said(3)));
    answer(json([said(1), said(2)]));
    await fetching;

    await vi.waitFor(() => expect(seqs()).toEqual([1, 2, 3]));
  });

  it('removes chat-deleted from list and marks conversation and record as stale', () => {
    client.setQueryData(queryKeys.chats.list, [
      chat({ id: 'c-2' }),
      chat({ id: 'c-1' }),
    ]);
    client.setQueryData(queryKeys.chats.detail('c-1'), chat());
    client.setQueryData(queryKeys.chats.events('c-1'), [said(1)]);

    applyStreamEvent(client, { type: 'chat-deleted', chatId: 'c-1' });

    expect(listIds()).toEqual(['c-2']);
    expect(isInvalidated(queryKeys.chats.detail('c-1'))).toBe(true);
    expect(isInvalidated(queryKeys.chats.events('c-1'))).toBe(true);
  });
});

describe('connectStream', () => {
  let Source: typeof FakeEventSource;
  let stop: () => void;

  beforeEach(() => {
    Source = stubEventSource();
    vi.useFakeTimers();
  });

  afterEach(() => {
    stop?.();
    vi.useRealTimers();
  });

  it('puts notification in screen alert', () => {
    stop = connectStream(client, useNotifications.getState().push);
    Source.last.open();
    Source.last.send({
      type: 'notification',
      notification: {
        kind: 'question',
        task: 'PR 123',
        workflowName: 'PR',
        node: 'Review',
        workflow: 'pr-review',
        taskId: 't1',
      },
    });

    expect(useNotifications.getState().history).toMatchObject([
      {
        kind: 'question',
        task: 'PR 123',
        workflowName: 'PR',
        node: 'Review',
        workflow: 'pr-review',
        taskId: 't1',
      },
    ]);
  });

  it('records notifications from the open conversation as read and other conversations as unread', () => {
    stop = connectStream(client, useNotifications.getState().push);
    Source.last.open();
    const notification = {
      kind: 'done' as const,
      chat: 'PR review setup',
      chatId: 'c-1',
    };
    window.location.hash = '#/chats/c-1';

    Source.last.send({ type: 'notification', notification });

    expect(useNotifications.getState().history).toMatchObject([
      { ...notification, read: true },
    ]);

    window.location.hash = '#/chats/c-2';
    Source.last.send({ type: 'notification', notification });
    window.location.hash = '#/chats';
    Source.last.send({ type: 'notification', notification });

    expect(
      useNotifications.getState().history.filter((item) => !item.read),
    ).toHaveLength(2);
  });

  it('connects to /api/stream and stays connected', () => {
    stop = connectStream(client, useNotifications.getState().push);

    expect(Source.last.url).toBe('/api/stream');
    expect(useStreamStatus.getState().status).toBe('connecting');

    Source.last.open();

    expect(useStreamStatus.getState().status).toBe('connected');
  });

  it('ignores late-arriving open and event from already-closed connection', () => {
    stop = connectStream(client, useNotifications.getState().push);
    const old = Source.last;
    old.fail();
    old.open();
    old.send({ type: 'config', config: config({ language: 'en' }) });
    expect(useStreamStatus.getState().status).toBe('reconnecting');
    expect(client.getQueryData(queryKeys.config)).toBeUndefined();
  });

  it('reflects received events in cache', () => {
    stop = connectStream(client, useNotifications.getState().push);
    Source.last.open();

    Source.last.send({ type: 'config', config: config({ theme: 'light' }) });

    expect(client.getQueryData(queryKeys.config)).toEqual(
      config({ theme: 'light' }),
    );
  });

  it('ignores malformed or non-JSON payloads', () => {
    stop = connectStream(client, useNotifications.getState().push);
    Source.last.open();

    expect(() => {
      Source.last.send('not json');
      Source.last.send({ nope: true });
      Source.last.send({ type: 'unknown' });
    }).not.toThrow();
  });

  it('puts connection in reconnecting state and gradually waits longer before retrying', () => {
    stop = connectStream(client, useNotifications.getState().push);

    Source.last.fail();

    expect(useStreamStatus.getState().status).toBe('reconnecting');
    expect(Source.last.closed).toBe(true);
    vi.advanceTimersByTime(999);
    expect(Source.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(Source.instances).toHaveLength(2);

    Source.last.fail();
    vi.advanceTimersByTime(1999);
    expect(Source.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(Source.instances).toHaveLength(3);
  });

  it('waits no more than 30 seconds', () => {
    stop = connectStream(client, useNotifications.getState().push);
    for (let attempt = 0; attempt < 10; attempt++) {
      Source.last.fail();
      vi.advanceTimersByTime(30_000);
    }
    const before = Source.instances.length;

    Source.last.fail();
    vi.advanceTimersByTime(30_000);

    expect(Source.instances).toHaveLength(before + 1);
  });

  it('resets the wait interval to the initial value upon reconnection', () => {
    stop = connectStream(client, useNotifications.getState().push);
    Source.last.fail();
    vi.advanceTimersByTime(1000);
    Source.last.fail();
    vi.advanceTimersByTime(2000);
    Source.last.open();

    Source.last.fail();
    vi.advanceTimersByTime(1000);

    expect(Source.instances).toHaveLength(4);
  });

  it('does not invalidate queries on first connection', () => {
    client.setQueryData(queryKeys.workflows.list, []);
    stop = connectStream(client, useNotifications.getState().push);

    Source.last.open();

    expect(isInvalidated(queryKeys.workflows.list)).toBe(false);
  });

  it('invalidates all queries on reconnection and reads missed data during the disconnection period', () => {
    client.setQueryData(queryKeys.workflows.list, []);
    client.setQueryData(queryKeys.tasks.events('t1'), [userEvent(1)]);
    stop = connectStream(client, useNotifications.getState().push);
    Source.last.open();

    Source.last.fail();
    vi.advanceTimersByTime(1000);
    Source.last.open();

    expect(useStreamStatus.getState().status).toBe('connected');
    expect(isInvalidated(queryKeys.workflows.list)).toBe(true);
    expect(isInvalidated(queryKeys.tasks.events('t1'))).toBe(true);
  });

  it('closes the connection and does not reconnect upon disconnection', () => {
    stop = connectStream(client, useNotifications.getState().push);
    Source.last.fail();

    stop();
    vi.advanceTimersByTime(60_000);

    expect(Source.instances).toHaveLength(1);
    expect(Source.last.closed).toBe(true);
  });
});
