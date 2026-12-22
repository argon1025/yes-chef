import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TaskRecord } from '@yes-chef/core/api';
import { expect, it, vi } from 'vitest';
import { createQueryClient } from '../../api';
import { queryKeys } from '../../api/keys';
import { stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  agentRun,
  reviewDefinition,
  task,
  taskDetail,
  workflowDefinition,
  workflowSummary,
} from '../../test/records';
import { DashboardScreen } from './DashboardScreen';

const flow = workflowSummary();
const other = workflowSummary({ id: 'build', name: 'Build' });

function setup(tasks: TaskRecord[], workflows = [flow]) {
  const client = createQueryClient();
  client.setQueryData(queryKeys.workflows.list, workflows);
  client.setQueryData(queryKeys.tasks.list(), tasks);
  renderWithClient(<DashboardScreen />, client);
  return (next: TaskRecord[]) =>
    act(() => {
      client.setQueryData(queryKeys.tasks.list(), next);
    });
}

const records = (count: number, patch: Partial<TaskRecord>) =>
  Array.from({ length: count }, (_, index) => {
    const id = `${patch.reason ?? patch.status}-${index}`;
    const timestamp = new Date(Date.UTC(2026, 11, 11, 1, index)).toISOString();
    return task({
      ...patch,
      id,
      title: id,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  });

const section = (name: string) => within(screen.getByRole('region', { name }));
const click = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));

it('offers workflow creation on the first visit', () => {
  setup([], []);
  expect(screen.getByRole('link', { name: '도우미와 만들기' })).toHaveAttribute(
    'href',
    '#/chats',
  );
  expect(screen.getByRole('link', { name: '워크플로 추가' })).toHaveAttribute(
    'href',
    '#/new',
  );
  expect(screen.queryByRole('combobox')).toBeNull();
});

it('explains both empty lists until the first task arrives', async () => {
  const update = setup([], [flow, other]);
  expect(screen.getByRole('link', { name: other.name })).toHaveAttribute(
    'href',
    '#/workflows/build',
  );
  for (const name of ['확인 필요', '현재 진행 중', '최근 결과']) {
    expect(section(name).getByText('0')).toBeVisible();
    expect(section(name).queryByRole('link')).toBeNull();
  }
  expect(section('워크플로 현황').getAllByRole('link')).toHaveLength(2);
  const inbox = section('확인 필요');
  const active = section('현재 진행 중');
  expect(inbox.getByText('확인할 작업이 없습니다')).toBeVisible();
  expect(inbox.getByText(/답변이나 승인이 필요한 작업/)).toBeVisible();
  expect(active.getByText('진행 중인 작업이 없습니다')).toBeVisible();
  expect(active.getByText(/워크플로가 시작되면/)).toBeVisible();
  await update([
    task(),
    task({ id: 't2', status: 'action-required', reason: 'question' }),
  ]);
  await waitFor(() =>
    expect(active.queryByText(/워크플로가 시작되면/)).toBeNull(),
  );
  expect(inbox.queryByText(/답변이나 승인이 필요한 작업/)).toBeNull();
});

it('loads past runs only after expanding the card and keeps the task title linked', async () => {
  const record = task({
    title: 'Investigate',
    current: agentRun(),
    progress: { done: 1, total: 3 },
  });
  const requests = stubFetch({
    ['GET /api/tasks/' + record.id]: {
      ...taskDetail(record),
      runs: [
        {
          ...agentRun({ nodeName: 'Collect changes', run: 'before' }),
          status: 'done',
          endedAt: record.updatedAt,
        },
      ],
    },
  });
  setup([record]);
  expect(requests).toHaveLength(0);
  const active = section('현재 진행 중');
  const expand = active.getByRole('button', { name: /Investigate/ });
  expect(expand).toHaveAttribute('aria-expanded', 'false');
  expect(active.getByText(flow.name)).toBeVisible();
  expect(active.queryByText('Review')).toBeNull();
  expect(active.queryByText('실행 시간')).toBeNull();
  await userEvent.click(expand);
  expect(await active.findByText('Collect changes')).toBeVisible();
  expect(active.getByText('상태').nextElementSibling).toHaveTextContent(
    '실행 중',
  );
  expect(active.getByText('실행 시간')).toBeVisible();
  const steps = active.getByRole('list', { name: '실행 단계' });
  expect(steps.querySelector('[aria-current=step]')).toHaveTextContent(
    'Review',
  );
  expect(active.getByRole('link', { name: 'Investigate' })).toHaveAttribute(
    'href',
    '#/workflows/pr-review/tasks/' + record.id,
  );
  await userEvent.click(expand);
  expect(steps).not.toBeInTheDocument();
  expect(requests).toHaveLength(1);
});

