import type { QueryClient } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TaskRecord, WorkflowGroup } from '@yes-chef/core/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '../../api';
import { applyStreamEvent } from '../../api/sync';
import { json, stubFetch, type FakeRequest } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  chat,
  config,
  pollingRun,
  task,
  workflowSummary,
} from '../../test/records';
import { Sidebar } from './Sidebar';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
});

type Reply = unknown[] | (() => unknown);

const DEV = workflowSummary({ id: 'dev', name: 'Development' });
const REVIEW = workflowSummary({ id: 'pr-review', name: 'PR review' });
const QA = workflowSummary({ id: 'qa', name: '테스트' });

const at = (minute: number) =>
  `2026-12-11T00:${String(minute).padStart(2, '0')}:00.000Z`;

function setup({
  workflows = [DEV, REVIEW, QA],
  tasks = [],
  chats = [],
  hash = '#/',
  groups = [],
  failure = false,
}: {
  workflows?: Reply;
  tasks?: Reply;
  chats?: Reply;
  hash?: string;
  groups?: WorkflowGroup[];
  failure?: boolean;
} = {}) {
  window.location.hash = hash;
  const requests = stubFetch({
    'GET /api/config': config({ workflowGroups: groups }),
    'PUT /api/config': ({ body }: FakeRequest) =>
      failure
        ? json(
            {
              error: {
                code: 'INTERNAL',
                reason: 'TEST_ERROR',
                message: 'Disk error',
              },
            },
            500,
          )
        : config(body as { workflowGroups: WorkflowGroup[] }),
    'GET /api/workflows': workflows,
    'GET /api/tasks': tasks,
    'GET /api/chats': chats,
    'GET /api/update': {
      current: '0.1.0',
      latest: '0.1.0',
      available: false,
      url: null,
      checkedAt: null,
    },
  });
  renderWithClient(<Sidebar />, client);
  return requests;
}

const nav = () => screen.getByRole('navigation', { name: '주 메뉴' });
const workflowList = () => screen.findByRole('list', { name: '워크플로' });
const attentionList = (name: string) =>
  screen.findByRole('list', { name: `${name}에서 확인이 필요한 작업` });
const searchbox = () =>
  screen.getByRole('searchbox', { name: '워크플로와 작업 검색' });

/** The URL currently displayed on the screen */
const currentLinks = () =>
  within(nav())
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.getAttribute('href'));

