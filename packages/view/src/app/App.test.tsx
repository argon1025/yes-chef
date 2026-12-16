import type { QueryClient } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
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

  it('shows the task conversation under workflow details when ?task= is present', async () => {
    setup('#/workflows/pr-review?task=t1');

    const dialog = await screen.findByRole('dialog', { name: 'PR 123' });
    expect(
      within(dialog).getByText('사용자 응답 대기 · 질문'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 1,
        hidden: true,
        name: 'PR review',
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 1, name: 'PR review' }),
    ).toBeNull();
  });

  it('maintains the same workflow when opening and closing a conversation inside a node', async () => {
    setup('#/workflows/pr-review', config(), {
      'GET /api/workflows/pr-review': {
        ...DETAIL,
        definition: workflowDefinition(),
      },
      'GET /api/tasks?workflow=pr-review': [
        task({ current: agentRun({ node: 'n1' }) }),
      ],
    });
    const list = within(
      await screen.findByRole('list', { name: 'Review 작업' }),
    );
    await userEvent.click(list.getByRole('link', { name: 'PR 123, 실행 중' }));
    expect(
      await screen.findByRole('dialog', { name: 'PR 123' }),
    ).toBeInTheDocument();
    expect(window.location.hash).toBe('#/workflows/pr-review?task=t1');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.hash).toBe('#/workflows/pr-review');
    expect(list.getByRole('link')).toHaveFocus();
    const expand = screen.getByRole('button', { name: '그래프 크게 보기' });
    await userEvent.click(expand);
    const expanded = within(
      await screen.findByRole('list', { name: 'Review 작업' }),
    );
    await userEvent.click(expanded.getByRole('link'));
    expect(
      await screen.findByRole('dialog', { name: 'PR 123' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(expand).toHaveAttribute('aria-pressed', 'true');
    expect(expanded.getByRole('link')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(expand).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows the task conversation on the dashboard when ?task= is present and returns to the dashboard when closed', async () => {
    setup('#/?task=t1');

    const dialog = await screen.findByRole('dialog', { name: 'PR 123' });
    expect(
      within(dialog).getByText('사용자 응답 대기 · 질문'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, hidden: true, name: '대시보드' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 1, name: '대시보드' }),
    ).toBeNull();

    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(window.location.hash).toBe('#/'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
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

  it('closes a task conversation and returns to the workflow details', async () => {
    setup('#/workflows/pr-review?task=t1');
    await screen.findByRole('dialog');

    await userEvent.keyboard('{Escape}');

    await waitFor(() =>
      expect(window.location.hash).toBe('#/workflows/pr-review'),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('App: template', () => {
  const nav = (hidden = false) =>
    hidden
      ? screen.getByLabelText('주 메뉴', { selector: 'nav' })
      : screen.getByRole('navigation', { name: '주 메뉴' });
  const currentLinks = (hidden = false) =>
    within(nav(hidden))
      .getAllByRole('link', { hidden })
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

  it('arranges search, workflow assistant, dashboard, workflow, and settings and plugins at the bottom in the sidebar without icons', async () => {
    setup('#/');
    await within(nav()).findByRole('link', { name: 'PR review' });

    expect(
      within(nav()).getByRole('searchbox', { name: '워크플로와 작업 검색' }),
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
    ['#/?task=t1', ['#/']],
    ['#/workflows/pr-review', ['#/workflows/pr-review']],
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
      setup(hash);
      const hidden = hash.includes('?task=');
      if (hidden) {
        expect(
          screen.queryByRole('navigation', { name: '주 메뉴' }),
        ).toBeNull();
        expect(nav(true)).toHaveAttribute('aria-hidden', 'true');
      }
      await within(nav(hidden)).findByRole('link', {
        name: 'PR review',
        hidden,
      });
      expect(currentLinks(hidden)).toEqual(expected);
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
      await screen.findByRole('dialog', { name: 'PR 123' }),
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
  it('removes workflow task from sidebar and overall view without refresh when workflow is deleted from another window', async () => {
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
    const main = screen.getByRole('main');
    await within(main).findByText('Fix payment retry');

    // The workflow engine only notifies about the deletion of workflows, not individual task deletions.
    deleted = true;
    act(() => Source.last.send({ type: 'workflows' }));

    await waitFor(() =>
      expect(screen.queryByText('Fix payment retry')).not.toBeInTheDocument(),
    );
  });
});
