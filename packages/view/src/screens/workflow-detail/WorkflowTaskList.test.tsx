import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TaskRecord } from '@yes-chef/core/api';
import { describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../api';
import { queryKeys } from '../../api/keys';
import { apiError, noContent, stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  agentRun,
  reviewDefinition,
  task,
  taskDetail,
  workflowDetail,
} from '../../test/records';
import { WorkflowDetailScreen } from './WorkflowDetailScreen';

const key = queryKeys.tasks.list({ workflow: 'pr-review' });
const path = '/api/workflows/pr-review/history/delete';

function setup(
  items: TaskRecord[],
  {
    history = false,
    node,
    handlers = {},
  }: {
    history?: boolean;
    node?: string;
    handlers?: Parameters<typeof stubFetch>[0];
  } = {},
) {
  const client = createQueryClient();
  const requests = stubFetch({
    'GET /api/workflows/pr-review': workflowDetail({
      definition: reviewDefinition(),
    }),
    'GET /api/tasks?workflow=pr-review': items,
    'GET /api/plugins': [],
    'GET /api/profiles': [],
    ...handlers,
  });
  const list = history ? 'history' : 'tasks';
  window.location.hash = '#/workflows/pr-review/' + list;
  renderWithClient(
    <WorkflowDetailScreen
      id="pr-review"
      list={list}
      node={node}
      renderTask={(id) => <div data-testid="detail">{id}</div>}
    />,
    client,
  );
  return { client, requests };
}

function finished(
  index: number,
  reason: 'done' | 'failed' | 'closed' = 'done',
) {
  return task({
    id: 'f' + index,
    title: 'Finished ' + index,
    status: 'finished',
    reason,
    updatedAt: new Date(Date.UTC(2026, 11, 11, 0, index)).toISOString(),
  });
}
const activeRows = () => screen.findByRole('list', { name: '진행 중인 작업' });
const historyRows = () => screen.findByRole('list', { name: '히스토리' });
const filterStatus = (value: string) =>
  userEvent.selectOptions(
    screen.getByRole('combobox', { name: '작업 상태 필터' }),
    value,
  );
const openSearch = async () => {
  expect(screen.queryByRole('searchbox')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '작업명 검색' }));
  const field = screen.getByRole('searchbox');
  expect(field).toHaveFocus();
  return field;
};
const startSelection = async () =>
  userEvent.click(await screen.findByRole('button', { name: '삭제' }));
const selectAll = () => screen.getByRole('checkbox', { name: /^전체 선택/ });
const confirm = (count: number) =>
  screen.getByRole('button', { name: count + '개 영구 삭제' });