it('shows the resolved branch with completed, current and remaining steps', async () => {
  const record = task({
    current: agentRun({
      node: 'n3',
      nodeName: 'Fix',
      run: 'next',
      agent: 'codex',
    }),
    progress: { done: 2, total: 4 },
  });
  stubFetch({
    ['GET /api/tasks/' + record.id]: {
      ...taskDetail(record),
      definition: reviewDefinition(),
      runs: [
        {
          ...agentRun({ node: 'n1', nodeName: 'Review', run: 'first' }),
          status: 'done',
          endedAt: record.updatedAt,
        },
        {
          ...agentRun({
            type: 'switch',
            node: 'n2',
            nodeName: 'Is it mine',
            run: 'branch',
          }),
          status: 'done',
          endedAt: record.updatedAt,
        },
      ],
    },
  });
  setup([record]);
  const live = section('현재 진행 중');
  await userEvent.click(live.getByRole('button', { name: /PR 123/ }));
  const steps = await live.findByRole('list', { name: '실행 단계' });
  const list = within(steps).getAllByRole('listitem');
  expect(list).toHaveLength(4);
  expect(steps.querySelector('li:first-child path')).toBeNull();
  expect(list[2]).toHaveAttribute('aria-current', 'step');
  expect(list[2]).toHaveTextContent('Fix');
  expect(list[3]).toHaveTextContent('Report');
  expect(
    [...steps.querySelectorAll('path')].map((p) =>
      p.getAttribute('d')?.includes('C'),
    ),
  ).toEqual([false, true, false]);
  expect(live.getByText('50%')).toBeVisible();
  expect(live.queryByText(/Claude|Codex/i)).toBeNull();
  expect(
    live.getByRole('article').querySelector('[data-agent-icon]'),
  ).toBeNull();
});

it('keeps consecutive decisions on two tracks without listing unselected outcomes', async () => {
  const record = task({
    current: agentRun({ run: 'final', node: 'n4', nodeName: 'Report' }),
  });
  const completed = [
    ['n1', 'Review', 'agent'],
    ['n2', 'Service', 'switch'],
    ['n3', 'Check payment', 'agent'],
    ['priority', 'Priority', 'switch'],
  ].map(([node, nodeName, type]) => ({
    node,
    nodeName,
    type,
    run: node,
    status: 'done',
    startedAt: record.createdAt,
    endedAt: record.updatedAt,
  }));
  stubFetch({
    ['GET /api/tasks/' + record.id]: {
      ...taskDetail(record),
      runs: completed,
      definition: reviewDefinition(),
    },
  });
  setup([record]);
  const live = section('현재 진행 중');
  await userEvent.click(live.getByRole('button', { name: /PR 123/ }));
  const steps = await live.findByRole('list', { name: '실행 단계' });
  const paths = [...steps.querySelectorAll('path')].map((path) =>
    path.getAttribute('d'),
  );
  expect(within(steps).queryByText('Review')).toBeNull();
  expect(steps.querySelector('li:first-child path')).not.toBeNull();
  expect(within(steps).getAllByRole('listitem')[0]).toHaveAttribute(
    'aria-posinset',
    '2',
  );
  expect(paths).toHaveLength(4);
  expect(paths[0]).toBe('M9 0 V34');
  expect(paths[1]).toMatch(/^M9 .*C.*21 34$/);
  expect(paths[3]).toMatch(/^M21 .*C.*9 34$/);
  expect(steps.querySelector('[aria-current=step]')).toHaveTextContent(
    'Report',
  );
});

