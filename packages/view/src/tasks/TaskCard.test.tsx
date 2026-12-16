import { I18nProvider } from '../i18n';
import type { QueryClient } from '@tanstack/react-query';
import { screen, within } from '@testing-library/react';
import type { TaskRecord } from '@yes-chef/core/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api';
import type { Route } from '../router';
import { stubFetch } from '../test/fetch';
import { renderWithClient } from '../test/query';
import { agentInfo, agentRun, pollingRun, task } from '../test/records';
import { TaskBoard } from './TaskBoard';

/** The card's visual displays this time as it currently appears */
const NOW = Date.parse('2026-12-13T09:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MINUTE = 60_000;

let client: QueryClient;

beforeEach(() => {
  // Only the clock is fixed. The timer remains unchanged to prevent the screen from pausing
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  client = createQueryClient();
  stubFetch({ 'GET /api/agents': [agentInfo()] });
});

afterEach(() => vi.useRealTimers());

function renderCard(
  patch: Partial<TaskRecord> = {},
  {
    to = { name: 'home', task: 't1' },
    workflowName,
  }: { to?: Route; workflowName?: string } = {},
) {
  renderWithClient(
    <TaskBoard
      tasks={[task(patch)]}
      linkTo={() => to}
      workflowName={() => workflowName}
    />,
    client,
  );
  return screen.getByRole('link');
}

/** All cells have values: in the 3rd node (review), the agent is currently using a tool */
const FULL: Partial<TaskRecord> = {
  title: 'PAY-12 task',
  status: 'running',
  createdAt: ago(12 * MINUTE + 10_000),
  current: agentRun({ nodeName: 'Implementation', model: 'opus' }),
  progress: { done: 2, total: 4 },
  last: {
    kind: 'tool',
    text: 'Edit src/payment/retry.ts',
    at: ago(5 * MINUTE),
  },
  costUsd: 0.42,
};

const segments = (card: HTMLElement) =>
  [...card.querySelectorAll('.tk-meter-seg')].map((segment) =>
    segment.getAttribute('data-state'),
  );

describe('returns task card content when value exists', () => {
  it('includes title, status, progress, current node, last event, elapsed time, trigger, model, and cost', async () => {
    const card = renderCard(FULL, { workflowName: 'Payments' });

    expect(card).toHaveTextContent('Payments');
    expect(within(card).getByTitle('PAY-12 task')).toHaveTextContent(
      'PAY-12 task',
    );
    expect(card).toHaveTextContent('실행 중');
    expect(card).toHaveTextContent('Implementation· 3/4');
    expect(segments(card)).toEqual(['done', 'done', 'current', 'rest']);
    expect(card).toHaveTextContent('도구: Edit src/payment/retry.ts5분 전');
    expect(card.querySelector('time')).toHaveAttribute(
      'datetime',
      ago(5 * MINUTE),
    );
    // The model name changes to the name received from the agent list
    expect(await within(card).findByText('Opus')).toHaveAttribute(
      'title',
      '모델',
    );
    expect(within(card).getByText('12분')).toHaveAttribute(
      'title',
      '경과 시간',
    );
    expect(within(card).getByText('직접 트리거')).toBeInTheDocument();
    expect(within(card).getByText('$0.42')).toHaveAttribute(
      'title',
      'API 요금 기준으로 계산한 예상 비용입니다. 구독 요금제를 사용하면 실제 청구 금액과 다를 수 있습니다.',
    );
  });

  it('makes the card a link to open task conversation with name: title, status, current node (and workflow)', () => {
    const card = renderCard(FULL, {
      to: { name: 'workflow', id: 'pay', task: 't7' },
      workflowName: 'Payments',
    });

    expect(card).toHaveAttribute('href', '#/workflows/pay?task=t7');
    expect(card).toHaveAccessibleName(
      'PAY-12 task, 실행 중, Implementation, 4단계 중 3단계, Payments',
    );
    expect(card).toHaveAccessibleDescription(
      /도구:\s?Edit src\/payment\/retry\.ts.*12분.*직접 트리거.*\$0\.42/,
    );
  });

  it('displays task conversation URL in the dashboard view', () => {
    expect(
      renderCard(FULL, { to: { name: 'home', task: 't1' } }),
    ).toHaveAttribute('href', '#/?task=t1');
  });

  it('renders the same saved failure in the current UI language without fetching it again', () => {
    const saved = task({
      ...FULL,
      status: 'stopped',
      reason: 'error',
      error: {
        code: 'CONDITION_RIGHT_MISSING',
        message: 'The comparison value is missing.',
      },
    });
    const board = (
      <TaskBoard
        tasks={[saved]}
        linkTo={() => ({ name: 'home', task: 't1' })}
      />
    );
    const { rerender } = renderWithClient(
      <I18nProvider language="ko">{board}</I18nProvider>,
      client,
    );
    expect(screen.getByRole('link')).toHaveAccessibleDescription(
      /비교값이 없습니다/,
    );
    rerender(<I18nProvider language="en">{board}</I18nProvider>);
    expect(screen.getByRole('link')).toHaveAccessibleDescription(
      /The comparison value is missing/,
    );
    expect(screen.queryByText('비교값이 없습니다.')).not.toBeInTheDocument();
  });

  it('highlights required confirmation with status and reason, and text in reason color', () => {
    const card = renderCard({
      ...FULL,
      status: 'stopped',
      reason: 'error',
      error: {
        code: 'CONDITION_RIGHT_MISSING',
        message: 'The comparison value is missing.',
      },
    });

    expect(card).toHaveAttribute('data-attention');
    expect(card).toHaveAttribute('data-tone', 'red');
    expect(within(card).getByTitle('비교값이 없습니다.')).toHaveTextContent(
      '비교값이 없습니다.',
    );
    expect(card).toHaveTextContent('실행 오류');
    expect(card).toHaveAccessibleName(/^PAY-12 task, 중단 · 실행 오류, /);
    expect(card).toHaveAccessibleDescription(/비교값이 없습니다./);
  });

  it('keeps brief action instructions for pending responses and does not repeat the last message', () => {
    const message = 'Include canceled orders?';
    const card = renderCard({
      ...FULL,
      status: 'action-required',
      reason: 'question',
      last: { kind: 'text', text: message, at: ago(MINUTE) },
    });
    expect(within(card).getByText('답변 필요')).toHaveAttribute(
      'title',
      '사용자 응답 대기 · 질문',
    );
    expect(within(card).getAllByText(message)).toHaveLength(1);
    expect(card).toHaveAccessibleDescription(new RegExp(message.slice(0, -1)));
  });

  it('does not highlight in-progress tasks', () => {
    expect(renderCard(FULL)).not.toHaveAttribute('data-attention');
  });

  it('shows a polling node as running with its elapsed time and no attention marker', () => {
    const card = renderCard({ status: 'running', current: pollingRun() });

    expect(card).not.toHaveAttribute('data-attention');
    expect(card).toHaveAttribute('data-tone', 'blue');
    expect(card).toHaveTextContent('실행 중');
    expect(card).toHaveTextContent('Wait');
    expect(within(card).getByTitle('경과 시간')).toBeInTheDocument();
    expect(card.querySelector('.tk-card-reason')).toBeNull();
  });

  it('keeps count of completed nodes at current position and empty cell', () => {
    const card = renderCard({
      ...FULL,
      status: 'action-required',
      reason: 'review',
      current: agentRun({ nodeName: 'Implementation', done: true }),
      progress: { done: 3, total: 4 },
    });

    expect(card).toHaveTextContent('Implementation· 3/4');
    expect(segments(card)).toEqual(['done', 'done', 'done', 'rest']);
  });

  it('draws a continuous bar instead of cells when nodes exceed 12', () => {
    const card = renderCard({ ...FULL, progress: { done: 6, total: 13 } });

    const meter = card.querySelector('.tk-meter')!;
    expect(meter).toHaveAttribute('data-continuous');
    expect(meter.querySelectorAll('.tk-meter-seg')).toHaveLength(0);
    expect(
      parseFloat(
        meter.querySelector<HTMLElement>('.tk-meter-fill')!.style.width,
      ),
    ).toBeCloseTo((6 / 13) * 100, 3);
    expect(card).toHaveTextContent('7/13');
  });

  it('draws cells when nodes reach 12', () => {
    const card = renderCard({ ...FULL, progress: { done: 0, total: 12 } });

    expect(segments(card)).toHaveLength(12);
    expect(segments(card)[0]).toBe('current');
  });

  it('returns screen as viewed when agent text is empty (A2UI only)', () => {
    const card = renderCard({
      ...FULL,
      last: { kind: 'text', text: '', at: ago(30_000) },
    });

    expect(card).toHaveTextContent('에이전트: A2UI 화면 표시방금');
  });

  it('lists model ID unchanged when model not in model list', () => {
    const card = renderCard({
      ...FULL,
      current: agentRun({ model: 'claude-sonnet-9' }),
    });

    expect(within(card).getByText('claude-sonnet-9')).toBeInTheDocument();
  });

  it('formats cost below $0.01 as <$0.01', () => {
    const card = renderCard({ ...FULL, costUsd: 0.004 });

    expect(within(card).getByText('<$0.01')).toBeInTheDocument();
  });

  it('labels task trigger type for tasks created by cron or CLI', () => {
    const card = renderCard({
      ...FULL,
      trigger: { id: 'nightly', on: 'cron' },
    });

    expect(within(card).getByText('Cron')).toBeInTheDocument();
  });
});

describe('returns task card when value is missing', () => {
  it('keeps the cell hidden if no progress, last event, cost, or model is present', () => {
    const card = renderCard({
      title: 'PR 9',
      createdAt: ago(45_000),
      current: agentRun({ nodeName: 'Review' }),
    });

    expect(card.querySelector('.tk-meter')).toBeNull();
    expect(card).toHaveTextContent('Review');
    expect(card).not.toHaveTextContent('/');
    expect(card.querySelector('time')).toBeNull();
    expect(card).not.toHaveTextContent('$');
    expect(card.querySelector('.tk-card-meta')).toHaveTextContent(
      /^45초직접 트리거$/,
    );
    expect(card).toHaveAccessibleName('PR 9, 실행 중, Review');
    expect(card).not.toHaveTextContent('PR review');
  });

  it('hides the progress bar if no standing node', () => {
    const card = renderCard({
      status: 'queued',
      current: null,
      progress: { done: 0, total: 3 },
    });

    expect(card.querySelector('.tk-meter')).toBeNull();
    expect(card).toHaveAccessibleName('PR 123, 실행 대기');
  });
});