describe('Sidebar: task list', () => {
  it('List and search display icons only without boxes and unassigned colors are gray', async () => {
    setup({
      workflows: [
        DEV,
        { ...QA, icon: { name: 'bug', color: 'violet' } },
        { ...REVIEW, icon: { name: 'future-icon', color: 'future-color' } },
      ],
    });
    const icon = async (name: string) =>
      (await screen.findByRole('link', { name })).querySelector(':scope > svg');
    expect(await icon('Development')).toHaveAttribute('data-tone', 'grey');
    expect(await icon('PR review')).toHaveAttribute('data-tone', 'grey');
    expect(await icon('테스트')).toHaveAttribute('data-tone', 'violet');
    await userEvent.type(searchbox(), '테스트');
    expect(await icon('테스트')).toHaveAttribute('data-tone', 'violet');
  });

  it('Previously saved workflows with blank names are displayed by ID and searched by ID', async () => {
    setup({ workflows: [{ id: 'old-flow', name: '   ' }] });
    expect(
      await screen.findByRole('link', { name: 'old-flow' }),
    ).toHaveAttribute('href', '#/workflows/old-flow');
    await userEvent.type(searchbox(), 'old-flow');
    expect(screen.getByRole('link', { name: 'old-flow' })).toHaveAttribute(
      'href',
      '#/workflows/old-flow',
    );
  });

  it('Shows workflows in alphabetical order and navigates to details when clicked', async () => {
    setup();

    const items = within(await workflowList()).getAllByRole('link');
    expect(items.map((link) => link.textContent)).toEqual([
      'Development',
      'PR review',
      '테스트',
    ]);

    await userEvent.click(screen.getByRole('link', { name: 'Development' }));

    expect(window.location.hash).toBe('#/workflows/dev');
  });

  it('includes polling plugins in active counts and hides zero counts', async () => {
    setup({
      tasks: [
        task({ id: 'a', workflow: 'dev', status: 'running' }),
        task({ id: 'b', workflow: 'dev', status: 'queued' }),
        task({
          id: 'w',
          workflow: 'dev',
          status: 'running',
          current: pollingRun(),
        }),
        task({ id: 'c', workflow: 'pr-review', status: 'running' }),
        task({ id: 'd', workflow: 'dev', status: 'finished', reason: 'done' }),
        task({
          id: 'e',
          workflow: 'qa',
          status: 'action-required',
          reason: 'question',
        }),
      ],
    });

    const dev = await screen.findByRole('link', {
      name: 'Development, 진행 중 3',
    });
    expect(dev).toHaveTextContent('3');
    expect(
      screen.getByRole('link', { name: 'PR review, 진행 중 1' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '테스트' })).toHaveTextContent(
      /^테스트$/,
    );
    const home = screen.getByRole('link', { name: '대시보드, 진행 중 4' });
    expect(home).toHaveAttribute('href', '#/');
    expect(home).toHaveTextContent('4');
  });

  it('Shows tasks requiring confirmation below the workflow line with a status icon, title, and reason name in a single line', async () => {
    setup({
      tasks: [
        task({
          id: 't1',
          workflow: 'dev',
          title: 'PAY-15',
          status: 'action-required',
          reason: 'question',
        }),
        task({
          id: 't2',
          workflow: 'dev',
          title: 'PAY-9',
          status: 'action-required',
          reason: 'review',
        }),
        task({ id: 't3', workflow: 'dev', title: 'PAY-3', status: 'running' }),
        task({
          id: 't4',
          workflow: 'dev',
          title: 'PAY-1',
          status: 'finished',
          reason: 'done',
        }),
      ],
    });

    const rows = within(await attentionList('Development')).getAllByRole(
      'link',
    );

    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
      'PAY-15, 사용자 응답 대기 · 질문',
      'PAY-9, 사용자 응답 대기 · 완료 확인',
    ]);
    expect(rows[0]).toHaveTextContent(/^PAY-15질문$/);
    expect(rows[1]).toHaveTextContent(/^PAY-9완료 확인$/);
    expect(rows[0]).toHaveAttribute('data-tone', 'amber');
    expect(rows[1]).toHaveAttribute('data-tone', 'amber');
    expect(rows[0]!.querySelector('.w-dot')).not.toBeNull();
    expect(
      screen.queryByRole('list', {
        name: 'PR review에서 확인이 필요한 작업',
      }),
    ).not.toBeInTheDocument();
  });

  it('Trims long interruption reasons to one line and includes the full reason in accessibility text and tooltip', async () => {
    setup({
      tasks: [
        task({
          workflow: 'dev',
          title: 'Deploy check',
          status: 'stopped',
          reason: 'interrupted',
          error: {
            code: 'INTERRUPTED_BY_EXIT',
            message: 'The task paused when the app closed.',
          },
        }),
      ],
    });
    const item = await screen.findByRole('link', {
      name: 'Deploy check, 일시정지',
    });
    expect(item).toHaveTextContent(/^Deploy check일시정지$/);
    expect(item).toHaveAttribute(
      'title',
      'Deploy check\n일시정지\n앱이 종료되어 작업이 일시정지됐습니다.',
    );
  });

  it('returns a task conversation view when a task with confirmation is clicked', async () => {
    setup({
      tasks: [
        task({
          id: 't1',
          workflow: 'dev',
          title: 'PAY-15',
          status: 'action-required',
          reason: 'question',
        }),
      ],
    });

    await userEvent.click(
      await screen.findByRole('link', {
        name: 'PAY-15, 사용자 응답 대기 · 질문',
      }),
    );

    expect(window.location.hash).toBe('#/workflows/dev?task=t1');
  });

  it('keeps three most recently changed tasks in the list and shows the rest as N+', async () => {
    setup({
      tasks: [
        task({
          id: 'a',
          workflow: 'dev',
          title: 'A',
          status: 'action-required',
          reason: 'question',
          updatedAt: at(1),
        }),
        task({
          id: 'b',
          workflow: 'dev',
          title: 'B',
          status: 'action-required',
          reason: 'approval',
          updatedAt: at(5),
        }),
        task({
          id: 'c',
          workflow: 'dev',
          title: 'C',
          status: 'stopped',
          reason: 'error',
          updatedAt: at(3),
        }),
        task({
          id: 'd',
          workflow: 'dev',
          title: 'D',
          status: 'stopped',
          reason: 'undeclared',
          updatedAt: at(4),
        }),
        task({
          id: 'e',
          workflow: 'dev',
          title: 'E',
          status: 'stopped',
          reason: 'interrupted',
          updatedAt: at(2),
        }),
      ],
    });

    const rows = within(await attentionList('Development')).getAllByRole(
      'link',
    );

    expect(rows.map((row) => row.getAttribute('href'))).toEqual([
      '#/workflows/dev?task=b',
      '#/workflows/dev?task=d',
      '#/workflows/dev?task=c',
      '#/workflows/dev',
    ]);
    expect(rows[3]).toHaveTextContent('외 2개');
    expect(rows[3]).toHaveAccessibleName('Development 상세에서 2개 더 보기');
  });

  it('shows a warning for workflows that failed to read the definition file and opens details on click', async () => {
    setup({
      workflows: [
        workflowSummary({
          id: 'broken',
          name: 'broken',
          error: {
            code: 'WORKFLOW_UNREADABLE',
            message:
              'The workflow definition could not be read: broken (Could not read JSON)',
            params: { workflow: 'broken', detail: 'Could not read JSON' },
          },
          file: '/data/yes-chef/workflows/broken/workflow.json',
          triggers: [],
        }),
      ],
    });

    const row = await screen.findByRole('link', {
      name: 'broken, 정의 파일을 읽지 못함',
    });

    expect(row).toHaveAttribute('href', '#/workflows/broken');
    expect(row).toHaveAttribute(
      'title',
      '“broken” 워크플로를 읽을 수 없습니다. (Could not read JSON)',
    );
    expect(row.querySelector('svg.text-w-red')).not.toBeNull();
  });

  it('navigates to the workflow addition screen when the sidebar + is clicked', async () => {
    setup();
    await workflowList();

    expect(screen.getByRole('link', { name: '워크플로 추가' })).toHaveAttribute(
      'href',
      '#/new',
    );
  });

  it('updates the task row and count immediately when workflow status changes', async () => {
    setup({ tasks: [] });
    await workflowList();
    const send = (record: TaskRecord) =>
      act(() => applyStreamEvent(client, { type: 'task', task: record }));

    send(
      task({
        id: 't1',
        workflow: 'dev',
        title: 'PAY-15',
        status: 'action-required',
        reason: 'question',
        updatedAt: at(1),
      }),
    );
    expect(
      await screen.findByRole('link', {
        name: 'PAY-15, 사용자 응답 대기 · 질문',
      }),
    ).toBeInTheDocument();

    send(
      task({
        id: 't1',
        workflow: 'dev',
        title: 'PAY-15',
        status: 'running',
        updatedAt: at(2),
      }),
    );
    expect(
      await screen.findByRole('link', { name: 'Development, 진행 중 1' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /^PAY-15/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: '대시보드, 진행 중 1' }),
    ).toBeInTheDocument();

    send(
      task({
        id: 't1',
        workflow: 'dev',
        title: 'PAY-15',
        status: 'finished',
        reason: 'done',
        updatedAt: at(3),
      }),
    );
    expect(
      await screen.findByRole('link', { name: 'Development' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '대시보드' })).toBeInTheDocument();
  });
});