describe('Workflow tasks', () => {
  it('shows status and compact progress without automatically selecting the first task', async () => {
    setup([
      task({
        id: 'r',
        title: 'Running',
        current: agentRun(),
        progress: { done: 1, total: 3 },
      }),
      task({
        id: 'q',
        title: 'Review patch',
        status: 'action-required',
        reason: 'question',
        current: agentRun(),
      }),
      task({ id: 'waiting', title: 'Next', status: 'queued' }),
      task({
        id: 'paused',
        title: 'On hold',
        status: 'stopped',
        reason: 'interrupted',
      }),
      finished(3),
    ]);
    const info = within(
      await screen.findByRole('complementary', { name: '작업 목록' }),
    );
    expect(
      screen.getByRole('heading', { name: 'PR review', level: 1 }),
    ).toBeVisible();
    expect(screen.getByText(/노드 4개/)).toBeVisible();
    expect(info.queryByText(/claude|에이전트/i)).toBeNull();
    expect(screen.queryByTestId('detail')).toBeNull();
    expect(info.getByRole('link', { name: /히스토리/ })).toHaveAttribute(
      'href',
      '#/workflows/pr-review/history',
    );
    const rows = within(await activeRows());
    const links = rows.getAllByRole('link');
    expect(links).toHaveLength(4);
    expect(links[0]).toHaveAttribute('href', '#/workflows/pr-review/tasks/q');
    expect(
      rows.getByRole('link', { name: 'Running' }),
    ).toHaveAccessibleDescription('실행 중 · Review, 3단계 중 2단계');
    expect(rows.queryByText('실행 중')).toBeNull();
    expect(rows.queryByText('일시정지')).toBeNull();
    expect(
      rows.getByRole('link', { name: 'On hold' }),
    ).toHaveAccessibleDescription(/일시정지/);
    expect(rows.getByText('답변 필요')).toAppearBefore(
      rows.getByRole('link', { name: 'Review patch' }),
    );
    expect(rows.getByText('33%')).toBeVisible();
    expect(rows.queryByRole('button')).toBeNull();
    expect(rows.getAllByRole('list', { name: '실행 단계' })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: '삭제' })).toBeNull();
  });

  it('loads a visible preview from the saved plan and stops at unresolved branches', async () => {
    let reveal: (visible: boolean) => void = () => {};
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(
          onChange: (entries: { isIntersecting: boolean }[]) => void,
        ) {
          reveal = (visible) => onChange([{ isIntersecting: visible }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const first = task({ current: agentRun() });
      const { client, requests } = setup([first], {
        handlers: {
          'GET /api/tasks/t1': {
            ...taskDetail(first),
            definition: reviewDefinition(),
          },
        },
      });
      const rows = within(await activeRows());
      expect(rows.getByRole('list', { name: '실행 단계' })).toHaveTextContent(
        'Review',
      );
      expect(requests.some((r) => r.url === '/api/tasks/t1')).toBe(false);
      act(() => reveal(true));
      expect(await rows.findByText('Is it mine')).toBeVisible();
      const preview = within(rows.getByRole('list', { name: '실행 단계' }));
      expect(preview.getAllByRole('listitem')).toHaveLength(2);
      expect(preview.queryByText('Fix')).toBeNull();
      const branch = task({
        current: agentRun({
          node: 'n2',
          nodeName: 'Is it mine',
          run: 'branch',
        }),
      });
      act(() => {
        client.setQueryData(key, [branch]);
        client.setQueryData(queryKeys.tasks.detail('t1'), {
          ...taskDetail(branch),
          definition: reviewDefinition(),
          runs: [
            { ...first.current, status: 'done', endedAt: first.updatedAt },
          ],
        });
      });
      await waitFor(() =>
        expect(preview.getAllByRole('listitem')[1]).toHaveAttribute(
          'aria-current',
          'step',
        ),
      );
      expect(preview.getAllByRole('listitem')).toHaveLength(2);
      expect(preview.queryByText('Report')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('filters by node and status, and clears the search before leaving the page', async () => {
    setup(
      [
        task({ title: 'Pull request', current: agentRun() }),
        task({
          id: 'q',
          title: 'Follow up',
          status: 'action-required',
          reason: 'approval',
          current: agentRun(),
        }),
        task({
          id: 'other',
          title: 'Other node',
          current: agentRun({ node: 'n3' }),
        }),
      ],
      { node: 'n1' },
    );
    const rows = within(await activeRows());
    expect(rows.getAllByRole('link')).toHaveLength(2);
    expect(
      screen.getByRole('link', { name: /노드 필터 해제.*Review/ }),
    ).toHaveAttribute('href', '#/workflows/pr-review/tasks');
    await filterStatus('action-required');
    expect(rows.getAllByRole('link')).toHaveLength(1);
    expect(rows.getByText('Follow up')).toBeVisible();
    expect(rows.getByRole('link')).toHaveAttribute(
      'href',
      '#/workflows/pr-review/tasks/q?node=n1',
    );
    await filterStatus('');
    const field = await openSearch();
    await userEvent.type(field, ' puLL ');
    expect(rows.getAllByRole('link')).toHaveLength(1);
    await userEvent.type(field, 'nothing');
    expect(screen.getByText('검색 결과가 없습니다')).toBeVisible();
    fireEvent.keyDown(field, { key: 'Escape', keyCode: 229 });
    expect(screen.getByText('검색 결과가 없습니다')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(field).toHaveValue('');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('button', { name: '작업명 검색' })).toHaveFocus();
    expect(window.location.hash).toBe('#/workflows/pr-review/tasks');
    expect(within(await activeRows()).getAllByRole('link')).toHaveLength(2);
  });

  it('keeps the search and status filter when reopening the task list', async () => {
    setup([
      task({ title: 'First review', current: agentRun() }),
      task({ id: 'q', title: 'Queued review', status: 'queued' }),
      task({ id: 'r', title: 'Release', current: agentRun() }),
    ]);
    await activeRows();
    await filterStatus('running');
    await userEvent.type(await openSearch(), 'review');
    const toggle = screen.getByRole('button', { name: '작업 목록' });
    await userEvent.click(toggle);
    expect(screen.queryByRole('searchbox')).toBeNull();
    await userEvent.click(toggle);
    expect(screen.getByRole('searchbox')).toHaveValue('review');
    expect(screen.getByRole('combobox')).toHaveValue('running');
    expect(within(await activeRows()).getByRole('link')).toHaveAccessibleName(
      'First review',
    );
  });

  it('uses the recorded name when a node was removed and keeps the task reachable', async () => {
    setup([
      task({ current: agentRun({ node: 'missing', nodeName: 'Old node' }) }),
    ]);
    expect(within(await activeRows()).getByText('Old node')).toBeVisible();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(
      within(await activeRows()).getByRole('link', { name: 'PR 123' }),
    ).toHaveAttribute('href', '#/workflows/pr-review/tasks/t1');
  });

  it('lets the user collapse and reopen the workflow panel on an empty list', async () => {
    setup([finished(1)]);
    expect(await screen.findByText('진행 중인 작업이 없습니다')).toBeVisible();
    const toggle = await screen.findByRole('button', { name: '작업 목록' });
    expect(screen.queryByText('작업이 있는 노드')).toBeNull();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: '히스토리' })).toBeNull();
    await userEvent.click(toggle);
    expect(screen.getByRole('link', { name: '히스토리' })).toHaveAttribute(
      'href',
      '#/workflows/pr-review/history',
    );
  });
});

describe('Workflow history', () => {
  it('shows compact status, local completion time, duration and reported tokens in navigation and selection', async () => {
    const updatedAt = new Date(2026, 0, 7, 16, 5).toISOString();
    const createdAt = new Date(2026, 0, 7, 15, 58).toISOString();
    const { requests } = setup(
      [
        { ...finished(1), createdAt, updatedAt, totalTokens: 12_345 },
        {
          ...finished(2, 'failed'),
          totalTokens: 875,
          statusMemo: 'Missing input',
        },
        finished(3, 'closed'),
      ],
      { history: true },
    );
    const list = within(await historyRows());
    const done = list.getByRole('link', { name: /Finished 1/ });
    expect(within(done).getByText('완료')).toHaveAttribute(
      'data-tone',
      'green',
    );
    expect(done.querySelector('svg')).toBeNull();
    expect(within(done).getByText('26.01.07 16:05')).toHaveAttribute(
      'datetime',
      updatedAt,
    );
    expect(done).toHaveTextContent('7분');
    expect(within(done).getByText('12.3k')).toBeVisible();
    expect(within(done).getByText('12.3k')).not.toHaveAttribute('title');
    expect(done).not.toHaveTextContent(/12,345|토큰/);
    expect(list.getByText('실패')).toHaveAttribute('data-tone', 'red');
    expect(list.getByText('실패')).toHaveAttribute(
      'title',
      '실패 · Missing input',
    );
    expect(list.getByRole('link', { name: /Finished 2/ })).toHaveAccessibleName(
      /875/,
    );
    const closed = list.getByRole('link', { name: /Finished 3/ });
    expect(within(closed).getByText('종료')).toHaveAttribute(
      'data-tone',
      'grey',
    );
    expect(within(closed).getByText('종료')).toHaveAttribute(
      'title',
      '사용자 종료',
    );
    expect(closed).not.toHaveTextContent(/토큰|0k/);
    await startSelection();
    expect(
      list.getByRole('checkbox', { name: /Finished 1/ }),
    ).toHaveAccessibleName(/12\.3k/);
    expect(requests.some(({ url }) => url.startsWith('/api/tasks/'))).toBe(
      false,
    );
  });

  it('shows recent completions first and pages through a filtered history', async () => {
    setup(
      [
        ...Array.from({ length: 32 }, (_, i) => finished(i)),
        finished(33, 'failed'),
        task(),
      ],
      { history: true },
    );
    const rows = within(await historyRows());
    expect(rows.getAllByRole('link')).toHaveLength(30);
    expect(rows.getAllByRole('link')[0]).toHaveAttribute(
      'href',
      '#/workflows/pr-review/history/f33',
    );
    await userEvent.click(screen.getByRole('button', { name: '3개 더 보기' }));
    expect(rows.getAllByRole('link')).toHaveLength(33);
    await filterStatus('failed');
    expect(rows.getAllByRole('link')).toHaveLength(1);
    await startSelection();
    await userEvent.click(selectAll());
    expect(confirm(1)).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(
      screen.getByRole('combobox', { name: '작업 상태 필터' }),
    ).toHaveValue('failed');
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(rows.getAllByRole('link')).toHaveLength(1);
  });

  it('never widens the selected result filter when searching or deleting', async () => {
    const { requests } = setup(
      [finished(1), finished(12, 'failed'), finished(2)],
      { history: true, handlers: { ['POST ' + path]: noContent() } },
    );
    await historyRows();
    await filterStatus('failed');
    const field = await openSearch();
    await userEvent.type(field, 'Finished 2');
    expect(screen.getByText('검색 결과가 없습니다')).toBeVisible();
    expect(screen.getByRole('button', { name: '삭제' })).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.type(field, 'Finished 1');
    expect(within(await historyRows()).getAllByRole('link')).toHaveLength(1);
    await startSelection();
    await userEvent.click(selectAll());
    await userEvent.click(confirm(1));
    await waitFor(() => expect(screen.queryByRole('checkbox')).toBeNull());
    expect(requests.filter((request) => request.method === 'POST')).toEqual([
      { url: path, method: 'POST', body: { taskIds: ['f12'] } },
    ]);
  });

  it('deletes only checked records in place and removes them from cached lists', async () => {
    const items = [
      finished(1),
      finished(2),
      task({ status: 'stopped', reason: 'interrupted' }),
    ];
    const { client, requests } = setup(items, {
      history: true,
      handlers: { ['POST ' + path]: noContent() },
    });
    client.setQueryData(queryKeys.tasks.list(), items);
    await startSelection();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(await historyRows()).queryByRole('link')).toBeNull();
    expect(confirm(0)).toBeDisabled();
    expect(confirm(0)).toHaveAccessibleDescription(/워크스페이스/);
    expect(screen.queryByText(/워크스페이스 파일/)).toBeNull();
    await userEvent.click(screen.getByText('Finished 1'));
    expect(selectAll()).toBePartiallyChecked();
    const posts = () => requests.filter((request) => request.method === 'POST');
    expect(posts()).toHaveLength(0);
    await userEvent.click(confirm(1));
    await waitFor(() => expect(screen.queryByRole('checkbox')).toBeNull());
    expect(posts()).toEqual([
      { url: path, method: 'POST', body: { taskIds: ['f1'] } },
    ]);
    expect(client.getQueryData(key)).toEqual(items.slice(1));
    expect(client.getQueryData(queryKeys.tasks.list())).toEqual(items.slice(1));
  });

  it('selects across pages without adding later arrivals and cancels with Escape', async () => {
    const items = Array.from({ length: 33 }, (_, i) => finished(i));
    const { client } = setup(items, { history: true });
    await startSelection();
    await userEvent.click(selectAll());
    expect(selectAll()).toBeChecked();
    expect(confirm(items.length)).toBeEnabled();
    act(() => client.setQueryData(key, [...items, finished(52)]));
    expect(
      await screen.findByRole('checkbox', { name: /Finished 52/ }),
    ).not.toBeChecked();
    expect(selectAll()).toBePartiallyChecked();
    expect(confirm(items.length)).toBeEnabled();
    fireEvent.keyDown(document, { key: 'Escape', isComposing: true });
    fireEvent.keyDown(document, { key: 'Escape', keyCode: 229 });
    expect(selectAll()).toBePartiallyChecked();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(window.location.hash).toBe('#/workflows/pr-review/history');
    await startSelection();
    expect(confirm(0)).toBeDisabled();
  });

  it('prevents a second submission and keeps selection locked while deletion is pending', async () => {
    const response = Promise.withResolvers<Response>();
    const { requests } = setup([finished(2)], {
      history: true,
      handlers: { ['POST ' + path]: () => response.promise },
    });
    await startSelection();
    await userEvent.click(selectAll());
    await userEvent.click(confirm(1));
    expect(
      await screen.findByRole('button', { name: '삭제 중…' }),
    ).toBeDisabled();
    expect(selectAll()).toBeDisabled();
    expect(screen.getByRole('button', { name: '취소' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    expect(window.location.hash).toBe('#/workflows/pr-review/history');
    expect(selectAll()).toBeChecked();
    response.resolve(noContent());
    expect(await screen.findByText('종료된 작업이 없습니다')).toBeVisible();
    expect(
      requests.filter((request) => request.method === 'POST'),
    ).toHaveLength(1);
  });

  it('keeps the selection after a failed request', async () => {
    setup([finished(1)], {
      history: true,
      handlers: {
        ['POST ' + path]: () => apiError('FAILED', 'Disk error', 500),
      },
    });
    await startSelection();
    await userEvent.click(selectAll());
    await userEvent.click(confirm(1));
    expect(await screen.findByRole('alert')).toHaveTextContent('Disk error');
    expect(selectAll()).toBeChecked();
  });

  it('shows no deletion command for an empty history', async () => {
    setup([task()], { history: true });
    expect(await screen.findByText('종료된 작업이 없습니다')).toBeVisible();
    expect(screen.queryByRole('button', { name: '삭제' })).toBeNull();
  });
});
