import type { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TaskRecord } from '@yes-chef/core/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api';
import { queryKeys } from '../api/keys';
import type { Route } from '../router';
import { stubFetch } from '../test/fetch';
import { renderWithClient } from '../test/query';
import { agentRun, task } from '../test/records';
import { HISTORY_PAGE, TaskBoard, type TaskBoardProps } from './TaskBoard';

/**
 * Uses the local computer's time; December 13 at 6:00 PM is the end time, and "today" is determined by the local
 * computer's date.
 */
const NOW = new Date(2026, 11, 13, 18, 0).getTime();
const local = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();

let client: QueryClient;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  client = createQueryClient();
  stubFetch({ 'GET /api/agents': [] });
});

afterEach(() => vi.useRealTimers());

const linkTo = (item: TaskRecord): Route => ({ name: 'home', task: item.id });

function setup(props: Partial<TaskBoardProps> = {}) {
  renderWithClient(<TaskBoard tasks={[]} linkTo={linkTo} {...props} />, client);
}

const running = () => screen.getByRole('region', { name: /^열린 작업/ });
const history = () => screen.getByRole('region', { name: /^작업 히스토리/ });
const cardTitles = () =>
  within(running())
    .getAllByRole('link')
    .map((card) => card.getAttribute('aria-label')?.split(', ')[0]);

function finished(index: number): TaskRecord {
  return task({
    id: `f${index}`,
    title: `Finished ${index}`,
    status: 'finished',
    reason: 'done',
    createdAt: local(1, 0),
    updatedAt: local(1, 0, index),
  });
}