async function openTimeline() {
  const client = createQueryClient();
  const nodes = Array.from({ length: 6 }, (_, i) => ({
    ...workflowDefinition().nodes[0]!,
    id: 'n' + i,
    name: 'Step ' + i,
  }));
  const definition = workflowDefinition({
    start: nodes[0]!.id,
    nodes,
    edges: nodes
      .slice(1)
      .map((node, i) => ({ from: nodes[i]!.id, to: node.id })),
  });
  const runs = nodes.map(({ id, name }) =>
    agentRun({ node: id, nodeName: name, run: id }),
  );
  const advance = (index: number) => {
    const record = task({ current: runs[index] });
    client.setQueryData(queryKeys.tasks.list(), [record]);
    client.setQueryData(queryKeys.tasks.detail(record.id), {
      ...taskDetail(record),
      definition,
      runs: runs
        .slice(0, index)
        .map((run) => ({ ...run, status: 'done', endedAt: record.updatedAt })),
    });
  };
  client.setQueryData(queryKeys.workflows.list, [flow]);
  advance(0);
  renderWithClient(<DashboardScreen />, client);
  const live = section('현재 진행 중');
  await userEvent.click(live.getByRole('button', { name: /PR 123/ }));
  const timeline = await live.findByRole('list', { name: '실행 단계' });
  return { timeline, advance };
}

