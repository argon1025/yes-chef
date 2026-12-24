import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  CronPreview,
  CronStatus,
  TriggerDefinition,
} from '@yes-chef/core/api';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../api';
import { applyStreamEvent } from '../../api/sync';
import { indexPlugins } from '../../plugins/model';
import { stubFetch, type FakeRequest } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import { pluginList, workflowDefinition } from '../../test/records';
import { triggerNodeId } from '../../workflow';
import { useWorkflowTriggers } from './TriggerControl';

const at = (hour: number, minute: number) =>
  new Date(2026, 11, 24, hour, minute).toISOString();
const trigger: TriggerDefinition = {
  id: 'watch',
  name: 'PR 확인',
  on: 'cron',
  cron: '*/10 * * * *',
  from: { values: ['PR-1'] },
};
const state: CronStatus = {
  trigger: 'watch',
  pause: null,
  lastRunAt: at(14, 0),
  nextRunAt: at(14, 10),
  runningAt: null,
  recent: [
    { scheduledAt: at(13, 40), result: { kind: 'completed', created: 2 } },
    {
      scheduledAt: at(13, 50),
      result: {
        kind: 'failed',
        created: 0,
        failed: 1,
        error: { code: 'CRON_FAILED', message: 'PR 서비스 연결 실패' },
      },
    },
    { scheduledAt: at(14, 0), result: { kind: 'completed', created: 0 } },
  ],
};
const once: CronPreview = {
  pause: { startAt: at(14, 4), endAt: at(14, 20) },
  count: 1,
  more: false,
  firstAt: at(14, 10),
};
const hold: CronPreview = {
  pause: { startAt: at(14, 4), endAt: null },
  count: null,
  more: false,
  firstAt: null,
};
const path = '/api/workflows/review/triggers/watch/cron';

function Card() {
  const { control, renderTrigger, dialog } = useWorkflowTriggers({
    workflowId: 'review',
    definition: workflowDefinition({ triggers: [trigger] }),
    plugins: indexPlugins(pluginList()),
  });
  return (
    <>
      {control}
      {renderTrigger(triggerNodeId(trigger.id))}
      {dialog}
    </>
  );
}

function setup(status = state) {
  const requests = stubFetch({
    'GET /api/workflows/review/cron': [status],
    [`POST ${path}/preview`]: ({ body }: FakeRequest) => {
      const { period } = body as { period: string | CronPreview['pause'] };
      if (
        period === 'hold' ||
        (typeof period === 'object' && period.endAt === null)
      )
        return hold;
      if (period === 'hour')
        return {
          ...once,
          pause: { startAt: at(14, 4), endAt: at(15, 4) },
          count: 6,
        };
      if (period === 'today') return { ...once, count: 0, firstAt: null };
      if (typeof period === 'object')
        return { ...once, pause: period, count: 4, firstAt: at(14, 30) };
      return once;
    },
    [`PUT ${path}/pause`]: ({ body }: FakeRequest) => {
      const { pause } = body as Pick<CronStatus, 'pause'>;
      return {
        ...status,
        pause,
        nextRunAt: pause ? pause.endAt : state.nextRunAt,
      };
    },
  });
  const client = createQueryClient();
  renderWithClient(<Card />, client);
  return {
    client,
    requests,
    writes: () =>
      requests.filter((req) => req.method === 'PUT').map((req) => req.body),
  };
}

const button = (name: string) => screen.findByRole('button', { name });
const open = async () => userEvent.click(await button('건너뛰기'));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(at(14, 4)));
});
afterEach(() => {
  vi.useRealTimers();
});