describe('displays workflow assistant in the sidebar', () => {
  it('opens a new conversation when the workflow assistant is clicked below the search on the dashboard', async () => {
    setup();
    await workflowList();

    const links = within(nav())
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(links.slice(0, 2)).toEqual(['#/chats', '#/']);

    await userEvent.click(
      screen.getByRole('link', { name: '워크플로 도우미' }),
    );

    expect(window.location.hash).toBe('#/chats');
  });

  it('returns the count of conversations in response or approval pending state, and shows user response waiting color if any approval pending', async () => {
    setup({
      chats: [
        chat({ id: 'a', status: 'running' }),
        chat({ id: 'b', status: 'approval' }),
        chat({ id: 'c' }),
      ],
    });

    const row = await screen.findByRole('link', {
      name: '워크플로 도우미, 응답 중이거나 승인 대기 중인 대화 2개',
    });
    expect(row).toHaveTextContent('2');
    expect(row.querySelector('.w-dot')).toHaveAttribute('data-tone', 'amber');
  });

  it('shows progress color if only responding conversations exist, otherwise shows no count if all are pending', async () => {
    setup({ chats: [chat({ id: 'a', status: 'running' }), chat({ id: 'b' })] });

    const row = await screen.findByRole('link', {
      name: '워크플로 도우미, 응답 중이거나 승인 대기 중인 대화 1개',
    });
    expect(row.querySelector('.w-dot')).toHaveAttribute('data-tone', 'blue');

    act(() =>
      applyStreamEvent(client, {
        type: 'chat',
        chat: chat({
          id: 'a',
          status: 'idle',
          updatedAt: '2026-12-11T00:00:09.000Z',
        }),
      }),
    );

    const idle = await screen.findByRole('link', { name: '워크플로 도우미' });
    expect(idle.querySelector('.w-side-count')).toBeNull();
  });

  it('search finds only workflows and tasks, not assistant conversations', async () => {
    setup({ chats: [chat({ title: 'Review assistant chat' })] });
    await workflowList();

    await userEvent.type(searchbox(), '도우미 대화');

    expect(await screen.findByText('검색 결과가 없습니다')).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /Review assistant chat/ }),
    ).not.toBeInTheDocument();
  });
});

