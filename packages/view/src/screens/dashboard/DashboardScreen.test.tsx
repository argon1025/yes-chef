import type { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TaskRecord, WorkflowSummary } from '@yes-chef/core/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../api';
import { applyStreamEvent } from '../../api/sync';
import { json, stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  agentInfo,
  agentRun,
  task,
  taskEvent,
  workflowSummary,
} from '../../test/records';
import { DashboardScreen } from './DashboardScreen';

/**
 * Time is set to December 13, 6:00 PM, based on this computer's time; "today" is interpreted according to the
 * system date.
 */
const NOW = new Date(2026, 11, 13, 18, 0).getTime();
const local = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();

let client: QueryClient;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  client = createQueryClient();
});

afterEach(() => vi.useRealTimers());

const WORKFLOWS = [
  workflowSummary({ id: 'dev', name: 'Development' }),
  workflowSummary({ id: 'pr-review', name: 'PR review' }),
];

function setup({
  tasks = [],
  workflows = WORKFLOWS,
}: {
  tasks?: TaskRecord[] | (() => unknown);
  workflows?: WorkflowSummary[] | (() => unknown);
} = {}) {
  stubFetch({
    'GET /api/tasks': tasks,
    'GET /api/workflows': workflows,
    'GET /api/agents': [agentInfo()],
  });
  renderWithClient(<DashboardScreen />, client);
}

const summary = () => screen.findByRole('region', { name: '요약' });
/** One summary tile: name, number, and short text — exactly as currently implemented. */
const tileNow = async (label: string) =>
  within(await summary())
    .getByText(label)
    .closest('.db-tile') as HTMLElement;
/** One summary tile after receiving a number. */
const tile = async (label: string) => {
  const element = await tileNow(label);
  await waitFor(() =>
    expect(element.querySelector('.db-tile-placeholder')).toBeNull(),
  );
  return element;
};
const running = () => screen.getByRole('region', { name: /^열린 작업/ });
const history = () => screen.getByRole('region', { name: /^작업 히스토리/ });

/**
 * Multiple workflow tasks: two in progress, one requiring confirmation, one completed today, one finished
 * yesterday.
 */
const MIXED: TaskRecord[] = [
  task({
    id: 'run',
    workflow: 'dev',
    title: 'PAY-12 task',
    status: 'running',
    current: agentRun({ nodeName: 'Implementation' }),
    costUsd: 0.42,
    updatedAt: local(13, 17),
  }),
  task({
    id: 'queue',
    workflow: 'dev',
    title: 'PAY-13 task',
    status: 'queued',
  }),
  task({
    id: 'ask',
    workflow: 'pr-review',
    title: 'PR 9',
    status: 'action-required',
    reason: 'question',
    updatedAt: local(13, 9),
  }),
  task({
    id: 'today',
    workflow: 'gone',
    title: 'PAY-9 task',
    status: 'finished',
    reason: 'done',
    costUsd: 1.1,
    createdAt: local(13, 13, 41),
    updatedAt: local(13, 14, 2),
  }),
  task({
    id: 'yesterday',
    workflow: 'dev',
    title: 'PAY-7 task',
    status: 'finished',
    reason: 'closed',
    costUsd: 9,
    updatedAt: local(12, 11, 40),
  }),
];

