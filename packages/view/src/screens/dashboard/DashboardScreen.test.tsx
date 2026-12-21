import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TaskRecord } from '@yes-chef/core/api';
import { expect, it } from 'vitest';
import { createQueryClient } from '../../api';
import { queryKeys } from '../../api/keys';
import { renderWithClient } from '../../test/query';
import { agentRun, task, workflowSummary } from '../../test/records';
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

it('links to available workflows before any task has run', () => {
  setup([], [flow, other]);
  expect(
    screen.getByRole('heading', { name: '첫 작업을 시작해 보세요' }),
  ).toBeVisible();
  expect(screen.getByRole('link', { name: other.name })).toHaveAttribute(
    'href',
    '#/workflows/build',
  );
  expect(screen.queryByRole('table')).toBeNull();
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
  expect(screen.getByText('지금 확인할 작업이 없습니다')).toBeVisible();
  const live = section('현재 진행 중');
  expect(
    live.getAllByRole('link').map((link) => link.getAttribute('href')),
  ).toEqual(
    ['run', 'queue', 'pause'].map((id) => '#/workflows/pr-review/tasks/' + id),
  );
  expect(live.getByText('2 / 4')).toBeVisible();
  expect(live.getByText('실행 대기')).toBeVisible();
  expect(live.getByText('일시정지')).toBeVisible();
  expect(screen.queryByRole('region', { name: '최근 결과' })).toBeNull();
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
  expect(section('현재 진행 중').getAllByRole('link')).toHaveLength(5);
  expect(section('워크플로 현황').getAllByRole('row')).toHaveLength(9);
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

it('filters and sorts workflow results, linking the newest result to its task and the last finish to history', async () => {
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
  expect(overview.getAllByRole('row')[1]).toHaveTextContent('PR review');
  await userEvent.selectOptions(overview.getByRole('combobox'), 'failure');
  const first = within(overview.getAllByRole('row')[1]!);
  expect(first.getByRole('link', { name: other.name })).toHaveAttribute(
    'href',
    '#/workflows/build',
  );
  expect(first.getByRole('link', { name: /히스토리/ })).toHaveAttribute(
    'href',
    '#/workflows/build/history',
  );
  const bar = first.getByRole('link', { name: /Broken build/ });
  expect(bar).toHaveAttribute('href', '#/workflows/build/history/failure');
  await userEvent.hover(bar);
  expect(screen.getByRole('tooltip')).toHaveTextContent('Broken build');
  await userEvent.unhover(bar);
  expect(screen.queryByRole('tooltip')).toBeNull();
  await click('최근 결과 2페이지');
  await click('Build 결과만 보기');
  expect(section('최근 결과').getByRole('combobox')).toHaveValue('build');
  expect(section('최근 결과').getByText('Broken build')).toBeVisible();
  expect(
    screen.queryByRole('navigation', { name: '최근 결과 페이지' }),
  ).toBeNull();
  await userEvent.click(
    section('최근 결과').getByRole('button', { name: '필터 해제' }),
  );
  await click('실패 1');
  expect(section('최근 결과').queryByText('done-7')).toBeNull();
  await update(done);
  expect(await section('최근 결과').findByText('done-7')).toBeVisible();
  expect(screen.getByText('진행 중인 작업이 없습니다')).toBeVisible();
});