describe('TaskBoard: running', () => {
  it('lists number of unfinished tasks at the top and orders cards by most recent change, with confirmation needed tasks first', () => {
    setup({
      tasks: [
        task({ id: 'a', title: 'Old', updatedAt: local(13, 9) }),
        task({
          id: 'b',
          title: '질문',
          status: 'action-required',
          reason: 'question',
          updatedAt: local(13, 8),
        }),
        task({
          id: 'c',
          title: 'Recent',
          status: 'queued',
          updatedAt: local(13, 11),
        }),
        task({
          id: 'd',
          title: 'Done',
          status: 'finished',
          reason: 'done',
          updatedAt: local(13, 12),
        }),
        task({
          id: 'e',
          title: '승인',
          status: 'action-required',
          reason: 'approval',
          updatedAt: local(13, 10),
        }),
      ],
    });

    expect(running()).toHaveAccessibleName('열린 작업 4');
    expect(cardTitles()).toEqual(['승인', '질문', 'Recent', 'Old']);
  });

  it('keeps model list subscription active regardless of card count and cancels if no open tasks', () => {
    const observers = () =>
      client
        .getQueryCache()
        .find({ queryKey: queryKeys.agents })
        ?.getObserversCount() ?? 0;
    const tasks = Array.from({ length: 20 }, (_, index) =>
      task({ id: String(index), current: agentRun({ model: 'opus' }) }),
    );
    const { rerender } = renderWithClient(
      <TaskBoard tasks={tasks} linkTo={linkTo} />,
      client,
    );
    expect(observers()).toBe(1);
    rerender(<TaskBoard tasks={[finished(1)]} linkTo={linkTo} />);
    expect(observers()).toBe(0);
  });

  it('returns updated order when task changes', () => {
    const tasks = [
      task({ id: 'a', title: '가', updatedAt: local(13, 9) }),
      task({ id: 'b', title: '나', updatedAt: local(13, 10) }),
    ];
    const { rerender } = renderWithClient(
      <TaskBoard tasks={tasks} linkTo={linkTo} />,
      client,
    );
    expect(cardTitles()).toEqual(['나', '가']);

    rerender(
      <TaskBoard
        tasks={[
          { ...tasks[0]!, status: 'action-required', reason: 'review' },
          tasks[1]!,
        ]}
        linkTo={linkTo}
      />,
    );

    expect(cardTitles()).toEqual(['가', '나']);
  });

  it('allows workflow name input on card', () => {
    setup({
      tasks: [task({ workflow: 'dev', current: agentRun() })],
      workflowName: (item) =>
        item.workflow === 'dev' ? 'Development' : undefined,
    });

    expect(within(running()).getByRole('link')).toHaveTextContent(
      'Development',
    );
  });

  it('keeps showing no tasks if no open tasks and lets caller modify that text', () => {
    setup({ tasks: [finished(1)] });
    expect(running()).toHaveAccessibleName('열린 작업 0');
    expect(running()).toHaveTextContent('열린 작업이 없습니다');
  });

  it('returns empty string from caller', () => {
    setup({ tasks: [], runningEmpty: '아직 작업이 없습니다' });
    expect(running()).toHaveTextContent('아직 작업이 없습니다');
  });

  it('keeps both fields silent during loading and shows non-zero count', () => {
    setup({ tasks: undefined });

    expect(running()).toHaveAccessibleName('열린 작업');
    expect(
      within(running()).getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
    expect(
      within(history()).getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
  });
});

describe('TaskBoard: shows task history', () => {
  it('shows completed tasks in order of most recent completion with status, title, end time, duration, and cost', () => {
    setup({
      tasks: [
        task({
          id: 'old',
          title: 'PAY-7 task',
          status: 'finished',
          reason: 'closed',
          createdAt: local(12, 9, 1),
          updatedAt: local(12, 9, 5),
        }),
        task({
          id: 'new',
          title: 'PAY-9 task',
          status: 'finished',
          reason: 'done',
          createdAt: local(13, 13, 41),
          updatedAt: local(13, 14, 2),
          costUsd: 1.1,
        }),
        task({ id: 'open', title: '진행 중' }),
      ],
    });

    expect(history()).toHaveAccessibleName('작업 히스토리 2');
    const rows = within(history()).getAllByRole('link');
    expect(rows.map((row) => row.textContent)).toEqual([
      'PAY-9 task정상 종료14:0221분$1.10',
      'PAY-7 task사용자 종료12. 12. 09:054분',
    ]);
    // Statuses are distinguished by different icons and names.
    expect(within(rows[0]!).getByRole('img', { name: '완료' })).toHaveAttribute(
      'data-tone',
      'green',
    );
    expect(
      within(rows[1]!).getByRole('img', { name: '사용자 종료' }),
    ).toHaveAttribute('data-tone', 'grey');
    expect(rows[0]!.querySelector('time')).toHaveAttribute(
      'datetime',
      local(13, 14, 2),
    );
    expect(rows[0]!.querySelector('time')).toHaveAttribute(
      'title',
      expect.stringMatching(/^종료 시각 2026/),
    );
    expect(within(rows[0]!).getByText('$1.10')).toHaveAttribute(
      'title',
      'API 요금 기준으로 계산한 예상 비용입니다. 구독 요금제를 사용하면 실제 청구 금액과 다를 수 있습니다.',
    );
    expect(within(rows[0]!).getByText('21분')).toHaveAttribute(
      'title',
      '소요 시간',
    );
  });

  it('navigates to task conversation address when row is clicked', async () => {
    setup({ tasks: [finished(1)] });

    await userEvent.click(within(history()).getByRole('link'));

    await waitFor(() => expect(window.location.hash).toBe('#/?task=f1'));
  });

  it('shows a failed outcome and its note in task history', () => {
    setup({
      tasks: [
        { ...finished(1), reason: 'failed', statusMemo: 'Review rejected' },
      ],
    });
    const row = within(history()).getByRole('link');
    expect(within(row).getByRole('img', { name: '실패' })).toHaveAttribute(
      'data-tone',
      'red',
    );
    expect(within(row).getByTitle('Review rejected')).toHaveTextContent(
      'Review rejected',
    );
  });

  it('allows workflow name input on row', () => {
    setup({
      tasks: [finished(1)],
      workflowName: () => 'PR review',
    });

    expect(within(history()).getByRole('link')).toHaveTextContent(
      /^Finished 1정상 종료PR review/,
    );
  });

  it(`shows first ${HISTORY_PAGE} items and increases by ${HISTORY_PAGE} with "load more"`, async () => {
    setup({ tasks: Array.from({ length: 65 }, (_, index) => finished(index)) });

    const rows = () => within(history()).getAllByRole('listitem');
    expect(rows()).toHaveLength(30);
    expect(rows()[0]).toHaveTextContent('Finished 64');

    await userEvent.click(
      within(history()).getByRole('button', { name: '30개 더 보기' }),
    );
    expect(rows()).toHaveLength(60);

    await userEvent.click(
      within(history()).getByRole('button', { name: '5개 더 보기' }),
    );
    expect(rows()).toHaveLength(65);
    expect(
      within(history()).queryByRole('button', { name: /더 보기/ }),
    ).not.toBeInTheDocument();
  });

  it('keeps empty if no tasks are completed', () => {
    setup({ tasks: [task()] });

    expect(history()).toHaveAccessibleName('작업 히스토리 0');
    expect(history()).toHaveTextContent('종료된 작업이 없습니다');
  });
});