describe('DashboardScreen: summarizes', () => {
  it("displays in progress, needs confirmation, today's deadline, and estimated cost", async () => {
    setup({ tasks: MIXED });

    expect(await tile('진행 중')).toHaveTextContent(/^진행 중2$/);
    expect(await tile('확인 필요')).toHaveTextContent(/^확인 필요1$/);
    expect(await tile('오늘 종료')).toHaveTextContent(/^오늘 종료1$/);
    const cost = await tile('예상 비용');
    expect(cost).toHaveTextContent(
      /^예상 비용\$1\.52오늘 갱신된 작업의 누적 비용$/,
    );
    expect(cost).toHaveAttribute(
      'title',
      'API 요금 기준으로 계산한 예상 비용입니다. 구독 요금제를 사용하면 실제 청구 금액과 다를 수 있습니다.',
    );
  });

  it('highlights the task tile if there are tasks needing confirmation, otherwise leaves it unchanged', async () => {
    setup({ tasks: MIXED });
    expect(await tile('확인 필요')).toHaveAttribute('data-alert');
    expect(await tile('진행 중')).not.toHaveAttribute('data-alert');
  });

  it('does not highlight tasks if no tasks require confirmation', async () => {
    setup({ tasks: [task({ status: 'running' })] });
    expect(await tile('확인 필요')).not.toHaveAttribute('data-alert');
  });

  it('when no task provides cost estimate, the estimated cost is not zero — it is —', async () => {
    setup({
      tasks: [
        task({ status: 'finished', reason: 'done', updatedAt: local(13, 10) }),
      ],
    });

    const cost = await tile('예상 비용');
    expect(cost).toHaveTextContent('—');
    expect(cost).toHaveTextContent('오늘 갱신된 작업에 비용 정보가 없습니다');
    expect(cost).not.toHaveTextContent('$');
  });
});

describe('DashboardScreen: shows open tasks and task history', () => {
  it('displays all unfinished tasks from each workflow with the workflow name', async () => {
    setup({ tasks: MIXED });

    await waitFor(() => expect(running()).toHaveAccessibleName('열린 작업 3'));
    const cards = within(running()).getAllByRole('link');
    expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual([
      'PR 9, 사용자 응답 대기 · 질문, PR review',
      'PAY-12 task, 실행 중, Implementation, Development',
      'PAY-13 task, 실행 대기, Development',
    ]);
    expect(cards[0]).toHaveAttribute('href', '#/?task=ask');
  });

  it('stores completed tasks in task history with the workflow name, and stores deleted workflows with their ID', async () => {
    setup({ tasks: MIXED });

    await waitFor(() =>
      expect(history()).toHaveAccessibleName('작업 히스토리 2'),
    );
    const rows = within(history()).getAllByRole('link');
    expect(rows.map((row) => row.textContent)).toEqual([
      'PAY-9 task정상 종료gone14:0221분$1.10',
      expect.stringMatching(/^PAY-7 task사용자 종료Development12\. 12\. 11:40/),
    ]);

    await userEvent.click(rows[0]!);
    await waitFor(() => expect(window.location.hash).toBe('#/?task=today'));
  });

  it('when no tasks exist, the summary is zero and informs of the path to create a task', async () => {
    setup({ tasks: [] });

    expect(await tile('진행 중')).toHaveTextContent(/^진행 중0$/);
    expect(running()).toHaveTextContent(
      '아직 작업이 없습니다. 워크플로를 열어 트리거를 실행하세요.',
    );
    expect(history()).toHaveTextContent('종료된 작업이 없습니다');
    expect(
      within(running()).getByRole('link', { name: /Development/ }),
    ).toHaveAttribute('href', '#/workflows/dev');
  });

  it('returns updated card and summary when stream event and state change', async () => {
    setup({
      tasks: [
        task({
          id: 'run',
          workflow: 'dev',
          title: 'PAY-12 task',
          current: agentRun({ nodeName: 'Implementation' }),
          updatedAt: local(13, 17),
        }),
      ],
    });
    const card = await within(
      await screen.findByRole('list', { name: /^열린 작업/ }),
    ).findByRole('link');
    expect(card.querySelector('time')).toBeNull();

    act(() =>
      applyStreamEvent(client, {
        type: 'task-event',
        taskId: 'run',
        event: taskEvent(9, {
          kind: 'tool',
          name: 'Edit',
          input: {},
          startsSubagent: false,
        }),
        last: {
          kind: 'tool',
          text: 'Edit src/retry.ts',
          at: local(13, 17, 58),
        },
      }),
    );

    await waitFor(() =>
      expect(card).toHaveTextContent('도구: Edit src/retry.ts2분 전'),
    );

    act(() =>
      applyStreamEvent(client, {
        type: 'task',
        task: task({
          id: 'run',
          workflow: 'dev',
          title: 'PAY-12 task',
          status: 'action-required',
          reason: 'approval',
          current: agentRun({ nodeName: 'Implementation' }),
          last: {
            kind: 'approval',
            text: 'Bash: rm -rf dist',
            at: local(13, 17, 59),
          },
          updatedAt: local(13, 17, 59),
        }),
      }),
    );

    await waitFor(() =>
      expect(within(running()).getByRole('link')).toHaveAccessibleName(
        'PAY-12 task, 사용자 응답 대기 · 도구 사용 승인, Implementation, Development',
      ),
    );
    const updated = within(running()).getByRole('link');
    expect(updated).toHaveAttribute('data-attention');
    expect(updated).toHaveTextContent(
      '도구 사용 승인: Bash: rm -rf dist1분 전',
    );
    expect(await tile('확인 필요')).toHaveTextContent(/^확인 필요1$/);
    expect(await tile('진행 중')).toHaveTextContent(/^진행 중0$/);
  });
});

