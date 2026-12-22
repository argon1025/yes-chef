import type { QueryClient, UseMutationResult } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ListState, WorkflowDetail } from '@yes-chef/core/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { apiError, json, noContent, stubFetch } from '../test/fetch';
import {
  chat,
  config,
  corePlugin,
  pluginList,
  profileInfo,
  profileList,
  task,
  taskDetail,
  userEvent,
} from '../test/records';
import { withClient } from '../test/query';
import { ApiRequestError } from './client';
import {
  useA2uiCatalog,
  useAgentUsage,
  useAgents,
  useAnswerApproval,
  useChats,
  useCliLink,
  useConfig,
  useSaveProfile,
  useCreateTask,
  useSaveWorkflow,
  useDeleteProfile,
  useDeleteWorkflow,
  useLinkCli,
  useList,
  usePluginFolder,
  usePlugins,
  useProfiles,
  useRefreshList,
  useReloadPlugins,
  useSendMessage,
  useTask,
  useTaskAction,
  useTaskEvents,
  useTasks,
  useUpdate,
  useUpdateConfig,
  useValidateWorkflow,
  useWorkflow,
  useWorkflows,
} from './hooks';
import { queryKeys } from './keys';
import { createQueryClient } from './query-client';
import { applyStreamEvent } from './sync';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
});

const render = <T,>(hook: () => T) =>
  renderHook(hook, { wrapper: withClient(client) });

const isInvalidated = (queryKey: readonly unknown[]) =>
  client.getQueryState(queryKey)?.isInvalidated ?? false;

const DETAIL: WorkflowDetail = {
  id: 'pr-review',
  definition: {
    version: 1,
    name: 'PR review',
    triggers: [],
    start: 'n1',
    nodes: [],
    edges: [],
  },
  errors: [],
  warnings: [],
};