describe('Sidebar: current location', () => {
  it.each([
    ['#/', ['#/']],
    ['#/?task=t1', ['#/']],
    ['#/workflows/dev', ['#/workflows/dev']],
    ['#/workflows/dev?task=t1', ['#/workflows/dev']],
    ['#/workflows/dev/edit', ['#/workflows/dev']],
    ['#/settings', ['#/settings']],
    ['#/plugins', ['#/plugins']],
    ['#/plugins/telegram', ['#/plugins']],
    ['#/chats', ['#/chats']],
    ['#/chats/c-1', ['#/chats']],
    ['#/new', []],
  ])('%s displays %j line on current screen', async (hash, expected) => {
    setup({ hash });
    await workflowList();

    expect(currentLinks()).toEqual(expected);
  });

  it('updates display when address changes', async () => {
    setup({ hash: '#/' });
    await workflowList();

    await userEvent.click(screen.getByRole('link', { name: 'PR review' }));

    await waitFor(() =>
      expect(currentLinks()).toEqual(['#/workflows/pr-review']),
    );
  });
});

describe('Sidebar: status', () => {
  it('shows placeholder in list area while loading workflow', () => {
    setup({ workflows: () => new Promise(() => {}) });

    expect(
      within(nav()).getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
  });

  it('shows reason for failed workflow load and allows retry', async () => {
    let fail = true;
    const requests = setup({
      workflows: () =>
        fail
          ? json(
              {
                error: {
                  code: 'INTERNAL',
                  reason: 'TEST_ERROR',
                  message: 'Could not read directory',
                },
              },
              500,
            )
          : [DEV],
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('워크플로를 불러오지 못했습니다');
    expect(alert).toHaveTextContent('Could not read directory');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));

    expect(
      await screen.findByRole('link', { name: 'Development' }),
    ).toBeInTheDocument();
    expect(
      requests.filter((request) => request.url === '/api/workflows'),
    ).toHaveLength(2);
  });

  it('shows "not found" and displays path to add new workflow', async () => {
    setup({ workflows: [] });

    expect(await screen.findByText('워크플로가 없습니다')).toBeInTheDocument();
    // Unified with the + button in section headers
    const adds = screen.getAllByRole('link', { name: '워크플로 추가' });
    expect(adds).toHaveLength(1);
    for (const add of adds) expect(add).toHaveAttribute('href', '#/new');
  });

  it('keeps workflow list visible even when workflow loading fails, showing only count and no workflow items', async () => {
    setup({
      tasks: () =>
        json(
          {
            error: {
              code: 'INTERNAL',
              reason: 'TEST_ERROR',
              message: 'Task folder error',
            },
          },
          500,
        ),
    });

    const items = within(await workflowList()).getAllByRole('link');

    expect(items.map((link) => link.getAttribute('aria-label'))).toEqual([
      'Development',
      'PR review',
      '테스트',
    ]);
    expect(screen.getByRole('link', { name: '대시보드' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('Sidebar: search', () => {
  const searchTasks: TaskRecord[] = [
    task({
      id: 'p1',
      workflow: 'dev',
      title: 'PAY-1 Payment',
      status: 'finished',
      reason: 'done',
      updatedAt: at(1),
    }),
    task({
      id: 'p2',
      workflow: 'dev',
      title: 'pay-2 Refund',
      status: 'action-required',
      reason: 'question',
      updatedAt: at(3),
    }),
    task({
      id: 'r1',
      workflow: 'pr-review',
      title: 'PR 123',
      status: 'running',
      updatedAt: at(2),
    }),
  ];

  it('returns matching workflow when text is entered, navigates to that workflow on click', async () => {
    setup({ tasks: searchTasks });
    await workflowList();

    await userEvent.type(searchbox(), 'Review');

    const found = screen.getByRole('list', { name: '워크플로' });
    expect(
      within(found)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['#/workflows/pr-review']);
    // The original list and full view switch to result view
    expect(
      screen.queryByRole('link', { name: 'Development' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: '대시보드' }),
    ).not.toBeInTheDocument();

    await userEvent.click(
      within(found).getByRole('link', { name: 'PR review' }),
    );
    expect(window.location.hash).toBe('#/workflows/pr-review');
  });

  it('shows workflows in order of most recent update, including status and workflow name', async () => {
    setup({ tasks: searchTasks });
    await workflowList();

    await userEvent.type(searchbox(), '  PAY ');

    const found = screen.getByRole('list', { name: '작업' });
    const rows = within(found).getAllByRole('link');
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
      'pay-2 Refund, 사용자 응답 대기 · 질문, Development',
      'PAY-1 Payment, 종료 · 완료, Development',
    ]);
    expect(rows[0]).toHaveTextContent('pay-2 RefundDevelopment');
    expect(rows[1]).toHaveAttribute('data-tone', 'green');
    expect(
      screen.queryByRole('list', { name: '워크플로' }),
    ).not.toBeInTheDocument();
  });

  it('navigates to workflow conversation URL when a workflow is clicked, preserves search term', async () => {
    setup({ tasks: searchTasks });
    await workflowList();
    await userEvent.type(searchbox(), 'PR 1');

    await userEvent.click(
      screen.getByRole('link', { name: 'PR 123, 실행 중, PR review' }),
    );

    expect(window.location.hash).toBe('#/workflows/pr-review?task=r1');
    expect(searchbox()).toHaveValue('PR 1');
    expect(
      screen.getByRole('link', { name: 'PR 123, 실행 중, PR review' }),
    ).toBeInTheDocument();
  });

  it('displays up to 20 most recently updated workflows, shows count for remaining', async () => {
    setup({
      tasks: Array.from({ length: 23 }, (_, index) =>
        task({
          id: `t${index}`,
          title: `Task ${index}`,
          status: 'finished',
          reason: 'done',
          updatedAt: at(index),
        }),
      ),
    });
    await workflowList();

    await userEvent.type(searchbox(), 'Task');

    const rows = within(
      screen.getByRole('list', { name: '작업' }),
    ).getAllByRole('link');
    expect(rows).toHaveLength(20);
    expect(rows[0]).toHaveAttribute('href', '#/workflows/pr-review?task=t22');
    expect(screen.getByText('외 3개')).toBeInTheDocument();
  });

  it('does not confirm empty search results before workflow request completes', async () => {
    const response = Promise.withResolvers<Response>();
    setup({ workflows: () => response.promise });
    await userEvent.type(searchbox(), 'Development');
    expect(screen.queryByText('검색 결과가 없습니다')).not.toBeInTheDocument();
    expect(
      within(nav()).getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
    response.resolve(json([DEV]));
    expect(
      await screen.findByRole('link', { name: 'Development' }),
    ).toBeInTheDocument();
  });

  it('states no results found when no matching workflows exist', async () => {
    setup({ tasks: searchTasks });
    await workflowList();

    await userEvent.type(searchbox(), 'No matches');

    expect(screen.getByText('검색 결과가 없습니다')).toHaveAttribute(
      'role',
      'status',
    );
    expect(
      screen.queryByRole('list', { name: '작업' }),
    ).not.toBeInTheDocument();
  });

  it('retains original list when only whitespace is entered', async () => {
    setup({ tasks: searchTasks });
    await workflowList();

    await userEvent.type(searchbox(), '   ');

    expect(await workflowList()).toBeInTheDocument();
  });

  it('returns to original list when Esc is pressed to clear search', async () => {
    setup({ tasks: searchTasks });
    await workflowList();
    await userEvent.type(searchbox(), 'Review');

    await userEvent.keyboard('{Escape}');

    expect(searchbox()).toHaveValue('');
    expect(await workflowList()).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: '대시보드, 진행 중 1' }),
    ).toBeInTheDocument();
  });

  it('returns empty search and focuses search input', async () => {
    setup({ tasks: searchTasks });
    await workflowList();
    await userEvent.type(searchbox(), 'Review');

    await userEvent.click(
      screen.getByRole('button', { name: '검색어 지우기' }),
    );

    expect(searchbox()).toHaveValue('');
    expect(searchbox()).toHaveFocus();
    expect(await workflowList()).toBeInTheDocument();
  });

  it('keeps focus on search input when pressing /, but maintains focus on other inputs if editing', async () => {
    setup();
    await workflowList();

    await userEvent.keyboard('/');
    expect(searchbox()).toHaveFocus();
    expect(searchbox()).toHaveValue('');

    const other = document.createElement('input');
    document.body.append(other);
    other.focus();
    await userEvent.keyboard('/');

    expect(other).toHaveFocus();
    expect(other).toHaveValue('/');
    other.remove();
  });
});

describe('shows sidebar bottom line', () => {
  it('displays settings and plugin links, update connection indicator', async () => {
    setup();
    await workflowList();

    expect(screen.getByRole('link', { name: '설정' })).toHaveAttribute(
      'href',
      '#/settings',
    );
    expect(screen.getByRole('link', { name: '플러그인' })).toHaveAttribute(
      'href',
      '#/plugins',
    );
    expect(
      within(nav()).getByRole('status', { name: '연결 중' }),
    ).toBeInTheDocument();
  });
});
describe('shows sidebar workflow group', () => {
  const team = { name: 'Backend tasks', workflows: ['dev'] };
  const group = (name: string) => within(screen.getByRole('list', { name }));
  let target: HTMLElement | null = null;
  beforeEach(() => {
    target = null;
    const original = document.elementFromPoint;
    document.elementFromPoint = () => target;
    return () => {
      if (original) document.elementFromPoint = original;
      else delete (document as Partial<Document>).elementFromPoint;
    };
  });
  const drag = (item: HTMLElement, destination: HTMLElement) => {
    target = destination;
    fireEvent.pointerDown(item, {
      button: 0,
      pointerId: 1,
      clientX: 24,
      clientY: 42,
    });
    fireEvent.pointerMove(item, { pointerId: 1, clientX: 40, clientY: 150 });
    fireEvent.pointerUp(item, { pointerId: 1, clientX: 40, clientY: 150 });
    // Ignores clicks triggered by links when pointer capture is released
    fireEvent.click(item, { detail: 1 });
  };

  it('preserves previously saved groups when moving groups after saving settings', async () => {
    setup({ groups: [team] });
    const targetFolder = await screen.findByRole('button', { name: team.name });
    const response = Promise.withResolvers<Response>();
    const oldGroups = [team, { name: '디자인', workflows: ['pr-review'] }];
    const latest = config({ theme: 'light', workflowGroups: oldGroups });
    const req = stubFetch({
      'GET /api/config': latest,
      'PUT /api/config': ({ body }: FakeRequest) =>
        'theme' in (body as object)
          ? response.promise
          : config({ ...latest, ...(body as object) }),
    });
    await userEvent.click(
      screen.getByRole('button', { name: '화이트 테마로 전환' }),
    );
    await waitFor(() => expect(req).toHaveLength(1));
    drag(screen.getByRole('link', { name: '테스트' }), targetFolder);
    expect(req).toHaveLength(1);
    response.resolve(json(latest));
    await waitFor(() => expect(req).toHaveLength(2));
    expect(req[1]?.body).toEqual({
      workflowGroups: [
        { name: team.name, workflows: ['dev', 'qa'] },
        oldGroups[1],
      ],
    });
  });

  it('creates new group via new group button even without existing groups, and escapes cancel movement', async () => {
    const requests = setup();
    const item = await screen.findByRole('link', { name: 'Development' });
    drag(item, screen.getByRole('button', { name: '그룹 추가' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: '그룹 이름' }),
      team.name + '{Enter}',
    );
    await waitFor(() =>
      expect(
        group(team.name).getByRole('link', { name: 'Development' }),
      ).toBeInTheDocument(),
    );
    const link = screen.getByRole('link', { name: '테스트' });
    target = screen.getByRole('button', { name: team.name });
    fireEvent.pointerDown(link, {
      button: 0,
      pointerId: 1,
      clientX: 24,
      clientY: 42,
    });
    fireEvent.pointerMove(link, { pointerId: 1, clientX: 30, clientY: 46 });
    await userEvent.keyboard('{Escape}');
    fireEvent.pointerUp(link, { pointerId: 1, clientX: 40, clientY: 150 });
    expect(requests.filter(({ method }) => method === 'PUT')).toHaveLength(1);
    expect(window.location.hash).toBe('#/');
  });

  it.each(['down', 'lost'])(
    'does not alter ongoing drag events from separate pointer %s',
    async (kind) => {
      const requests = setup({ groups: [team] });
      const item = await screen.findByRole('link', { name: '테스트' });
      const other = screen.getByRole('link', { name: 'PR review' });
      target = screen.getByRole('button', { name: team.name });
      const start = { button: 0, pointerId: 1, clientX: 25, clientY: 40 };
      const drag = { ...start, clientX: 85, clientY: 145 };
      fireEvent.pointerDown(item, start);
      fireEvent.pointerMove(item, drag);
      if (kind === 'down')
        fireEvent.pointerDown(other, { ...start, pointerId: 2 });
      else fireEvent.lostPointerCapture(other, { ...drag, pointerId: 2 });
      expect(item.closest('li')).toHaveAttribute('data-dragging');
      fireEvent.pointerUp(item, drag);
      expect(item.closest('li')).not.toHaveAttribute('data-dragging');
      await waitFor(() =>
        expect(requests.find((req) => req.method === 'PUT')?.body).toEqual({
          workflowGroups: [{ name: team.name, workflows: ['dev', 'qa'] }],
        }),
      );
    },
  );

  it.each(['cancel', 'blur'])(
    'does not move when mouse is released after %s',
    async (reason) => {
      const requests = setup({ groups: [team] });
      const item = await screen.findByRole('link', { name: '테스트' });
      target = screen.getByRole('button', { name: team.name });
      const pointer = { pointerId: 1, clientX: 85, clientY: 145 };
      fireEvent.pointerDown(item, { ...pointer, button: 0, clientY: 45 });
      fireEvent.pointerMove(item, pointer);
      expect(item.closest('li')).toHaveAttribute('data-dragging');
      if (reason === 'cancel') fireEvent.pointerCancel(item, pointer);
      else fireEvent(window, new Event('blur'));
      expect(item.closest('li')).not.toHaveAttribute('data-dragging');
      fireEvent.pointerUp(item, pointer);
      await act(async () => {});
      expect(requests.some((req) => req.method === 'PUT')).toBe(false);
    },
  );

  it('moves once when releasing from outside pointer capture and closes preview', async () => {
    const requests = setup({ groups: [team] });
    const item = await screen.findByRole('link', { name: '테스트' });
    target = screen.getByRole('button', { name: team.name });
    fireEvent.pointerDown(item, {
      button: 0,
      pointerId: 1,
      clientX: 80,
      clientY: 620,
    });
    fireEvent.pointerMove(item, { pointerId: 1, clientX: 90, clientY: 400 });
    expect(item.closest('li')).toHaveAttribute('data-dragging');
    fireEvent.pointerUp(target, { pointerId: 1, clientX: 90, clientY: 400 });
    expect(item.closest('li')).not.toHaveAttribute('data-dragging');
    await waitFor(() =>
      expect(
        group(team.name).getByRole('link', { name: '테스트' }),
      ).toBeInTheDocument(),
    );
    expect(requests.filter(({ method }) => method === 'PUT')).toHaveLength(1);
    expect(window.location.hash).toBe('#/');
  });

  it('keeps group structure and workflow definition unchanged on drag and drop', async () => {
    const requests = setup({ hash: '#/workflows/dev' });
    await workflowList();
    await userEvent.click(screen.getByRole('button', { name: '그룹 추가' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: '그룹 이름' }),
      ' Backend tasks {Enter}',
    );
    const target = await screen.findByRole('button', { name: team.name });
    drag(screen.getByRole('link', { name: 'Development' }), target);
    await waitFor(() =>
      expect(
        group(team.name).getByRole('link', { name: 'Development' }),
      ).toHaveAttribute('aria-current', 'page'),
    );
    drag(screen.getByRole('link', { name: 'PR review' }), target);
    await waitFor(() =>
      expect(
        group(team.name)
          .getAllByRole('link')
          .map((a) => a.textContent),
      ).toEqual(['Development', 'PR review']),
    );
    drag(
      screen.getByRole('link', { name: 'Development' }),
      screen.getByRole('list', { name: '그룹 없음' }),
    );
    await waitFor(() =>
      expect(
        group('그룹 없음').getByRole('link', { name: 'Development' }),
      ).toBeInTheDocument(),
    );
    const changes = requests.filter((req) => req.method !== 'GET');
    expect(changes).toHaveLength(4);
    expect(changes.every((req) => req.url === '/api/config')).toBe(true);
    expect(changes.at(-1)?.body).toEqual({
      workflowGroups: [{ ...team, workflows: ['pr-review'] }],
    });
    expect(window.location.hash).toBe('#/workflows/dev');
  });

  it('enables search for collapsed groups and navigation between groups with group release', async () => {
    setup({ groups: [team, { name: '자동화', workflows: [] }] });
    await userEvent.click(
      await screen.findByRole('button', { name: team.name }),
    );
    expect(screen.queryByRole('link', { name: 'Development' })).toBeNull();
    await userEvent.type(searchbox(), 'Development');
    expect(
      screen.getByRole('link', { name: 'Development' }),
    ).toBeInTheDocument();
    await userEvent.clear(searchbox());
    const move = async (target: string) => {
      await userEvent.click(
        screen.getByRole('button', { name: 'Development 그룹 이동' }),
      );
      await userEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', {
          name: target,
        }),
      );
      await waitFor(() =>
        expect(
          group(target).getByRole('link', { name: 'Development' }),
        ).toBeInTheDocument(),
      );
    };
    await move('자동화');
    await move('그룹 없음');
  });

  it('prioritizes error display and shows count of pending tasks with reason together', async () => {
    setup({
      groups: [team],
      tasks: [
        task({
          id: 'question',
          workflow: 'dev',
          status: 'action-required',
          reason: 'question',
        }),
        task({
          id: 'failure',
          workflow: 'dev',
          status: 'stopped',
          reason: 'error',
        }),
      ],
    });
    const folder = await screen.findByRole('button', { name: team.name });
    await userEvent.click(folder);
    await waitFor(() =>
      expect(folder).toHaveAccessibleDescription(/확인 필요 2개.*실행 오류/),
    );
    expect(folder.querySelector('.w-dot')).toHaveAttribute('data-tone', 'red');
    await userEvent.click(folder);
    expect(folder.querySelector('.w-dot')).toBeNull();
  });

  it('allows immediate name input when adding a new group from the move menu', async () => {
    setup({ groups: [team] });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Development 그룹 이동' }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '그룹 추가',
      }),
    );
    expect(screen.getByRole('textbox', { name: '그룹 이름' })).toHaveFocus();
    await userEvent.keyboard('서비스{Enter}');
    await waitFor(() =>
      expect(
        group('서비스').getByRole('link', { name: 'Development' }),
      ).toBeInTheDocument(),
    );
  });

  it('retains workflow and pending tasks even after group modification or deletion', async () => {
    setup({
      groups: [team],
      tasks: [
        task({
          workflow: 'dev',
          title: '검토 요청',
          status: 'action-required',
          reason: 'question',
        }),
      ],
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Backend tasks 그룹 편집' }),
    );
    const name = screen.getByRole('textbox', { name: '그룹 이름' });
    await userEvent.clear(name);
    await userEvent.type(name, '서버{Enter}');
    await userEvent.click(
      await screen.findByRole('button', { name: '서버 그룹 편집' }),
    );
    await userEvent.click(screen.getByRole('button', { name: '그룹 삭제' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: '서버' })).toBeNull(),
    );
    expect(
      screen.getByRole('link', { name: 'Development' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /검토 요청/ })).toBeInTheDocument();
  });

  it('prevents adding groups with duplicate names and maintains existing list on save failure', async () => {
    setup({ groups: [team], failure: true });
    const target = await screen.findByRole('button', { name: team.name });
    await userEvent.click(screen.getByRole('button', { name: '그룹 추가' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: '그룹 이름' }),
      team.name,
    );
    expect(
      screen.getByText('이미 사용 중인 그룹 이름입니다.'),
    ).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    drag(screen.getByRole('link', { name: '테스트' }), target);
    expect(await screen.findByRole('alert')).toHaveTextContent('Disk error');
    expect(
      group('그룹 없음').getByRole('link', { name: '테스트' }),
    ).toBeInTheDocument();
  });
});