describe('DashboardScreen: loads', () => {
  it('shows quiet placeholders for summary and two cells while loading', async () => {
    setup({ tasks: () => new Promise(() => {}) });

    expect(
      (await tileNow('진행 중')).querySelector('.db-tile-placeholder'),
    ).not.toBeNull();
    expect(
      within(running()).getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
    expect(
      within(history()).getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
  });

  it('keeps error message and allows retry when unable to load task list', async () => {
    let fail = true;
    setup({
      tasks: () =>
        fail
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
          : MIXED,
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('작업 목록을 불러오지 못했습니다');
    expect(alert).toHaveTextContent('Disk error');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));

    expect(await tile('확인 필요')).toHaveTextContent(/^확인 필요1$/);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('narrows summary and task list with workflow filter and reverts to full view', async () => {
    setup({ tasks: MIXED });
    const filter = await screen.findByRole('combobox', {
      name: '워크플로 필터',
    });
    await userEvent.selectOptions(filter, 'pr-review');
    expect(await tile('진행 중')).toHaveTextContent('진행 중0');
    expect(running()).not.toHaveTextContent('PAY-12');
    expect(screen.getByRole('link', { name: '워크플로 열기' })).toHaveAttribute(
      'href',
      '#/workflows/pr-review',
    );
    await userEvent.selectOptions(filter, '');
    expect(await tile('진행 중')).toHaveTextContent('진행 중2');
  });

  it('keeps workflow filter hidden when only one workflow remains and filter disappears', async () => {
    setup({ tasks: MIXED });
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: '워크플로 필터' }),
      'pr-review',
    );
    expect(running()).not.toHaveTextContent('PAY-12');
    stubFetch({
      'GET /api/workflows': WORKFLOWS.slice(1),
      'GET /api/tasks': MIXED,
    });
    act(() => {
      applyStreamEvent(client, { type: 'workflows' });
    });
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull());
    expect(running()).toHaveTextContent('PAY-12');
  });

  it('displays guidance and workflow add button when no workflows exist', async () => {
    setup({ tasks: [], workflows: [] });

    expect(
      await screen.findByRole('heading', {
        name: '첫 워크플로를 만들어 보세요',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: '도우미와 만들기' }),
    ).toHaveAttribute('href', '#/chats');
    expect(screen.getByRole('link', { name: '워크플로 추가' })).toHaveAttribute(
      'href',
      '#/new',
    );
    expect(
      screen.queryByRole('region', { name: '요약' }),
    ).not.toBeInTheDocument();
  });

  it('keeps tasks visible and lists workflows by ID even when workflow list fails to load', async () => {
    setup({
      tasks: [task({ workflow: 'dev', title: 'PAY-12 task' })],
      workflows: () =>
        json(
          {
            error: {
              code: 'INTERNAL',
              reason: 'TEST_ERROR',
              message: 'Disk error',
            },
          },
          500,
        ),
    });

    await waitFor(() =>
      expect(within(running()).getByRole('link')).toHaveAccessibleName(
        'PAY-12 task, 실행 중, dev',
      ),
    );
  });
});
