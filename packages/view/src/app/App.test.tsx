import type { QueryClient } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AppConfig, WorkflowDetail } from '@yes-chef/core/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { queryKeys } from '../api/keys';
import { createQueryClient } from '../api/query-client';
import { useStreamStatus } from '../api/stream';
import { stubEventSource, type FakeEventSource } from '../test/event-source';
import { chatRoutes, stubFetch } from '../test/fetch';
import {
  agentInfo,
  agentRun,
  chat,
  config,
  pluginList,
  profileList,
  task,
  taskDetail,
  taskEvent,
  workflowDefinition,
  workflowSummary,
} from '../test/records';
import { App } from './App';
import { useNotifications } from './notifications';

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

let client: QueryClient;
let Source: typeof FakeEventSource;

function setup(
  hash: string,
  appConfig: AppConfig = config(),
  handlers: Parameters<typeof stubFetch>[0] = {},
) {
  window.location.hash = hash;
  stubFetch({
    'GET /api/config': appConfig,
    'GET /api/health': {
      ok: true,
      name: 'yes-chef',
      version: '0.1.0',
      port: 4720,
    },
    'GET /api/update': {
      current: '0.1.0',
      latest: '0.1.0',
      available: false,
      url: null,
      checkedAt: null,
    },
    'GET /api/workflows': [workflowSummary()],
    'GET /api/tasks': [],
    'GET /api/tasks/t1/events': [],
    'GET /api/workflows/pr-review': DETAIL,
    'GET /api/tasks/t1': taskDetail({
      title: 'PR 123',
      status: 'action-required',
      reason: 'question',
    }),
    [`GET /api/plugins?language=${appConfig.language}`]: pluginList(),
    'GET /api/profiles': profileList(),
    'GET /api/plugin-market-settings': { defaults: [], custom: [] },
    'GET /api/plugins/folder': { path: '/Users/me/.yes-chef/plugins' },
    'GET /api/agents': [agentInfo()],
    ...chatRoutes([chat()]),
    ...handlers,
  });
  return render(<App client={client} />);
}

beforeEach(() => {
  client = createQueryClient();
  Source = stubEventSource();
  useStreamStatus.setState({ status: 'connecting' });
  useNotifications.setState({ items: [] });
});

