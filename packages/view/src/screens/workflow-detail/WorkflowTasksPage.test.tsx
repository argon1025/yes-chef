import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TaskRecord } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../../api';
import { queryKeys } from '../../api/keys';
import { apiError, noContent, stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  agentRun,
  reviewDefinition,
  task,
  workflowDetail,
} from '../../test/records';
import { WorkflowTasksPage } from './WorkflowTasksPage';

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
    <WorkflowTasksPage id="pr-review" list={list} node={node} />,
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
const startSelection = async () =>
  userEvent.click(await screen.findByRole('button', { name: '삭제' }));
const selectAll = () => screen.getByRole('checkbox', { name: /^전체 선택/ });
const confirm = (count: number) =>
  screen.getByRole('button', { name: count + '개 영구 삭제' });

describe('Workflow tasks', () => {
  it('shows only nodes with open tasks, and keeps task state and step position in the list', async () => {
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
      finished(3),
    ]);
    const info = within(
      await screen.findByRole('complementary', { name: '워크플로 정보' }),
    );
    expect(info.getByRole('heading', { name: 'PR review' })).toBeVisible();
    expect(info.getByText('시작 방식')).toBeVisible();
    expect(info.queryByText(/claude|에이전트/i)).toBeNull();
    const stages = within(
      info.getByRole('region', { name: '작업이 있는 노드' }),
    );
    const [review, start] = stages.getAllByRole('link');
    expect(stages.getAllByRole('link')).toHaveLength(2);
    expect(review).toHaveAttribute(
      'href',
      '#/workflows/pr-review/tasks?node=n1',
    );
    expect(review).not.toHaveTextContent(/답변 필요|실행 중/);
    expect(
      stages.getByRole('img', { name: '답변 필요 1' }),
    ).toBeInTheDocument();
    expect(
      stages.getByRole('img', { name: '실행 중 1' }).querySelector('.w-spin'),
    ).toBeInTheDocument();
    expect(start).toHaveAttribute(
      'href',
      '#/workflows/pr-review/tasks?node=%40entry',
    );
    expect(info.getByRole('link', { name: /히스토리/ })).toHaveAttribute(
      'href',
      '#/workflows/pr-review/history',
    );
    const rows = within(await activeRows());
    const links = rows.getAllByRole('link');
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAttribute('href', '#/workflows/pr-review/tasks/q');
    expect(rows.getByTitle('Review, 3단계 중 2단계')).toHaveTextContent(
      'Review2/3',
    );
    expect(rows.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('button', { name: '삭제' })).toBeNull();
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
    await userEvent.click(screen.getByRole('button', { name: /^확인 필요/ }));
    expect(rows.getAllByRole('link')).toHaveLength(1);
    expect(rows.getByText('Follow up')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /^전체/ }));
    const field = screen.getByRole('searchbox');
    await userEvent.type(field, ' puLL ');
    expect(rows.getAllByRole('link')).toHaveLength(1);
    await userEvent.type(field, 'nothing');
    expect(screen.getByText('검색 결과가 없습니다')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(field).toHaveValue('');
    expect(window.location.hash).toBe('#/workflows/pr-review/tasks');
    expect(within(await activeRows()).getAllByRole('link')).toHaveLength(2);
  });

  it('uses the recorded name when a node was removed and keeps the task reachable', async () => {
    setup([
      task({ current: agentRun({ node: 'missing', nodeName: 'Old node' }) }),
    ]);
    expect(within(await activeRows()).getByText('Old node')).toBeVisible();
    const stages = within(
      await screen.findByRole('region', { name: '작업이 있는 노드' }),
    );
    expect(stages.getByRole('link', { name: /Old node/ })).toHaveAttribute(
      'href',
      '#/workflows/pr-review/tasks?node=missing',
    );
  });

  it('omits activity for an idle workflow and keeps history accessible with the sidebar collapsed', async () => {
    setup([finished(1)]);
    expect(await screen.findByText('진행 중인 작업이 없습니다')).toBeVisible();
    const toggle = await screen.findByRole('button', { name: '워크플로 정보' });
    expect(screen.queryByText('작업이 있는 노드')).toBeNull();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      within(toggle.closest('header')!).getByRole('link', { name: /히스토리/ }),
    ).toHaveAttribute('href', '#/workflows/pr-review/history');
  });
});

describe('Workflow history', () => {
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
    await userEvent.click(screen.getByRole('button', { name: /^실패/ }));
    expect(rows.getAllByRole('link')).toHaveLength(1);
    await startSelection();
    await userEvent.click(selectAll());
    expect(confirm(1)).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(rows.getAllByRole('link')).toHaveLength(1);
  });

  it('never widens the selected result filter when searching or deleting', async () => {
    const { requests } = setup(
      [finished(1), finished(12, 'failed'), finished(2)],
      { history: true, handlers: { ['POST ' + path]: noContent() } },
    );
    await historyRows();
    await userEvent.click(screen.getByRole('button', { name: /^실패/ }));
    const field = screen.getByRole('searchbox');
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
