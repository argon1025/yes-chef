import { indexPlugins } from '../../plugins/model';
import type { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ListState, TriggerDefinition } from '@yes-chef/core/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../api';
import { queryKeys } from '../../api/keys';
import { json, stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import { agentRun, listState, task } from '../../test/records';
import { ListDialog } from './ListDialog';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
});

const LIST = 'GET /api/workflows/pr-review/triggers/prs/list';
const REFRESH = 'POST /api/workflows/pr-review/triggers/prs/list/refresh';
const CREATE = 'POST /api/workflows/pr-review/tasks';

const trigger: TriggerDefinition = {
  id: 'prs',
  on: 'manual',
  name: 'My PRs',
  from: { agent: { agent: 'claude', model: 'sonnet', prompt: 'Find PRs' } },
};

const items = [
  { id: 'PR-1', title: 'Fix payment retry', data: { pr: '1' } },
  { id: 'PR-2', title: 'Clean logs', data: { pr: '2' } },
];

const fetched = (patch: Partial<ListState> = {}) =>
  listState({ items, fetchedAt: '2026-12-11T09:05:00.000Z', ...patch });

function setup(
  list: ListState | (() => unknown),
  handlers: Record<string, unknown> = {},
  batch = false,
) {
  const onClose = vi.fn();
  const requests = stubFetch({
    [LIST]: list,
    'GET /api/tasks?workflow=pr-review': [],
    ...handlers,
  });
  renderWithClient(
    <ListDialog
      plugins={indexPlugins()}
      workflowId="pr-review"
      trigger={trigger}
      batch={batch}
      onClose={onClose}
    />,
    client,
  );
  const dialog = screen.getByRole('dialog', {
    name: '목록 선택 · My PRs',
  });
  return { dialog, onClose, requests };
}

const itemTable = (dialog: HTMLElement) =>
  within(dialog).findByRole('table', { name: '항목' });