it('slides the departing step out without replacing the visible rows or announcing it twice', async () => {
  const { timeline, advance } = await openTimeline();
  const second = within(timeline).getByText('Step 1');
  const connector = second.closest('li')!.querySelector('path');
  expect(connector).toHaveAttribute('d', 'M9 0 V34');
  const motion = { onfinish: null as (() => void) | null, cancel: vi.fn() };
  const animate = vi.fn(() => motion);
  Object.defineProperty(timeline, 'animate', { value: animate });
  let reduced = false;
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  try {
    await act(async () => advance(2));
    await waitFor(() => expect(animate).toHaveBeenCalledTimes(1));
    expect(within(timeline).getByText('Step 0').closest('li')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    expect(within(timeline).getAllByRole('listitem')).toHaveLength(4);
    expect(within(timeline).getByText('Step 1')).toBe(second);
    act(() => motion.onfinish?.());
    expect(within(timeline).queryByText('Step 0')).toBeNull();
    expect(second.closest('li')!.querySelector('path')).toBe(connector);
    await act(async () => advance(3));
    await waitFor(() => expect(animate).toHaveBeenCalledTimes(2));
    reduced = true;
    await act(async () => advance(1));
    await waitFor(() =>
      expect(timeline.querySelector('[aria-current]')).toHaveTextContent(
        'Step 1',
      ),
    );
    expect(motion.onfinish).toBeNull();
    expect(animate).toHaveBeenCalledTimes(2);
    expect(timeline.querySelector('li[aria-hidden]')).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('fades only the ends that lead to hidden steps as the four-step window moves', async () => {
  const { timeline, advance } = await openTimeline();
  expect(timeline.querySelector('li:first-child path')).toBeNull();
  expect(timeline.querySelector('li:last-child line')).not.toBeNull();
  expect(within(timeline).getAllByRole('listitem')).toHaveLength(4);
  await act(async () => advance(2));
  expect(await within(timeline).findByText('Step 4')).toBeVisible();
  expect(timeline.querySelector('li:first-child path')).not.toBeNull();
  expect(timeline.querySelector('li:last-child line')).not.toBeNull();
  expect(within(timeline).getAllByRole('listitem')[1]).toHaveAttribute(
    'aria-current',
    'step',
  );
  await act(async () => advance(5));
  expect(await within(timeline).findByText('Step 5')).toBeVisible();
  expect(timeline.querySelector('li:first-child path')).not.toBeNull();
  expect(timeline.querySelector('li:last-child line')).toBeNull();
  expect(within(timeline).getAllByRole('listitem')).toHaveLength(4);
});

it('stops at unresolved branches and advances without replacing the whole timeline', async () => {
  const record = task({
    current: agentRun({ run: 'first' }),
    progress: { done: 0, total: 4 },
  });
  const client = createQueryClient();
  const def = reviewDefinition();
  const key = queryKeys.tasks.detail(record.id);
  client.setQueryData(queryKeys.workflows.list, [flow]);
  client.setQueryData(queryKeys.tasks.list(), [record]);
  client.setQueryData(key, { ...taskDetail(record), definition: def });
  renderWithClient(<DashboardScreen />, client);
  const live = section('현재 진행 중');
  await userEvent.click(live.getByRole('button', { name: /PR 123/ }));
  const timeline = await live.findByRole('list', { name: '실행 단계' });
  const first = within(timeline).getByTitle('Review').closest('li');
  expect(first).toHaveAttribute('aria-current', 'step');
  expect(within(timeline).getAllByRole('listitem')).toHaveLength(2);
  expect(within(timeline).queryByText('Fix')).toBeNull();
  const next = task({
    ...record,
    current: agentRun({
      type: 'switch',
      node: 'n2',
      nodeName: 'Is it mine',
      run: 'branch',
    }),
    progress: { done: 1, total: 4 },
  });
  await act(async () => {
    client.setQueryData(queryKeys.tasks.list(), [next]);
    client.setQueryData(key, {
      ...taskDetail(next),
      definition: def,
      runs: [{ ...record.current, status: 'done', endedAt: record.updatedAt }],
    });
  });
  expect(await live.findByText('25%')).toBeVisible();
  expect(first).toBeInTheDocument();
  expect(first).not.toHaveAttribute('aria-current');
  expect(timeline.querySelector('[aria-current=step]')).toHaveTextContent(
    'Is it mine',
  );
  expect(timeline.querySelector('path')?.getAttribute('d')).not.toContain('C');
});

it('groups running, queued and paused work without showing a second count in the header', () => {
  setup([
    task({
      id: 'pause',
      title: 'Restart',
      status: 'stopped',
      reason: 'interrupted',
      statusMemo: 'Waiting for restart',
    }),
    task({ id: 'queue', title: 'Next', status: 'queued' }),
    task({
      id: 'run',
      title: 'Check',
      current: agentRun(),
      progress: { done: 1, total: 4 },
    }),
  ]);
  expect(section('확인 필요').getByText('0')).toBeVisible();
  const live = section('현재 진행 중');
  expect(
    live.getAllByRole('link').map((link) => link.getAttribute('href')),
  ).toEqual(
    ['run', 'queue', 'pause'].map((id) => '#/workflows/pr-review/tasks/' + id),
  );
  expect(live.getByText('25%')).toBeVisible();
  expect(live.queryByText(/실행 중|실행 대기|일시정지/)).toBeNull();
  expect(
    live.getByRole('button', { name: /Next/ }),
  ).toHaveAccessibleDescription('실행 대기');
  expect(
    live.getByRole('button', { name: /Restart/ }),
  ).toHaveAccessibleDescription('일시정지');
  expect(live.getAllByText(flow.name)).toHaveLength(3);
  expect(section('최근 결과').getByText('0')).toBeVisible();
});

it('paginates each section independently and corrects a page after a stream update', async () => {
  const workflows = Array.from({ length: 9 }, (_, i) =>
    workflowSummary({ id: 'flow' + i, name: 'Flow ' + i }),
  );
  const patch = { workflow: 'flow0' };
  const requests = records(5, {
    ...patch,
    status: 'action-required',
    reason: 'review',
  });
  const running = records(6, { ...patch, status: 'running' });
  const done = records(7, { ...patch, status: 'finished', reason: 'done' });
  const update = setup([...requests, ...running, ...done], workflows);
  expect(section('확인 필요').getAllByRole('link')).toHaveLength(4);
  expect(section('현재 진행 중').getAllByRole('link')).toHaveLength(4);
  expect(section('워크플로 현황').getAllByRole('link')).toHaveLength(8);
  expect(section('최근 결과').queryByText('done-0')).toBeNull();
  await click('확인 필요 2페이지');
  await click('현재 진행 중 다음 페이지');
  await click('워크플로 현황 2페이지');
  await click('최근 결과 2페이지');
  expect(section('확인 필요').getByText('review-4')).toBeVisible();
  expect(section('현재 진행 중').getByText('running-5')).toBeVisible();
  expect(section('워크플로 현황').getByText('Flow 8')).toBeVisible();
  expect(section('최근 결과').getByText('done-0')).toBeVisible();
  expect(
    screen.getByRole('button', { name: '최근 결과 다음 페이지' }),
  ).toBeDisabled();
  await update([...requests, ...running, ...done.slice(1)]);
  expect(await screen.findByText('done-6')).toBeVisible();
  expect(
    screen.queryByRole('navigation', { name: '최근 결과 페이지' }),
  ).toBeNull();
  expect(section('확인 필요').getByText('review-4')).toBeVisible();
});

it('groups only matching input questions and keeps each task addressable', async () => {
  const composition = {
    question: 'Where to deploy?',
    schema: { type: 'string', enum: ['Test', 'Production'] },
  };
  const repeated = records(9, {
    status: 'action-required',
    reason: 'question',
    current: agentRun({ composition }),
  });
  const single = task({
    status: 'action-required',
    reason: 'question',
    current: agentRun({
      composition: {
        ...composition,
        schema: { type: 'string', enum: ['Staging'] },
      },
    }),
  });
  const approval = task({
    id: 'approval',
    title: 'Permission',
    status: 'action-required',
    reason: 'approval',
    current: agentRun({
      approval: {
        id: 'p',
        tool: 'Bash',
        input: { command: 'private command' },
      },
    }),
  });
  const update = setup([...repeated, single, approval]);
  const requests = section('확인 필요');
  expect(requests.queryByText(/private command/)).toBeNull();
  expect(requests.getByText('PR 123')).toBeVisible();
  await userEvent.click(requests.getByRole('button', { name: /9건/ }));
  expect(requests.getAllByRole('link')).toHaveLength(6);
  await click('묶인 질문 3페이지');
  expect(requests.getByRole('link', { name: /question-8/ })).toHaveAttribute(
    'href',
    '#/workflows/pr-review/tasks/question-8',
  );
  await click('승인 필요 1건');
  expect(requests.getAllByRole('link')).toHaveLength(1);
  expect(requests.getByText(/Bash 사용 요청/)).toBeVisible();
  await update(repeated);
  expect(await requests.findByText('9건')).toBeVisible();
  expect(requests.queryByRole('group', { name: '확인 유형' })).toBeNull();
});

it('limits the overview to workflow links and recent result filters', async () => {
  const done = records(8, { status: 'finished', reason: 'done' });
  const failed = task({
    id: 'failure',
    title: 'Broken build',
    workflow: 'build',
    status: 'finished',
    reason: 'failed',
  });
  const update = setup([...done, failed], [flow, other]);
  const overview = section('워크플로 현황');
  expect(overview.getAllByRole('link')).toHaveLength(2);
  expect(overview.queryByText(/확인 필요|현재 진행 중|히스토리/)).toBeNull();
  expect(overview.queryByRole('group')).toBeNull();
  expect(overview.getByRole('link', { name: other.name })).toHaveAttribute(
    'href',
    '#/workflows/build',
  );
  await click('최근 결과 2페이지');
  await click('Build 결과만 보기');
  expect(
    section('최근 결과').getByRole('combobox', { name: '최근 결과 워크플로' }),
  ).toHaveValue('build');
  const table = within(screen.getByRole('table', { name: '최근 결과' }));
  expect(
    table.getAllByRole('columnheader').map((cell) => cell.textContent),
  ).toEqual(['작업명', '워크플로', '결과', '종료 시각']);
  expect(table.getByRole('link', { name: 'Broken build' })).toHaveAttribute(
    'href',
    '#/workflows/build/history/failure',
  );
  expect(table.getByRole('cell', { name: 'Build' })).toBeVisible();
  expect(table.getByRole('cell', { name: '실패' })).toBeVisible();
  expect(
    screen.queryByRole('navigation', { name: '최근 결과 페이지' }),
  ).toBeNull();
  await userEvent.click(
    section('최근 결과').getByRole('button', { name: '필터 해제' }),
  );
  const status = section('최근 결과').getByRole('combobox', {
    name: '최근 결과 상태',
  });
  expect(
    within(status).getByRole('option', { name: '실패 (1)' }),
  ).toBeEnabled();
  await userEvent.selectOptions(status, 'failed');
  expect(section('최근 결과').getByText('Broken build')).toBeVisible();
  expect(section('최근 결과').queryByText('done-7')).toBeNull();
  await update(done);
  expect(await section('최근 결과').findByText('done-7')).toBeVisible();
  expect(section('현재 진행 중').getByText('0')).toBeVisible();
});

it('groups finished tasks by local date and filters the list without changing the calendar', async () => {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const today = midnight.toISOString();
  const yesterday = new Date(midnight.getTime() - 1).toISOString();
  const done = records(25, { status: 'finished', reason: 'done' }).map(
    (row) => ({ ...row, updatedAt: yesterday }),
  );
  const failed = task({
    id: 'bad',
    title: 'Broken build',
    status: 'finished',
    reason: 'failed',
    updatedAt: today,
  });
  const closed = task({
    id: 'stop',
    title: 'Aborted',
    status: 'finished',
    reason: 'closed',
    updatedAt: today,
  });
  const update = setup([
    ...done,
    failed,
    closed,
    task({ id: 'running', updatedAt: today }),
  ]);
  const recent = section('최근 결과');
  const calendar = within(
    recent.getByRole('group', { name: '날짜별 작업 결과' }),
  );
  const latest = calendar.getByRole('button', { name: /작업 2건/ });
  const previous = calendar.getByRole('button', { name: /작업 25건/ });
  expect(latest).toHaveAttribute('data-level', '2');
  expect(previous).toHaveAttribute('data-level', '4');
  expect(calendar.getAllByRole('button')).toHaveLength(2);
  await userEvent.hover(latest);
  const tip = screen.getByRole('tooltip');
  expect(tip).toHaveTextContent('실패 1');
  expect(tip).toHaveTextContent('사용자 종료 1');
  await userEvent.unhover(latest);
  expect(screen.queryByRole('tooltip')).toBeNull();

  await click('최근 결과 2페이지');
  await userEvent.click(latest);
  expect(latest).toHaveAttribute('aria-pressed', 'true');
  expect(recent.getAllByRole('link')).toHaveLength(2);
  expect(recent.getByText('실패')).toBeVisible();
  expect(recent.getByText('사용자 종료')).toBeVisible();
  expect(previous).toBeVisible();
  await userEvent.keyboard('{ArrowLeft}');
  expect(previous).toHaveFocus();
  await userEvent.keyboard('{ArrowRight}');
  expect(latest).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('tooltip')).toBeNull();
  await userEvent.click(previous);
  expect(recent.getAllByText('성공')).toHaveLength(6);
  expect(recent.queryByText('Broken build')).toBeNull();
  await click('날짜 필터 해제');
  expect(recent.getByText('Broken build')).toBeVisible();

  await userEvent.click(latest);
  await userEvent.selectOptions(
    recent.getByRole('combobox', { name: '최근 결과 상태' }),
    'failed',
  );
  expect(calendar.getByRole('button', { name: /작업 1건/ })).toHaveAttribute(
    'data-level',
    '1',
  );
  expect(recent.queryByText('Aborted')).toBeNull();
  await update(done);
  expect(await recent.findAllByText('성공')).toHaveLength(6);
  expect(calendar.queryByRole('button', { name: '날짜 필터 해제' })).toBeNull();
});