describe('returns task hook', () => {
  it('rediscovers account limits on a manual agent refresh without a duplicate initial read', async () => {
    const usage = 'GET /api/agents/codex/usage';
    const report = {
      windows: [{ minutes: 300, usedPercent: 18, resetsAt: null }],
    };
    let connected = false;
    const requests = stubFetch({
      'GET /api/agents': [],
      [usage]: () => (connected ? report : null),
    });
    const { result } = render(() => ({
      limits: useAgentUsage('codex'),
      agents: useAgents(),
    }));
    await waitFor(() => expect(result.current.limits.data).toBeNull());
    await waitFor(() => expect(result.current.agents.isSuccess).toBe(true));
    connected = true;
    await act(async () => {
      await result.current.agents.refetch();
    });
    await waitFor(() => expect(result.current.limits.data).toEqual(report));
    expect(requests.filter(({ url }) => url.endsWith('/usage'))).toHaveLength(
      2,
    );
  });

  it.each<[string, () => { data: unknown }, string, readonly unknown[]]>([
    ['useConfig', () => useConfig(), 'GET /api/config', queryKeys.config],
    ['useAgents', () => useAgents(), 'GET /api/agents', queryKeys.agents],
    [
      'usePlugins',
      () => usePlugins(),
      'GET /api/plugins',
      queryKeys.pluginList(),
    ],
    [
      'usePluginFolder',
      () => usePluginFolder(),
      'GET /api/plugins/folder',
      queryKeys.pluginFolder,
    ],
    [
      'useProfiles',
      () => useProfiles(),
      'GET /api/profiles',
      queryKeys.profiles,
    ],
    [
      'useWorkflows',
      () => useWorkflows(),
      'GET /api/workflows',
      queryKeys.workflows.list,
    ],
    [
      'useWorkflow',
      () => useWorkflow('w'),
      'GET /api/workflows/w',
      queryKeys.workflows.detail('w'),
    ],
    ['useTasks', () => useTasks(), 'GET /api/tasks', queryKeys.tasks.list()],
    [
      'useTasks(filter)',
      () => useTasks({ workflow: 'w', status: 'action-required' }),
      'GET /api/tasks?workflow=w&status=action-required',
      queryKeys.tasks.list({ workflow: 'w', status: 'action-required' }),
    ],
    [
      'useTask',
      () => useTask('t'),
      'GET /api/tasks/t',
      queryKeys.tasks.detail('t'),
    ],
    [
      'useTaskEvents',
      () => useTaskEvents('t'),
      'GET /api/tasks/t/events',
      queryKeys.tasks.events('t'),
    ],
    [
      'useList',
      () => useList('w', 't4'),
      'GET /api/workflows/w/triggers/t4/list',
      queryKeys.list('w', 't4'),
    ],
    ['useUpdate', () => useUpdate(), 'GET /api/update', queryKeys.update],
    ['useCliLink', () => useCliLink(), 'GET /api/cli-link', queryKeys.cliLink],
    [
      'useA2uiCatalog',
      () => useA2uiCatalog(),
      'GET /api/a2ui/catalog',
      queryKeys.a2uiCatalog,
    ],
  ])(
    '%s reads its own path and stores it under the defined key',
    async (_name, hook, route, queryKey) => {
      // Task details read the task from the response, so it adopts the shape of any response.
      stubFetch({ [route]: route === 'GET /api/tasks/t' ? taskDetail() : [] });

      const { result } = render(hook);

      await waitFor(() => expect(result.current.data).toBeDefined());
      expect(client.getQueryData(queryKey)).toEqual(result.current.data);
    },
  );

  describe('preserves streamed updates during a refetch', () => {
    const later = task({
      status: 'action-required',
      reason: 'question',
      updatedAt: '2026-12-11T00:00:09.000Z',
    });

    /** A fake path is sent to the response at the time specified by the test. */
    function held(route: string) {
      let answer: (body: unknown) => void = () => {};
      stubFetch({
        [route]: () =>
          new Promise<Response>(
            (resolve) => (answer = (body) => resolve(json(body))),
          ),
      });
      return (body: unknown) => answer(body);
    }

    it.each([true, false])(
      'preserves added tasks after list GET starts (initial fetch %s)',
      async (first) => {
        const answer = held('GET /api/tasks');
        const other = task({ id: 't2' });
        if (!first) client.setQueryData(queryKeys.tasks.list(), [task()]);
        const { result } = render(() => useTasks());
        if (!first)
          await act(async () => {
            void client.invalidateQueries({ queryKey: queryKeys.tasks.all });
          });
        applyStreamEvent(client, { type: 'task', task: other });
        answer([task()]);
        await waitFor(() => expect(result.current.isFetching).toBe(false));
        expect(result.current.data).toEqual([task(), other]);
      },
    );

    it('does not revive tasks filtered out when state changes during fetch', async () => {
      const answer = held('GET /api/tasks?status=running');
      const filter = { status: 'running' } as const;
      client.setQueryData(queryKeys.tasks.list(filter), [task()]);
      const { result } = render(() => useTasks(filter));
      await act(async () => {
        void client.invalidateQueries({ queryKey: queryKeys.tasks.all });
      });
      applyStreamEvent(client, { type: 'task', task: later });
      answer([task()]);
      await waitFor(() => expect(result.current.isFetching).toBe(false));
      expect(result.current.data).toEqual([]);
    });

    it('preserves the state and last event of initially loaded tasks', async () => {
      const answer = held('GET /api/tasks/t1');
      const { result } = render(() => useTask('t1'));
      const last = {
        kind: 'tool',
        text: 'Bash',
        at: '2026-12-11T00:00:10.000Z',
      } as const;
      applyStreamEvent(client, { type: 'task', task: later });
      applyStreamEvent(client, {
        type: 'task-event',
        taskId: 't1',
        event: userEvent(2),
        last,
      });
      answer(taskDetail());
      await waitFor(() => expect(result.current.isFetching).toBe(false));
      expect(result.current.data).toEqual({
        ...taskDetail(),
        task: { ...later, last },
      });
    });

    it.each([true, false])(
      'reflects changed conversations and deletions in order after list GET starts (initial fetch %s)',
      async (first) => {
        const answer = held('GET /api/chats');
        const other = chat({ id: 'c-2' });
        if (!first) client.setQueryData(queryKeys.chats.list, [chat()]);
        const { result } = render(() => useChats());
        if (!first)
          await act(async () => {
            void client.invalidateQueries({ queryKey: queryKeys.chats.list });
          });
        applyStreamEvent(client, { type: 'chat', chat: other });
        applyStreamEvent(client, { type: 'chat-deleted', chatId: 'c-1' });
        answer([chat()]);
        await waitFor(() => expect(result.current.isFetching).toBe(false));
        expect(result.current.data).toEqual([other]);
      },
    );
    it.each(['plugins', 'profiles'] as const)(
      'when %s changes during initial fetch, does not cache profile values from previous schema',
      async (type) => {
        const path = 'GET /api/profiles';
        const answer = held(path);
        const { result } = render(useProfiles);
        const current = [profileInfo({ values: {} })];
        stubFetch({ [path]: current });
        applyStreamEvent(client, { type });
        answer([profileInfo({ values: { becameSecret: 'old' } })]);
        await waitFor(() => expect(result.current.isFetching).toBe(false));
        expect(result.current.data).toEqual(current);
      },
    );

    it('when workflow is saved before initial fetch completes, uses updated definition', async () => {
      const path = 'GET /api/workflows/pr-review';
      const answer = held(path);
      const { result } = render(() => useWorkflow('pr-review'));
      stubFetch({ [path]: DETAIL });
      applyStreamEvent(client, { type: 'workflows' });
      answer({
        ...DETAIL,
        definition: { ...DETAIL.definition, name: 'Before editing' },
      });
      await waitFor(() => expect(result.current.isFetching).toBe(false));
      expect(result.current.data).toEqual(DETAIL);
    });

    it('does not refresh with previous response after a subscribed fetch is canceled', async () => {
      const path = 'GET /api/profiles';
      const answer = held(path);
      const { unmount } = render(useProfiles);
      unmount();
      applyStreamEvent(client, { type: 'plugins' });
      answer(profileList());
      await waitFor(() =>
        expect(client.getQueryState(queryKeys.profiles)?.fetchStatus).toBe(
          'idle',
        ),
      );
      expect(client.getQueryData(queryKeys.profiles)).toBeUndefined();
      expect(isInvalidated(queryKeys.profiles)).toBe(true);
    });

    it('keeps language after change', async () => {
      const answer = held('GET /api/config');
      const { result } = render(() => useConfig());
      applyStreamEvent(client, {
        type: 'config',
        config: config({ language: 'en' }),
      });
      answer(config({ language: 'ko' }));
      await waitFor(() => expect(result.current.isFetching).toBe(false));
      expect(result.current.data?.language).toBe('en');
    });

    it('does not revert on late response on refresh', async () => {
      const answer = held('GET /api/workflows/pr-review/triggers/t4/list');
      const { result } = render(() => useList('pr-review', 't4'));
      const latest: ListState = {
        status: 'fetching',
        items: [],
        taken: [],
        fetchedAt: null,
      };
      applyStreamEvent(client, {
        type: 'list',
        workflow: 'pr-review',
        trigger: 't4',
        list: latest,
      });
      answer({ ...latest, status: 'idle' });
      await waitFor(() => expect(result.current.isFetching).toBe(false));
      expect(result.current.data).toEqual(latest);
    });
    it('keeps more recent task state in task list', async () => {
      const answer = held('GET /api/tasks');
      client.setQueryData(queryKeys.tasks.list(), [task()]);
      const { result } = render(() => useTasks());

      await act(async () => {
        void client.invalidateQueries({ queryKey: queryKeys.tasks.all });
      });
      applyStreamEvent(client, { type: 'task', task: later });
      answer([task()]);

      await waitFor(() => expect(result.current.isFetching).toBe(false));
      expect(result.current.data).toEqual([later]);
    });

    it('keeps more recent task state in task detail', async () => {
      const answer = held('GET /api/tasks/t1');
      client.setQueryData(queryKeys.tasks.detail('t1'), taskDetail());
      const { result } = render(() => useTask('t1'));

      await act(async () => {
        void client.invalidateQueries({ queryKey: queryKeys.tasks.all });
      });
      applyStreamEvent(client, { type: 'task', task: later });
      answer(taskDetail());

      await waitFor(() => expect(result.current.isFetching).toBe(false));
      expect(result.current.data?.task).toEqual(later);
    });

    it('combines received conversation history', async () => {
      const answer = held('GET /api/tasks/t1/events');
      client.setQueryData(queryKeys.tasks.events('t1'), [userEvent(1)]);
      const { result } = render(() => useTaskEvents('t1'));

      await act(async () => {
        void client.invalidateQueries({ queryKey: queryKeys.tasks.all });
      });
      applyStreamEvent(client, {
        type: 'task-event',
        taskId: 't1',
        event: userEvent(3),
      });
      answer([userEvent(1), userEvent(2)]);

      await waitFor(() => expect(result.current.isFetching).toBe(false));
      expect(result.current.data?.map((event) => event.seq)).toEqual([1, 2, 3]);
    });
  });

  it('returns ApiRequestError on failure', async () => {
    stubFetch();

    const { result } = render(() => useWorkflow('none'));

    await waitFor(() =>
      expect(result.current.error).toBeInstanceOf(ApiRequestError),
    );
    expect(result.current.error).toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('requests task restoration', () => {
  const later = task({
    status: 'action-required',
    reason: 'review',
    updatedAt: '2026-12-11T00:00:09.000Z',
  });

  it.each<
    [string, () => UseMutationResult<unknown, Error, never>, unknown, string]
  >([
    [
      'useTaskAction',
      () => useTaskAction() as never,
      { id: 't1', action: 'proceed' },
      'POST /api/tasks/t1/proceed',
    ],
    [
      'useSendMessage',
      () => useSendMessage() as never,
      { id: 't1', text: 'Continue' },
      'POST /api/tasks/t1/message',
    ],
    [
      'useAnswerApproval',
      () => useAnswerApproval() as never,
      { id: 't1', approval: 'a1', allow: true },
      'POST /api/tasks/t1/approval',
    ],
    [
      'useCreateTask',
      () => useCreateTask() as never,
      { workflow: 'pr-review', trigger: 'manual', input: 'PR 1' },
      'POST /api/workflows/pr-review/tasks',
    ],
  ])(
    '%s reflects restored task in list and detail',
    async (_name, hook, variables, route) => {
      stubFetch({ [route]: later });
      client.setQueryData(queryKeys.tasks.list(), [task()]);
      client.setQueryData(queryKeys.tasks.detail('t1'), taskDetail());
      const { result } = render(hook);

      await act(() => result.current.mutateAsync(variables as never));

      expect(client.getQueryData(queryKeys.tasks.list())).toEqual([later]);
      expect(client.getQueryData(queryKeys.tasks.detail('t1'))).toMatchObject({
        task: later,
      });
    },
  );

  it.each(['POST first', 'POST last', 'list pending'])(
    'keeps the last streamed state for equal timestamps (%s)',
    async (order) => {
      const initial = task({ progress: { done: 0, total: 5 } });
      const waiting = task({
        status: 'action-required',
        reason: 'question',
        progress: { done: 3, total: 5 },
      });
      const list = queryKeys.tasks.list({ workflow: initial.workflow });
      const detail = queryKeys.tasks.detail(initial.id);
      const pending = Promise.withResolvers<ReturnType<typeof task>[]>();
      if (order === 'list pending') {
        void client.fetchQuery({
          queryKey: list,
          queryFn: () => pending.promise,
        });
      } else client.setQueryData(list, []);
      client.setQueryData(detail, taskDetail());
      stubFetch({ 'POST /api/workflows/pr-review/tasks': initial });
      const { result } = render(useCreateTask);
      const submit = () =>
        act(() =>
          result.current.mutateAsync({
            workflow: initial.workflow,
            trigger: 'manual',
            input: 'PR 1',
          }),
        );

      if (order === 'POST first') await submit();
      applyStreamEvent(client, { type: 'task', task: initial });
      applyStreamEvent(client, { type: 'task', task: waiting });
      if (order !== 'POST first') await submit();
      if (order === 'list pending') {
        pending.resolve([]);
        await waitFor(() => expect(client.isFetching()).toBe(0));
      }

      expect(client.getQueryData(list)).toEqual([waiting]);
      expect(client.getQueryData(detail)).toMatchObject({ task: waiting });
    },
  );

  it('splits request body according to path', async () => {
    const requests = stubFetch({
      'POST /api/tasks/t1/approval': later,
      'POST /api/tasks/t1/message': later,
      'POST /api/workflows/w/tasks': later,
    });
    const approval = render(() => useAnswerApproval());
    const message = render(() => useSendMessage());
    const create = render(() => useCreateTask());

    await act(() =>
      approval.result.current.mutateAsync({
        id: 't1',
        approval: 'a1',
        allow: false,
      }),
    );
    await act(() =>
      message.result.current.mutateAsync({
        id: 't1',
        run: 'r',
        text: 'yes',
        display: 'OK',
      }),
    );
    await act(() =>
      create.result.current.mutateAsync({
        workflow: 'w',
        trigger: 't4',
        items: ['PR-1'],
      }),
    );

    expect(requests.map((request) => request.body)).toEqual([
      { id: 'a1', allow: false },
      { run: 'r', text: 'yes', display: 'OK' },
      { trigger: 't4', items: ['PR-1'] },
    ]);
  });
});

describe('workflow request', () => {
  it('returns workflow details and reloads the list', async () => {
    const requests = stubFetch({ 'POST /api/workflows': DETAIL });
    client.setQueryData(queryKeys.workflows.list, []);
    const { result } = render(() => useSaveWorkflow());

    await act(() =>
      result.current.mutateAsync({
        id: 'pr-review',
        definition: DETAIL.definition,
      }),
    );

    expect(requests[0]?.body).toEqual({
      id: 'pr-review',
      definition: DETAIL.definition,
    });
    expect(
      client.getQueryData(queryKeys.workflows.detail('pr-review')),
    ).toEqual(DETAIL);
    expect(isInvalidated(queryKeys.workflows.list)).toBe(true);
  });

  it('keeps existing ID and updates details then reloads the list', async () => {
    const requests = stubFetch({ 'PUT /api/workflows/pr-review': DETAIL });
    client.setQueryData(queryKeys.workflows.list, []);
    const { result } = render(() => useSaveWorkflow('pr-review'));

    await act(() =>
      result.current.mutateAsync({
        definition: DETAIL.definition,
      }),
    );

    expect(requests[0]?.body).toEqual({ definition: DETAIL.definition });
    expect(
      client.getQueryData(queryKeys.workflows.detail('pr-review')),
    ).toEqual(DETAIL);
    expect(isInvalidated(queryKeys.workflows.list)).toBe(true);
  });

  it('returns an error with invalid definition and problem list', async () => {
    const issues = [
      { code: 'cycle', message: 'Workflows cannot contain cycles.' },
    ];
    stubFetch({
      'PUT /api/workflows/w': json(
        {
          error: {
            code: 'INVALID',
            reason: 'TEST_ERROR',
            message: 'Incorrect',
            issues,
          },
        },
        422,
      ),
    });
    const { result } = render(() => useSaveWorkflow('w'));

    act(() => result.current.mutate({ definition: {} }));

    await waitFor(() =>
      expect(result.current.error).toMatchObject({ code: 'INVALID', issues }),
    );
  });

  it('removes details and reloads the list', async () => {
    stubFetch({
      'DELETE /api/workflows/pr-review': new Response(null, { status: 204 }),
    });
    client.setQueryData(queryKeys.workflows.list, []);
    client.setQueryData(queryKeys.workflows.detail('pr-review'), DETAIL);
    const { result } = render(() => useDeleteWorkflow());

    await act(() => result.current.mutateAsync('pr-review'));

    expect(
      client.getQueryData(queryKeys.workflows.detail('pr-review')),
    ).toBeUndefined();
    expect(isInvalidated(queryKeys.workflows.list)).toBe(true);
  });

  it('removes workflow tasks from task lists', async () => {
    stubFetch({ 'DELETE /api/workflows/pr-review': noContent() });
    const other = task({ id: 't2', workflow: 'daily' });
    client.setQueryData(queryKeys.tasks.list(), [task(), other]);
    client.setQueryData(queryKeys.tasks.list({ workflow: 'pr-review' }), [
      task(),
    ]);
    client.setQueryData(queryKeys.tasks.list({ workflow: 'daily' }), [other]);
    const { result } = render(() => useDeleteWorkflow());

    await act(() => result.current.mutateAsync('pr-review'));

    expect(client.getQueryData(queryKeys.tasks.list())).toEqual([other]);
    expect(
      client.getQueryData(queryKeys.tasks.list({ workflow: 'pr-review' })),
    ).toEqual([]);
    expect(
      client.getQueryData(queryKeys.tasks.list({ workflow: 'daily' })),
    ).toEqual([other]);
  });

  it('useDeleteWorkflow refetches the task list on CONFLICT when interruptible tasks prevent deletion', async () => {
    stubFetch({
      'DELETE /api/workflows/pr-review': apiError(
        'CONFLICT',
        'Tasks are running.',
        409,
      ),
    });
    client.setQueryData(queryKeys.tasks.list({ workflow: 'pr-review' }), []);
    client.setQueryData(queryKeys.tasks.list({ workflow: 'daily' }), []);
    const { result } = render(() => useDeleteWorkflow());

    await act(() =>
      result.current.mutateAsync('pr-review').catch(() => undefined),
    );

    await waitFor(() =>
      expect(result.current.error).toMatchObject({ code: 'CONFLICT' }),
    );
    expect(isInvalidated(queryKeys.tasks.list({ workflow: 'pr-review' }))).toBe(
      true,
    );
    expect(isInvalidated(queryKeys.tasks.list({ workflow: 'daily' }))).toBe(
      false,
    );
  });

  it('returns validation results', async () => {
    const validation = { definition: null, errors: [], warnings: [] };
    stubFetch({ 'POST /api/workflows/validate': validation });
    const { result } = render(() => useValidateWorkflow());

    await expect(act(() => result.current.mutateAsync({}))).resolves.toEqual(
      validation,
    );
  });
});

describe('plugin request', () => {
  it('returns a separate list of plugins for each selected language', async () => {
    const requests = stubFetch({
      'GET /api/plugins?language=en': pluginList(),
    });
    client.setQueryData(queryKeys.config, config({ language: 'en' }));

    const { result } = render(() => usePlugins());

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(client.getQueryData(queryKeys.pluginList('en'))).toEqual(
      pluginList(),
    );
    expect(client.getQueryData(queryKeys.pluginList('ko'))).toBeUndefined();
    // Settings are only read once and are not re-fetched.
    expect(requests.map(({ url }) => url)).toEqual([
      '/api/plugins?language=en',
    ]);
  });

  it('keeps fetching the list of plugins for the new language when language changes', async () => {
    const english = [corePlugin({ name: "Chef's Tools" })];
    const korean = [corePlugin()];
    const labels = Promise.withResolvers<Response>();
    const requests = stubFetch({
      'GET /api/plugins?language=en': english,
      'GET /api/plugins?language=ko': () => labels.promise,
    });
    client.setQueryData(queryKeys.config, config({ language: 'en' }));
    const { result } = render(() => usePlugins());
    await waitFor(() => expect(result.current.data).toEqual(english));

    act(() => {
      client.setQueryData(queryKeys.config, config({ language: 'ko' }));
    });

    await waitFor(() => expect(result.current.isPlaceholderData).toBe(true));
    expect(result.current.data).toEqual(english);
    expect(client.getQueryData(queryKeys.pluginList('ko'))).toBeUndefined();
    labels.resolve(json(korean));
    await waitFor(() => expect(result.current.data).toEqual(korean));
    expect(requests).toHaveLength(2);
    expect(client.getQueryData(queryKeys.pluginList('en'))).toEqual(english);
  });

  it('keeps invalidating all plugin lists per language from stream events', () => {
    client.setQueryData(queryKeys.profiles, []);
    client.setQueryData(queryKeys.pluginList('ko'), []);
    client.setQueryData(queryKeys.pluginList('en'), []);
    client.setQueryData(queryKeys.pluginList(), []);

    applyStreamEvent(client, { type: 'plugins' });

    expect(isInvalidated(queryKeys.pluginList('ko'))).toBe(true);
    expect(isInvalidated(queryKeys.pluginList('en'))).toBe(true);
    expect(isInvalidated(queryKeys.pluginList())).toBe(true);
    expect(isInvalidated(queryKeys.profiles)).toBe(true);
  });

  it('ignores responses in the previous language during reload', async () => {
    const answer = Promise.withResolvers<Response>();
    const requests = stubFetch({
      'POST /api/plugins/reload?language=ko': () => answer.promise,
    });
    const en = [corePlugin({ name: "Chef's Tools" })];
    client.setQueryData(queryKeys.config, config({ language: 'ko' }));
    client.setQueryData(queryKeys.pluginList('en'), en);
    const { result } = render(() => useReloadPlugins());
    const pending = result.current.mutateAsync();
    await waitFor(() => expect(requests).toHaveLength(1));
    await act(async () => {
      client.setQueryData(queryKeys.config, config({ language: 'en' }));
      answer.resolve(json(pluginList()));
      await pending;
    });
    expect(client.getQueryData(queryKeys.pluginList('en'))).toEqual(en);
    expect(isInvalidated(queryKeys.pluginList('en'))).toBe(true);
  });

  it('keeps reloading the workflow with the newly read plugin list', async () => {
    // If the shape of nodes and triggers changes, the workflow validation
    // result also changes.
    const requests = stubFetch({
      'POST /api/plugins/reload?language=en': pluginList(),
    });
    client.setQueryData(queryKeys.config, config({ language: 'en' }));
    client.setQueryData(queryKeys.profiles, []);
    client.setQueryData(queryKeys.pluginList('en'), []);
    client.setQueryData(queryKeys.workflows.list, []);
    client.setQueryData(queryKeys.workflows.detail('pr-review'), DETAIL);
    const { result } = render(() => useReloadPlugins());

    await act(() => result.current.mutateAsync());

    expect(requests).toHaveLength(1);
    expect(client.getQueryData(queryKeys.pluginList('en'))).toEqual(
      pluginList(),
    );
    expect(isInvalidated(queryKeys.workflows.list)).toBe(true);
    expect(isInvalidated(queryKeys.workflows.detail('pr-review'))).toBe(true);
    expect(isInvalidated(queryKeys.profiles)).toBe(true);
  });
});

describe('requests plugin profile', () => {
  const saved = profileInfo({ id: 'p-9', name: 'New bot' });

  it('keeps sending the request as-is and appends the created plugin profile to the list', async () => {
    const requests = stubFetch({ 'POST /api/profiles': saved });
    client.setQueryData(queryKeys.profiles, profileList());
    const { result } = render(() => useSaveProfile());
    const request = {
      plugin: 'telegram',
      type: 'bot',
      name: 'New bot',
      values: { botToken: 'secret' },
    };

    await expect(
      act(() => result.current.mutateAsync(request)),
    ).resolves.toEqual(saved);

    expect(requests[0]?.body).toEqual(request);
    expect(client.getQueryData(queryKeys.profiles)).toEqual([
      ...profileList(),
      saved,
    ]);
  });

  it('does not create a cache entry for a list that has never been read', async () => {
    stubFetch({ 'POST /api/profiles': saved });
    const { result } = render(() => useSaveProfile());

    await act(() =>
      result.current.mutateAsync({
        plugin: 'telegram',
        type: 'bot',
        name: 'New bot',
        values: {},
      }),
    );

    expect(client.getQueryData(queryKeys.profiles)).toBeUndefined();
  });

  it('keeps rejecting with INVALID reason due to value issues', async () => {
    stubFetch({
      'POST /api/profiles': apiError('INVALID', 'botToken: required', 422),
    });
    const { result } = render(() => useSaveProfile());

    act(() =>
      result.current.mutate({
        plugin: 'telegram',
        type: 'bot',
        name: 'New bot',
        values: {},
      }),
    );

    await waitFor(() =>
      expect(result.current.error).toMatchObject({
        code: 'INVALID',
        message: 'botToken: required',
      }),
    );
  });

  it('returns profile with ID at path position in list', async () => {
    const renamed = profileInfo({ id: 'p-2', name: 'Review bot' });
    const requests = stubFetch({ 'PUT /api/profiles/p-2': renamed });
    client.setQueryData(queryKeys.profiles, profileList());
    const { result } = render(() => useSaveProfile());

    await act(() =>
      result.current.mutateAsync({
        id: 'p-2',
        name: 'Review bot',
        values: { apiUrl: 'https://api.telegram.org' },
      }),
    );

    expect(requests[0]?.body).toEqual({
      name: 'Review bot',
      values: { apiUrl: 'https://api.telegram.org' },
    });
    const [first, second, third] = profileList();
    expect(client.getQueryData(queryKeys.profiles)).toEqual([
      first,
      renamed,
      third,
    ]);
    expect(second).not.toEqual(renamed);
  });

  it('ignores stale language and theme settings if a newer event arrives before the PUT response', async () => {
    // Workflows without a selected plugin profile trigger a warning during
    // validation.
    stubFetch({ 'DELETE /api/profiles/p-1': noContent() });
    client.setQueryData(queryKeys.profiles, profileList());
    client.setQueryData(queryKeys.workflows.detail('pr-review'), DETAIL);
    const { result } = render(() => useDeleteProfile());

    await act(() => result.current.mutateAsync('p-1'));

    expect(
      client
        .getQueryData<{ id: string }[]>(queryKeys.profiles)
        ?.map((profile) => profile.id),
    ).toEqual(['p-2', 'p-3']);
    expect(isInvalidated(queryKeys.workflows.detail('pr-review'))).toBe(true);
  });
});

describe('handles other requests', () => {
  it('keeps previous language or skin even if new config event arrives before PUT response', async () => {
    const base = config({ language: 'ko', theme: 'dark' });
    const first = { ...base, language: 'en' as const };
    const last = { ...first, theme: 'cobalt' };
    const response = Promise.withResolvers<Response>();
    const sent = Promise.withResolvers<void>();
    stubFetch({
      'GET /api/config': last,
      'PUT /api/config': () => {
        sent.resolve();
        return response.promise;
      },
    });
    client.setQueryData(queryKeys.config, base);
    const read = render(useConfig);
    const write = render(useUpdateConfig);
    const saved = write.result.current.mutateAsync({ language: 'en' });
    await sent.promise;
    applyStreamEvent(client, { type: 'config', config: first });
    applyStreamEvent(client, { type: 'config', config: last });
    response.resolve(json(first));
    await act(() => saved);
    await waitFor(() => expect(read.result.current.isFetching).toBe(false));
    expect(client.getQueryData(queryKeys.config)).toEqual(last);
  });

  it('caches updated configuration', async () => {
    const requests = stubFetch({
      'PUT /api/config': config({ language: 'en' }),
    });
    const { result } = render(() => useUpdateConfig());

    await act(() => result.current.mutateAsync({ language: 'en' }));

    expect(requests[0]?.body).toEqual({ language: 'en' });
    expect(client.getQueryData(queryKeys.config)).toEqual(
      config({ language: 'en' }),
    );
  });

  it.each(['idle', 'error'] as const)(
    'preserves the completed list state (%s) when the refresh POST response arrives late',
    async (status) => {
      const answer = Promise.withResolvers<Response>();
      const requests = stubFetch({
        'POST /api/workflows/w/triggers/t4/list/refresh': () => answer.promise,
      });
      const key = queryKeys.list('w', 't4');
      const fetching: ListState = {
        status: 'fetching',
        items: [],
        taken: [],
        fetchedAt: null,
      };
      const done: ListState =
        status === 'idle'
          ? { ...fetching, status, fetchedAt: '2026-12-14T09:00:00Z' }
          : {
              ...fetching,
              status,
              error: { code: 'PLUGIN_ERROR', message: 'timeout' },
            };
      const { result } = render(() => useRefreshList());
      const pending = result.current.mutateAsync({
        workflow: 'w',
        trigger: 't4',
      });
      await waitFor(() => expect(requests).toHaveLength(1));
      await act(async () => {
        for (const list of [fetching, done])
          applyStreamEvent(client, {
            type: 'list',
            workflow: 'w',
            trigger: 't4',
            list,
          });
        answer.resolve(json(fetching));
        await pending;
      });
      expect(client.getQueryData(key)).toEqual(done);
    },
  );

  it('caches list state after fetch starts', async () => {
    const fetching: ListState = {
      status: 'fetching',
      items: [],
      fetchedAt: null,
      taken: [],
    };
    stubFetch({ 'POST /api/workflows/w/triggers/t4/list/refresh': fetching });
    const { result } = render(() => useRefreshList());

    await act(() =>
      result.current.mutateAsync({ workflow: 'w', trigger: 't4' }),
    );

    expect(client.getQueryData(queryKeys.list('w', 't4'))).toEqual(fetching);
  });

  it('caches connection status', async () => {
    const linked = { linked: true, target: '/usr/local/bin/yes-chef' };
    stubFetch({ 'POST /api/cli-link': linked });
    const { result } = render(() => useLinkCli());

    await act(() => result.current.mutateAsync());

    expect(client.getQueryData(queryKeys.cliLink)).toEqual(linked);
  });
});