describe('App: screen address', () => {
  it.each([
    ['#/', '대시보드'],
    ['#/workflows/pr-review', 'PR review'],
    ['#/workflows/pr-review/edit', '워크플로 수정'],
    ['#/settings', '설정'],
    ['#/plugins', '플러그인'],
    ['#/plugins/telegram', 'Telegram'],
    ['#/plugins/telegram/more', '대시보드'],
    ['#/chats', '워크플로 도우미'],
    ['#/chats/c-1', '워크플로 도우미'],
    ['#/chats/c-1/more', '대시보드'],
    ['#/nope', '대시보드'],
  ])('%s opens that screen', async (hash, heading) => {
    setup(hash);

    expect(
      await screen.findByRole('heading', { level: 1, name: heading }),
    ).toBeInTheDocument();
  });

  it('displays an editable arbitrary workflow name in the title of /new', async () => {
    setup('#/new');
    const heading = await screen.findByRole('heading', {
      level: 1,
      name: /새 워크플로 [A-Z0-9]{4}/,
    });
    expect(within(heading).getByTitle('워크플로 이름 변경')).toHaveTextContent(
      /워크플로 추가.*새 워크플로/,
    );
  });

  it('opens a workflow task as a full page with a return link', async () => {
    setup('#/workflows/pr-review/tasks/t1');

    await screen.findByRole('heading', {
      level: 1,
      name: 'PR 123',
    });
    expect(screen.getByRole('navigation', { name: '주 메뉴' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    const sidebar = screen.getByRole('complementary', { name: '작업 상세' });
    expect(within(sidebar).getByText('답변 필요')).toBeInTheDocument();
    expect(
      within(screen.getByRole('main')).getByRole('link', { name: 'PR review' }),
    ).toHaveAttribute('href', '#/workflows/pr-review');
    expect(
      screen.queryByRole('heading', { level: 1, name: 'PR review' }),
    ).toBeNull();
  });

  it('opens one task page from the graph and the task list, with no hidden pages', async () => {
    setup('#/workflows/pr-review', config(), {
      'GET /api/workflows/pr-review': {
        ...DETAIL,
        definition: workflowDefinition(),
      },
      'GET /api/tasks?workflow=pr-review': [
        task({ current: agentRun({ node: 'n1' }) }),
      ],
    });
    const main = within(screen.getByRole('main'));
    const node = within(await main.findByRole('list', { name: 'Review 작업' }));
    const direct = node.getByRole('link', { name: 'PR 123, 실행 중' });
    const expected = '#/workflows/pr-review/tasks/t1';
    expect(direct).toHaveAttribute('href', expected);
    await userEvent.click(direct);
    await main.findByRole('heading', { level: 1, name: 'PR 123' });
    expect(direct).not.toBeInTheDocument();
    expect(main.getByRole('link', { name: '진행 중인 작업' })).toHaveAttribute(
      'href',
      '#/workflows/pr-review/tasks',
    );
    expect(window.location.hash).toBe(expected);
    await userEvent.keyboard('{Escape}');
    const page = within(
      await main.findByRole('list', { name: '진행 중인 작업' }),
    );
    const fromList = page.getByRole('link', { name: /PR 123/ });
    expect(fromList).toHaveAttribute('href', expected);
    await userEvent.click(fromList);
    await main.findByRole('heading', { level: 1, name: 'PR 123' });
    expect(window.location.hash).toBe(expected);
    expect(fromList).not.toBeInTheDocument();
    await userEvent.click(main.getByRole('link', { name: 'PR review' }));
    await main.findByRole('list', { name: 'Review 작업' });
  });

  it('opens a finished task from search and dismisses search before returning to history', async () => {
    const record = task({
      status: 'finished',
      reason: 'done',
      title: 'Release checks',
    });
    setup('#/', config(), {
      'GET /api/tasks': [record],
      'GET /api/tasks?workflow=pr-review': [record],
      'GET /api/tasks/t1': taskDetail(record),
    });
    const main = within(await screen.findByRole('main'));
    await within(
      screen.getByRole('navigation', { name: '주 메뉴' }),
    ).findByRole('link', { name: 'PR review' });
    await userEvent.keyboard('/');
    const dialog = within(
      await screen.findByRole('dialog', { name: '워크플로와 작업 검색' }),
    );
    await userEvent.type(dialog.getByRole('searchbox'), 'Release checks');
    await userEvent.keyboard('{Enter}');
    await main.findByRole('heading', { name: record.title, level: 1 });
    expect(window.location.hash).toBe('#/workflows/pr-review/history/t1');
    expect(main.getByRole('link', { name: '히스토리' })).toHaveAttribute(
      'href',
      '#/workflows/pr-review/history',
    );
    await userEvent.keyboard('/');
    await screen.findByRole('dialog', { name: '워크플로와 작업 검색' });
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.hash).toBe('#/workflows/pr-review/history/t1');
    await userEvent.keyboard('{Escape}');
    const rows = within(await main.findByRole('list', { name: '히스토리' }));
    expect(rows.getByRole('link', { name: /Release checks/ })).toHaveAttribute(
      'href',
      '#/workflows/pr-review/history/t1',
    );
    expect(window.location.hash).toBe('#/workflows/pr-review/history');
  });

  it('keeps recovery controls in the sidebar and locks the completed conversation', async () => {
    const run = agentRun({ done: true, model: 'opus', session: 's1' });
    const detail = taskDetail({
      status: 'action-required',
      reason: 'review',
      current: run,
      input: 'Review the patch',
    });
    setup('#/workflows/pr-review/tasks/t1', config({ language: 'en' }), {
      'GET /api/tasks/t1': {
        ...detail,
        runs: [
          {
            ...run,
            status: 'done',
            result: 'Ready',
            endedAt: '2026-12-11T00:00:10.000Z',
          },
        ],
      },
      'GET /api/tasks/t1/events': [
        taskEvent(
          1,
          { kind: 'node-start', type: 'agent', name: 'Review' },
          { run: 'r1', node: 'n1' },
        ),
        ...Array.from({ length: 6 }, (_, i) =>
          taskEvent(
            2 + i,
            { kind: 'user', text: 'Comment ' + i },
            { run: 'r1', node: 'n1' },
          ),
        ),
      ],
    });
    const sidebar = within(
      await screen.findByRole('complementary', { name: 'Task details' }),
    );
    const actions = sidebar.getByRole('group', { name: 'Task controls' });
    expect(
      within(actions)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Proceed', 'Rerun node', 'Close task']);
    expect(sidebar.queryByText('Review the patch')).toBeNull();
    expect(sidebar.getByText('Task started')).toBeVisible();
    await userEvent.click(
      sidebar.getByRole('button', { name: 'Task summary' }),
    );
    expect(sidebar.queryByText('Task started')).toBeNull();
    expect(sidebar.getByRole('heading', { name: 'PR 123' })).toBeVisible();
    expect(
      await within(screen.getByRole('log')).findByText('Comment 5'),
    ).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
    await userEvent.click(
      sidebar.getByRole('button', { name: /^Task request/ }),
    );
    expect(
      within(screen.getByRole('log')).getByText('Review the patch'),
    ).toBeVisible();
    expect(actions).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Back to current step' }),
    );
    expect(screen.queryByRole('textbox')).toBeNull();
    await userEvent.click(sidebar.getByRole('button', { name: 'Rerun node' }));
    expect(screen.getByRole('dialog')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.hash).toBe('#/workflows/pr-review/tasks/t1');
  });

  it('preserves an active message draft while reading past steps', async () => {
    setup('#/workflows/pr-review/tasks/t1', config({ language: 'en' }), {
      'GET /api/tasks/t1': taskDetail({
        current: agentRun(),
        input: 'Review the patch',
      }),
      'GET /api/tasks/t1/events': [
        taskEvent(
          1,
          { kind: 'node-start', type: 'agent', name: 'Review' },
          { run: 'r1', node: 'n1' },
        ),
      ],
    });
    const field = await screen.findByRole('textbox');
    await userEvent.type(field, 'Check the tests');
    await userEvent.click(
      screen.getByRole('button', { name: /^Task request/ }),
    );
    expect(screen.queryByRole('textbox')).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Back to current step' }),
    );
    expect(screen.getByRole('textbox')).toHaveValue('Check the tests');
  });

  it('opens dashboard tasks at the same route as the workflow task list', async () => {
    const record = task({
      title: 'Review 42',
      status: 'action-required',
      reason: 'question',
    });
    setup('#/', config(), {
      'GET /api/tasks': [record],
      'GET /api/tasks/t1': taskDetail(record),
    });
    const main = within(screen.getByRole('main'));
    const link = await main.findByRole('link', { name: /Review 42/ });
    expect(link).toHaveAttribute('href', '#/workflows/pr-review/tasks/t1');
    await userEvent.click(link);
    await main.findByRole('heading', { level: 1, name: 'Review 42' });
    expect(main.getByRole('link', { name: '진행 중인 작업' })).toHaveAttribute(
      'href',
      '#/workflows/pr-review/tasks',
    );
  });

  it('suppresses the native context menu without blocking text editing in a search dialog', async () => {
    setup('#/');
    const title = await screen.findByRole('heading', {
      level: 1,
      name: '대시보드',
    });
    expect(fireEvent.contextMenu(title)).toBe(false);
    await userEvent.keyboard('/');
    const field = await screen.findByRole('searchbox');
    expect(fireEvent.contextMenu(field)).toBe(false);
    await userEvent.type(field, 'review{Control>}a{/Control}PR');
    expect(field).toHaveValue('PR');
  });

  it('clicks a row in the plugin list to go to details and returns to the list via the back link', async () => {
    setup('#/plugins');

    await userEvent.click(
      await screen.findByRole('link', { name: /^Telegram/ }),
    );

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Telegram' }),
    ).toBeInTheDocument();
    expect(window.location.hash).toBe('#/plugins/telegram');

    await userEvent.click(
      screen.getByRole('link', { name: '플러그인 목록으로' }),
    );

    expect(
      await screen.findByRole('heading', { level: 1, name: '플러그인' }),
    ).toBeInTheDocument();
    expect(window.location.hash).toBe('#/plugins');
  });

  it('returns to the workflow via its breadcrumb', async () => {
    setup('#/workflows/pr-review/tasks/t1');
    await screen.findByRole('heading', { level: 1, name: 'PR 123' });
    await userEvent.click(
      within(screen.getByRole('main')).getByRole('link', { name: 'PR review' }),
    );

    await waitFor(() =>
      expect(window.location.hash).toBe('#/workflows/pr-review'),
    );
    await screen.findByRole('heading', { level: 1, name: 'PR review' });
  });
});