describe('ListDialog', () => {
  it('returns both items in a single request when confirming selection', async () => {
    const { dialog, requests } = setup(
      fetched(),
      {
        [CREATE]: task({
          trigger: {
            id: 'prs',
            on: 'manual',
            selection: { mode: 'batch' as const, ids: ['PR-1', 'PR-2'] },
          },
        }),
      },
      true,
    );
    const rows = within(await itemTable(dialog)).getAllByRole('button');
    const submit = within(dialog).getByRole('button', {
      name: '선택한 0건으로 작업 만들기',
    });
    expect(submit).toBeDisabled();
    await userEvent.click(rows[0]!);
    expect(submit).toHaveTextContent('선택한 1건');
    await userEvent.click(
      within(dialog).getByRole('checkbox', { name: '전체 선택' }),
    );
    expect(submit).toHaveTextContent('선택한 2건');
    const posts = () => requests.filter((r) => r.method === 'POST');
    expect(posts()).toHaveLength(0);
    await userEvent.click(submit);
    await waitFor(() => expect(submit).toHaveTextContent('선택한 0건'));
    expect(posts().map((r) => r.body)).toEqual([
      { trigger: 'prs', items: ['PR-1', 'PR-2'] },
    ]);
  });

  it('keeps the latest list and timestamp visible, marking items with existing tasks', async () => {
    const { dialog } = setup(fetched({ taken: ['PR-2'] }));

    const rows = within(await itemTable(dialog)).getAllByRole('button');
    expect(rows[0]).toHaveAccessibleName('PR-1 Fix payment retry');
    expect(rows[1]).toHaveAccessibleName('PR-2 Clean logs 기존 작업 있음');
    expect(dialog).toHaveTextContent(/마지막 조회 시각 · 2026/);
  });

  it('separates issue keys, long titles and status, and submits the original source ID', async () => {
    const summary =
      'Restore the selected options when returning to the order details after session expiry';
    const { dialog, requests } = setup(
      fetched({
        items: [
          {
            id: 'jira:STORE-12',
            title: 'STORE-12 · ' + summary,
            data: { key: 'STORE-12', summary, status: 'In review' },
          },
          {
            id: 'jira:STORE-13',
            title: 'STORE-13 · Retry payment',
            data: { key: 'STORE-13', status: 'Done' },
          },
        ],
      }),
      { [CREATE]: task() },
    );
    const table = within(await itemTable(dialog));
    expect(
      table.getAllByRole('columnheader').map((cell) => cell.textContent),
    ).toEqual(['키', '제목', '상태']);
    expect(table.getByText('STORE-12')).toBeInTheDocument();
    expect(table.getByText('In review')).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent('jira:');
    const search = within(dialog).getByRole('searchbox');
    await userEvent.type(search, 'store-12 Review');
    expect(dialog).toHaveTextContent('2건 중 1건');
    expect(table.queryByText('STORE-13')).toBeNull();
    await userEvent.click(table.getByText(summary));
    await waitFor(() =>
      expect(requests.find((r) => r.method === 'POST')?.body).toEqual({
        trigger: 'prs',
        items: ['jira:STORE-12'],
      }),
    );
  });

  it('hides internal file IDs and omits empty columns for plain lists', async () => {
    const { dialog } = setup(
      fetched({
        items: [
          {
            id: '["/inbox/report.md",1234,15]',
            title: 'report.md',
            data: { name: 'report.md' },
          },
        ],
      }),
    );
    const table = await itemTable(dialog);
    expect(within(table).getAllByRole('columnheader')).toHaveLength(1);
    expect(
      within(table).getByRole('button', { name: 'report.md' }),
    ).toBeEnabled();
    expect(table).not.toHaveTextContent('inbox');
    await userEvent.type(within(dialog).getByRole('searchbox'), 'missing');
    expect(dialog).toHaveTextContent('검색 결과가 없습니다');
    expect(within(table).queryByRole('button')).toBeNull();
  });

  it('limits select all to matches, keeps hidden selections and submits in source order', async () => {
    const { dialog, requests } = setup(fetched(), { [CREATE]: task() }, true);
    const table = within(await itemTable(dialog));
    await userEvent.click(table.getByRole('button', { name: /Clean logs/ }));
    expect(table.getByRole('checkbox')).toBePartiallyChecked();
    const search = within(dialog).getByRole('searchbox');
    await userEvent.type(search, 'payment');
    expect(dialog).toHaveTextContent('검색 결과에 없는 1건 포함');
    const all = table.getByRole('checkbox', { name: '검색 결과 전체 선택' });
    await userEvent.click(all);
    expect(all).toBeChecked();
    await userEvent.click(all);
    await userEvent.clear(search);
    expect(table.getByRole('button', { name: /Clean logs/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(table.getByRole('button', { name: /payment/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await userEvent.type(search, 'payment');
    await userEvent.click(all);
    await userEvent.click(
      within(dialog).getByRole('button', {
        name: '선택한 2건으로 작업 만들기',
      }),
    );
    await waitFor(() =>
      expect(requests.find((r) => r.method === 'POST')?.body).toEqual({
        trigger: 'prs',
        items: ['PR-1', 'PR-2'],
      }),
    );
  });

  it('keeps notification that it has never been fetched before', async () => {
    const { dialog } = setup(listState());

    expect(
      await within(dialog).findByText(
        '목록을 조회하려면 ‘새로고침’을 누르세요.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('table', { name: '항목' })).toBeNull();
  });

  it('keeps notification that no items were fetched', async () => {
    const { dialog } = setup(fetched({ items: [] }));

    expect(
      await within(dialog).findByText('조회된 항목이 없습니다.'),
    ).toBeInTheDocument();
  });

  it('keeps previous list visible during fetch, replaces it with new list once fetched', async () => {
    const { dialog, requests } = setup(fetched(), {
      [REFRESH]: fetched({ status: 'fetching' }),
    });
    await itemTable(dialog);

    await userEvent.click(
      within(dialog).getByRole('button', { name: '새로고침' }),
    );

    expect(
      await within(dialog).findByRole('status', { name: '목록 조회 중' }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: '새로고침' }),
    ).toBeDisabled();
    expect(within(await itemTable(dialog)).getAllByRole('button')).toHaveLength(
      2,
    );
    expect(requests.some((request) => request.method === 'POST')).toBe(true);

    // When items are fetched, the stream's list event updates the cache.
    act(() =>
      client.setQueryData(
        queryKeys.list('pr-review', 'prs'),
        fetched({
          items: [{ id: 'PR-3', title: 'Edit docs', data: { pr: '3' } }],
        }),
      ),
    );

    expect(
      within(await itemTable(dialog))
        .getAllByRole('button')
        .map((row) => row.textContent),
    ).toEqual(['Edit docs']);
    expect(
      within(dialog).queryByRole('status', { name: '목록 조회 중' }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: '새로고침' }),
    ).toBeEnabled();
  });

  it('shows the profile to fix instead of raw keys or the first-use hint after an initial failure', async () => {
    const { dialog } = setup(
      listState({
        status: 'error',
        error: {
          code: 'PROFILE_SECRET_MISSING',
          message: 'Missing token.',
          params: { name: 'QA', keys: ['token'] },
        },
      }),
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      '목록을 조회하지 못했습니다. (“QA” 프로필에서 필수 항목을 입력하세요.)',
    );
    expect(dialog).not.toHaveTextContent(/token|목록을 조회하려면/);
    expect(
      within(dialog).getByRole('button', { name: '새로고침' }),
    ).toBeEnabled();
  });

  it('keeps reason for failure and previous list visible', async () => {
    const { dialog } = setup(
      fetched({
        status: 'error',
        error: { code: 'EXTERNAL', message: 'Invalid bot token' },
      }),
    );

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      '목록을 조회하지 못했습니다. (Invalid bot token)',
    );
    expect(within(await itemTable(dialog)).getAllByRole('button')).toHaveLength(
      2,
    );
  });

  it('creates a task from the selected item, opens the window and marks it', async () => {
    const { dialog, onClose, requests } = setup(fetched(), {
      // The task title is not the item's title, but rather the workflow name and the timestamp when it was
      // created.
      [CREATE]: task({
        id: 'new',
        title: 'PR review 2026-12-13 15:52',
        trigger: {
          id: 'prs',
          on: 'manual',
          selection: { mode: 'each', ids: ['PR-1'] },
        },
        current: agentRun({ node: 'n1' }),
      }),
    });

    await userEvent.click(
      within(await itemTable(dialog)).getByRole('button', {
        name: /Fix payment retry/,
      }),
    );

    expect(
      await within(dialog).findByText(
        '작업 생성 완료 · PR review 2026-12-13 15:52',
      ),
    ).toBeInTheDocument();
    expect(requests.find((request) => request.method === 'POST')?.body).toEqual(
      { trigger: 'prs', items: ['PR-1'] },
    );
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: /Fix payment retry/ }),
      ).toHaveAccessibleName(/기존 작업 있음/),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('allows reselecting items that already have tasks', async () => {
    const { dialog, requests } = setup(fetched({ taken: ['PR-2'] }), {
      [CREATE]: task({ id: 'again', title: 'PR review 2026-12-13 15:53' }),
    });

    await userEvent.click(
      within(await itemTable(dialog)).getByRole('button', {
        name: /Clean logs/,
      }),
    );

    await waitFor(() =>
      expect(
        requests.find((request) => request.method === 'POST')?.body,
      ).toEqual({ trigger: 'prs', items: ['PR-2'] }),
    );
  });

  it('keeps reason for rejection visible and does not close the window', async () => {
    const { dialog, onClose } = setup(fetched(), {
      [CREATE]: json(
        {
          error: {
            code: 'NOT_FOUND',
            reason: 'TEST_ERROR',
            message: 'Item PR-1 is missing from the last fetched list.',
          },
        },
        404,
      ),
    });

    await userEvent.click(
      within(await itemTable(dialog)).getByRole('button', {
        name: /Fix payment retry/,
      }),
    );

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Item PR-1 is missing from the last fetched list.',
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps loading indicator visible during fetch', () => {
    const { dialog } = setup(() => new Promise(() => {}));

    expect(
      within(dialog).getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
  });

  it('keeps error message and retries on failed list load', async () => {
    let fail = true;
    const { dialog } = setup(() =>
      fail
        ? json(
            {
              error: {
                code: 'INTERNAL',
                reason: 'TEST_ERROR',
                message: 'Invalid list file',
              },
            },
            500,
          )
        : fetched(),
    );

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Invalid list file',
    );
    fail = false;
    await userEvent.click(
      within(dialog).getByRole('button', { name: '다시 시도' }),
    );

    expect(await itemTable(dialog)).toBeInTheDocument();
  });
});
