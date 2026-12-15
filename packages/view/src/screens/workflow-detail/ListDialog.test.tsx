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

const itemList = (dialog: HTMLElement) =>
  within(dialog).findByRole('list', { name: '항목' });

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
    const rows = within(await itemList(dialog)).getAllByRole('button');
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

    const rows = within(await itemList(dialog)).getAllByRole('button');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Fix payment retryPR-1',
      'Clean logsPR-2기존 작업 있음',
    ]);
    expect(dialog).toHaveTextContent(/마지막 조회 시각 · 2026/);
  });

  it('keeps notification that it has never been fetched before', async () => {
    const { dialog } = setup(listState());

    expect(
      await within(dialog).findByText(
        '목록을 조회하려면 ‘새로고침’을 누르세요.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('list', { name: '항목' })).toBeNull();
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
    await itemList(dialog);

    await userEvent.click(
      within(dialog).getByRole('button', { name: '새로고침' }),
    );

    expect(
      await within(dialog).findByRole('status', { name: '목록 조회 중' }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: '새로고침' }),
    ).toBeDisabled();
    expect(within(await itemList(dialog)).getAllByRole('button')).toHaveLength(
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
      within(await itemList(dialog))
        .getAllByRole('button')
        .map((row) => row.textContent),
    ).toEqual(['Edit docsPR-3']);
    expect(
      within(dialog).queryByRole('status', { name: '목록 조회 중' }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: '새로고침' }),
    ).toBeEnabled();
  });

  it('keeps reason for failure and previous list visible', async () => {
    const { dialog } = setup(
      fetched({ status: 'error', error: 'Invalid bot token' }),
    );

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      '목록을 조회하지 못했습니다. Invalid bot token',
    );
    expect(within(await itemList(dialog)).getAllByRole('button')).toHaveLength(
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
      within(await itemList(dialog)).getByRole('button', {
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
      ).toHaveTextContent('기존 작업 있음'),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('allows reselecting items that already have tasks', async () => {
    const { dialog, requests } = setup(fetched({ taken: ['PR-2'] }), {
      [CREATE]: task({ id: 'again', title: 'PR review 2026-12-13 15:53' }),
    });

    await userEvent.click(
      within(await itemList(dialog)).getByRole('button', {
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
            message: 'Item PR-1 is missing from the last fetched list.',
          },
        },
        404,
      ),
    });

    await userEvent.click(
      within(await itemList(dialog)).getByRole('button', {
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
            { error: { code: 'INTERNAL', message: 'Invalid list file' } },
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

    expect(await itemList(dialog)).toBeInTheDocument();
  });
});