describe('App: template', () => {
  const nav = () => screen.getByRole('navigation', { name: '주 메뉴' });
  const currentLinks = () =>
    within(nav())
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page')
      .map((link) => link.getAttribute('href'));

  it('navigates to dashboard, workflow, settings, and plugins in the sidebar and displays the current screen', async () => {
    setup('#/');

    expect(
      within(nav()).getByRole('link', { name: '대시보드' }),
    ).toHaveAttribute('aria-current', 'page');
    await userEvent.click(within(nav()).getByRole('link', { name: '설정' }));

    expect(
      await screen.findByRole('heading', { level: 1, name: '설정' }),
    ).toBeInTheDocument();
    expect(currentLinks()).toEqual(['#/settings']);

    await userEvent.click(
      await within(nav()).findByRole('link', { name: 'PR review' }),
    );

    expect(
      await screen.findByRole('heading', { level: 1, name: 'PR review' }),
    ).toBeInTheDocument();
    expect(currentLinks()).toEqual(['#/workflows/pr-review']);
  });

  it('orders the sidebar links below the search button', async () => {
    setup('#/');
    await within(nav()).findByRole('link', { name: 'PR review' });

    expect(
      within(nav()).getByRole('button', { name: '워크플로와 작업 검색' }),
    ).toBeInTheDocument();
    expect(
      within(nav())
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      '#/chats',
      '#/',
      '#/new',
      '#/workflows/pr-review',
      '#/settings',
      '#/plugins',
    ]);
  });

  it.each([
    ['#/', ['#/']],
    ['#/workflows/pr-review', ['#/workflows/pr-review']],
    ['#/workflows/pr-review/tasks/t1', ['#/workflows/pr-review/tasks/t1']],
    ['#/workflows/pr-review/edit', ['#/workflows/pr-review']],
    ['#/settings', ['#/settings']],
    ['#/plugins', ['#/plugins']],
    ['#/plugins/telegram', ['#/plugins']],
    ['#/chats', ['#/chats']],
    ['#/chats/c-1', ['#/chats']],
    ['#/new', []],
  ])(
    'shows only the %j row in %s as the current screen',
    async (hash, expected) => {
      setup(hash, config(), {
        'GET /api/tasks': [
          task({ status: 'action-required', reason: 'question' }),
        ],
      });
      await within(nav()).findByRole('link', {
        name: 'PR review',
      });
      await waitFor(() => expect(currentLinks()).toEqual(expected));
    },
  );

  it('displays in app language settings', async () => {
    setup('#/', config({ language: 'en' }));

    expect(
      await screen.findByRole('navigation', { name: 'Main' }),
    ).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
  });

  it('connects to a stream and shows the connection status', async () => {
    setup('#/');

    expect(Source.last.url).toBe('/api/stream');
    act(() => Source.last.open());

    expect(screen.getByRole('status', { name: /연결됨/ })).toBeInTheDocument();
  });

  it('displays an alert received from a stream and opens the corresponding task conversation when clicked', async () => {
    setup('#/');
    act(() => Source.last.open());

    act(() =>
      Source.last.send({
        type: 'notification',
        notification: {
          kind: 'question',
          task: 'PR 123',
          workflowName: 'PR',
          node: 'Review',
          taskId: 't1',
          workflow: 'pr-review',
        },
      }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: /답변을 기다립니다/ }),
    );

    expect(
      await screen.findByRole('heading', { level: 1, name: 'PR 123' }),
    ).toBeInTheDocument();
  });

  it('keeps assistant conversation notification hidden when the conversation is open, shows it only when clicked from another screen', async () => {
    const done = {
      kind: 'done' as const,
      chat: 'PR review setup',
      chatId: 'c-1',
    };
    setup('#/chats/c-1');
    act(() => Source.last.open());
    await screen.findByRole('heading', { level: 2, name: 'PR review setup' });

    act(() => Source.last.send({ type: 'notification', notification: done }));

    expect(
      screen.queryByRole('button', { name: /답변을 마쳤습니다/ }),
    ).not.toBeInTheDocument();

    await userEvent.click(within(nav()).getByRole('link', { name: '설정' }));
    await screen.findByRole('heading', { level: 1, name: '설정' });
    act(() => Source.last.send({ type: 'notification', notification: done }));
    await userEvent.click(
      screen.getByRole('button', { name: /답변을 마쳤습니다/ }),
    );

    await waitFor(() => expect(window.location.hash).toBe('#/chats/c-1'));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'PR review setup' }),
    ).toBeInTheDocument();
  });

  it('keeps current editing workflow intact when switching theme in sidebar', async () => {
    setup('#/new', config(), { 'PUT /api/config': config({ theme: 'light' }) });
    await userEvent.click(await screen.findByTitle('워크플로 이름 변경'));
    await userEvent.keyboard('테스트{Enter}');
    const name = screen.getByTitle('워크플로 이름 변경');
    await userEvent.click(
      screen.getByRole('button', { name: '화이트 테마로 전환' }),
    );
    await waitFor(() =>
      expect(document.documentElement.dataset.scheme).toBe('light'),
    );
    expect(screen.getByTitle('워크플로 이름 변경')).toBe(name);
    expect(name).toHaveTextContent('테스트');
  });

  it('reflects saved theme and stream changes across the document and marks unknown IDs as dark', async () => {
    setup('#/', config({ theme: 'light' }));
    const root = document.documentElement;
    await waitFor(() => expect(root.dataset.theme).toBe('light'));
    expect(root.dataset.scheme).toBe('light');
    act(() =>
      Source.last.send({
        type: 'config',
        config: config({ theme: 'retired' }),
      }),
    );
    await waitFor(() => expect(root.dataset.theme).toBe('dark'));
    expect(root.dataset.scheme).toBe('dark');
  });

  it('changes language when stream setting is updated', async () => {
    setup('#/');
    await screen.findByRole('navigation', { name: '주 메뉴' });
    act(() => Source.last.open());

    act(() =>
      Source.last.send({ type: 'config', config: config({ language: 'en' }) }),
    );

    expect(client.getQueryData(queryKeys.config)).toEqual(
      config({ language: 'en' }),
    );
    expect(
      await screen.findByRole('navigation', { name: 'Main' }),
    ).toBeInTheDocument();
  });

  it('closes stream when app is minimized', () => {
    const { unmount } = setup('#/');

    unmount();

    expect(Source.last.closed).toBe(true);
  });
});

describe('App: deletes workflow', () => {
  it('removes workflow task from the sidebar without refresh when workflow is deleted from another window', async () => {
    let deleted = false;
    setup('#/', config(), {
      'GET /api/workflows': () => (deleted ? [] : [workflowSummary()]),
      'GET /api/tasks': () =>
        deleted
          ? []
          : [
              task({
                title: 'Fix payment retry',
                status: 'action-required',
                reason: 'question',
              }),
            ],
    });
    act(() => Source.last.open());
    const nav = await screen.findByRole('navigation', { name: '주 메뉴' });
    await within(nav).findByText('Fix payment retry');

    // The workflow engine only notifies about the deletion of workflows, not individual task deletions.
    deleted = true;
    act(() => Source.last.send({ type: 'workflows' }));

    await waitFor(() =>
      expect(screen.queryByText('Fix payment retry')).not.toBeInTheDocument(),
    );
  });
});