it('shows real run times, exposes all outcomes on hover and gives keyboard access to history', async () => {
  const { requests } = setup();
  expect(await screen.findByText('4분 전')).toBeVisible();
  expect(screen.getByText('6분 후')).toBeVisible();
  expect(screen.getByRole('button', { name: '바로 실행' })).toBeDisabled();
  expect(screen.queryByText('작업 0건')).not.toBeInTheDocument();
  const history = screen.getByRole('img', { name: '최근 실행 기록 3회' });
  expect(history.children).toHaveLength(18);
  for (const [kind, expected] of [
    ['failed', 'PR 서비스 연결 실패'],
    ['made', '작업 2건 생성'],
    ['empty', '작업 0건'],
  ] as const) {
    fireEvent.pointerEnter(history.querySelector(`[data-kind="${kind}"]`)!);
    expect(screen.getByRole('tooltip')).toHaveTextContent(expected);
  }
  fireEvent.mouseLeave(history);
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  fireEvent.focus(history);
  fireEvent.keyDown(history, { key: 'ArrowLeft' });
  expect(screen.getByRole('tooltip')).toHaveTextContent('실행 실패');
  fireEvent.keyDown(history, { key: 'Home' });
  expect(screen.getByRole('tooltip')).toHaveTextContent('작업 2건 생성');
  fireEvent.keyDown(history, { key: 'Escape' });
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  expect(requests.map((r) => r.url)).toEqual(['/api/workflows/review/cron']);
});

it('updates the right Cron over the stream even without a task, keeping the last real run on a skip', async () => {
  const { client, requests } = setup();
  await screen.findByText('4분 전');
  const push = (workflow: string, status: CronStatus) =>
    act(() => applyStreamEvent(client, { type: 'cron', workflow, status }));
  const running = { ...state, runningAt: at(14, 4) };
  push('other', running);
  push('review', { ...running, trigger: 'elsewhere' });
  expect(screen.queryByText('실행 중')).not.toBeInTheDocument();
  push('review', running);
  await screen.findByText('실행 중');
  push('review', {
    ...state,
    recent: [
      ...state.recent,
      { scheduledAt: at(14, 4), result: { kind: 'skipped', reason: 'busy' } },
    ],
  });
  await screen.findByText('4분 전');
  fireEvent.focus(screen.getByRole('img', { name: '최근 실행 기록 4회' }));
  expect(screen.getByRole('tooltip')).toHaveTextContent(
    '이전 예약이 실행 중입니다.',
  );
  expect(requests).toHaveLength(1);
});

it('applies the previewed time range, rejects an empty window and allows cancelling', async () => {
  const { writes } = setup();
  await open();
  const dialog = within(screen.getByRole('dialog'));
  await dialog.findByText('자동 실행 1회 중단');
  expect(dialog.getByText('비활성화 기간')).toBeVisible();
  await userEvent.click(await button('1시간'));
  await dialog.findByText('자동 실행 6회 중단');
  await userEvent.click(await button('오늘까지'));
  await dialog.findByText('오늘은 남은 예약이 없습니다.');
  expect(await button('적용')).toBeDisabled();
  await userEvent.click(await button('취소'));
  expect(writes()).toEqual([]);
  await open();
  await screen.findByText('자동 실행 1회 중단');
  await userEvent.click(await button('적용'));
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  );
  expect(writes()).toEqual([{ pause: once.pause, firstAt: once.firstAt }]);
  expect(await button('14:20까지 정지')).toBeEnabled();
});

it('handles an indefinite pause and explicit resume on the same trigger', async () => {
  const { writes } = setup();
  await open();
  await userEvent.click(await button('일시정지'));
  expect(await screen.findByText('직접 재개할 때까지')).toBeVisible();
  await userEvent.click(await button('지금 일시정지'));
  expect(await screen.findByText('일시정지 중')).toBeVisible();
  await userEvent.click(await button('재개'));
  await userEvent.click(await button('지금 재개'));
  expect(await button('건너뛰기')).toBeEnabled();
  expect(writes()).toEqual([{ pause: hold.pause }, { pause: null }]);
});

it('keeps invalid local dates out of the preview and saves a valid custom interval', async () => {
  const { writes } = setup();
  await open();
  await screen.findByText('자동 실행 1회 중단');
  await userEvent.click(await button('직접 지정'));
  const start = screen.getByLabelText('시작 시각');
  const end = screen.getByLabelText('종료 시각');
  fireEvent.change(start, { target: { value: '14:30' } });
  expect(await button('적용')).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent(
    '종료 시각을 시작 시각보다 늦게 설정하세요.',
  );
  fireEvent.change(end, { target: { value: '15:05' } });
  await screen.findByText('자동 실행 4회 중단');
  await userEvent.click(await button('적용'));
  await waitFor(() =>
    expect(writes()).toEqual([
      { pause: { startAt: at(14, 30), endAt: at(15, 5) }, firstAt: at(14, 30) },
    ]),
  );
});
