import type { QueryClient } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TaskRecord, WorkflowDetail } from '@yes-chef/core/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '../../api';
import { queryKeys } from '../../api/keys';
import { remeasure, stubFlowDom, waitForGraph } from '../../graph/testing';
import { json, stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  agentRun,
  reviewDefinition,
  task,
  workflowDetail,
} from '../../test/records';
import { WorkflowDetailScreen } from './WorkflowDetailScreen';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
});

const DETAIL = 'GET /api/workflows/pr-review';
const TASKS = 'GET /api/tasks?workflow=pr-review';

function setup({
  detail = workflowDetail({ definition: reviewDefinition() }),
  tasks = [],
  handlers = {},
}: {
  detail?: WorkflowDetail | (() => unknown);
  tasks?: TaskRecord[] | (() => unknown);
  handlers?: Record<string, unknown>;
} = {}) {
  const requests = stubFetch({ [DETAIL]: detail, [TASKS]: tasks, ...handlers });
  renderWithClient(<WorkflowDetailScreen id="pr-review" />, client);
  return requests;
}

/** In jsdom, the graph is rendered as a list of nodes */
const nodeList = () => screen.findByRole('list', { name: '노드 목록' });

/** From the node list, draw a line for each node. The list of tasks under each node is also included in that line */
const nodeItem = async (name: string) =>
  within(await nodeList())
    .getByRole('button', { name })
    .closest('li') as HTMLElement;

/** The open task card below the graph on the left */
const running = () => screen.findByRole('region', { name: /^열린 작업/ });
/** The task history below the graph on the right */
const history = () => screen.findByRole('region', { name: /^작업 히스토리/ });

/** Tasks residing on a node */
function at(node: string, patch: Partial<TaskRecord> = {}): TaskRecord {
  return task({ current: agentRun({ node }), ...patch });
}

function finished(index: number): TaskRecord {
  return task({
    id: `f${index}`,
    title: `Finished ${index}`,
    status: 'finished',
    reason: 'done',
    updatedAt: new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString(),
  });
}

describe('keeps the header visible in WorkflowDetailScreen', () => {
  it('keeps workflow name and ID, trigger, and edit link visible with no notification if no issues', async () => {
    setup();

    // The title is the name, and the ID is displayed in a blurred manner beside it.
    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'PR review',
    });
    expect(heading).toHaveTextContent('PR review pr-review');
    expect(screen.getByRole('link', { name: '수정' })).toHaveAttribute(
      'href',
      '#/workflows/pr-review/edit',
    );
    expect(
      screen.getByRole('button', { name: '직접 트리거' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /오류|경고/ }),
    ).not.toBeInTheDocument();
  });

  it('keeps definition error and warning counts visible, expands to show node and content, also displays in graph', async () => {
    setup({
      detail: workflowDetail({
        definition: reviewDefinition(),
        errors: [
          {
            code: 'unknown-agent',
            path: ['agent'],
            params: { agent: 'x' },
            message: 'Unregistered agent: x',
            node: 'n3',
          },
        ],
        warnings: [
          {
            path: ['inputs', 'text'],
            code: 'ref-maybe-missing',
            params: { ref: 'Fix' },
            message: 'Value may be missing',
            node: 'n4',
          },
          {
            code: 'no-trigger',
            path: ['triggers'],
            message: 'Add a trigger before creating tasks.',
          },
        ],
      }),
    });

    const toggle = await screen.findByRole('button', {
      name: '오류 1개, 경고 2개',
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(
      screen.getByText(/오류가 있는 노드를 실행하면 작업이 중단될 수 있습니다/),
    ).toBeInTheDocument();

    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const items = within(
      screen.getByRole('list', { name: '오류 1개, 경고 2개' }),
    ).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent(
      '오류노드 Fix등록되지 않은 에이전트입니다. x',
    );
    expect(items[1]).toHaveTextContent(
      '경고노드 Report일부 경로에서 참조한 노드를 건너뛰면 작업이 중단됩니다. Fix',
    );
    expect(items[2]).toHaveTextContent(
      '경고작업을 만들려면 트리거를 추가하세요.',
    );

    const nodes = within(await nodeList()).getAllByRole('listitem');
    expect(nodes.map((node) => node.getAttribute('data-mark'))).toEqual([
      null,
      null,
      'error',
      'warning',
    ]);
    // The warning about the absence of a trigger is shown in the start block.
    expect(
      screen.getByRole('button', { name: '시작 블록, 트리거 1개' }),
    ).toHaveAttribute('data-mark', 'warning');
  });

  it('returns trigger name instead of ID, or the start method name if no trigger is present', async () => {
    setup({
      detail: workflowDetail({
        definition: reviewDefinition({
          triggers: [
            { id: 'trigger_k3f9x2ab', on: 'cron', cron: '99 * * * *' },
          ],
        }),
        errors: [
          {
            code: 'cron',
            path: ['cron'],
            message: 'Invalid cron expression.',
            trigger: 'trigger_k3f9x2ab',
          },
        ],
      }),
    });

    await userEvent.click(
      await screen.findByRole('button', { name: '오류 1개' }),
    );

    const item = within(
      screen.getByRole('list', { name: '오류 1개' }),
    ).getByRole('listitem');
    expect(item).toHaveTextContent('트리거 Cron');
    expect(item).not.toHaveTextContent('trigger_k3f9x2ab');
  });
});

describe('returns trigger', () => {
  it('returns task in workflow card and first node list after window closes', async () => {
    setup({
      handlers: {
        'POST /api/workflows/pr-review/tasks': task({
          id: 'new',
          title: 'PR 77',
          current: agentRun({ node: 'n1' }),
        }),
      },
    });
    await nodeList();

    await userEvent.click(screen.getByRole('button', { name: '직접 트리거' }));
    const dialog = screen.getByRole('dialog', { name: '직접 입력' });
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: '입력' }),
      'PR 77',
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: '작업 만들기' }),
    );

    expect(
      await within(await running()).findByRole('link', {
        name: 'PR 77, 실행 중, Review',
      }),
    ).toHaveAttribute('href', '#/workflows/pr-review?task=new');
    expect(
      within(await nodeItem('Review')).getByRole('link', {
        name: 'PR 77, 실행 중',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('returns node-by-node task', () => {
  it("keeps matching the first list even when tasks change, maintains user's selected scale", async () => {
    stubFlowDom({
      size: (element) =>
        element.classList.contains('react-flow__node')
          ? {
              width: 280,
              height: element.querySelector('.wd-activity') ? 520 : 164,
            }
          : { width: 1280, height: 400 },
    });
    const request = Promise.withResolvers<TaskRecord[]>();
    setup({ detail: workflowDetail(), tasks: () => request.promise });
    await waitForGraph(3);
    const controls = () =>
      within(screen.getByRole('group', { name: '그래프 조작' }));
    await controls().findByText('100%');
    const tasks = Array.from({ length: 10 }, (_, i) =>
      at('n1', { id: 'task' + i, title: 'PR ' + i }),
    );
    await act(async () => request.resolve(tasks));
    await screen.findByRole('list', { name: 'Review 작업' });
    await remeasure();
    // Excluding 36px from the top and bottom of a 400px screen, nodes and lists are aligned to 520px.
    await waitFor(() =>
      expect(controls().getByText('63%')).toBeInTheDocument(),
    );
    fireEvent.click(controls().getByRole('button', { name: '축소' }));
    await waitFor(() => expect(controls().queryByText('63%')).toBeNull());
    const zoom = controls().getByText(/^[0-9]+%$/).textContent;
    act(() =>
      client.setQueryData(queryKeys.tasks.list({ workflow: 'pr-review' }), []),
    );
    await waitFor(() =>
      expect(screen.queryByRole('list', { name: 'Review 작업' })).toBeNull(),
    );
    await remeasure();
    expect(controls().getByText(/^[0-9]+%$/).textContent).toBe(zoom);
  });

  it('keeps showing up to 10 tasks starting from confirmation-required ones, displays all in the task panel', async () => {
    const active = Array.from({ length: 11 }, (_, i) =>
      at('n1', { id: 'run' + i, title: '실행 ' + i }),
    );
    setup({
      tasks: [
        ...active,
        at('n1', {
          id: 'q',
          title: 'Which branch?',
          status: 'action-required',
          reason: 'question',
          updatedAt: '2021-01-01T00:00:00.000Z',
        }),
        at('n1', {
          id: 'err',
          title: 'Authentication error',
          status: 'stopped',
          reason: 'error',
        }),
        at('n2', {
          id: 'e',
          title: 'Condition error',
          status: 'stopped',
          reason: 'error',
        }),
        at('n4', {
          id: 'done',
          title: 'Completed task',
          status: 'finished',
          reason: 'done',
        }),
      ],
    });
    const list = await screen.findByRole('list', { name: 'Review 작업' });
    const node = await nodeItem('Review');
    expect(node).toContainElement(list);
    const rows = within(list).getAllByRole('link');
    expect(rows).toHaveLength(10);
    expect(rows[0]).toHaveAccessibleName(
      'Which branch?, 사용자 응답 대기 · 질문',
    );
    expect(rows[0]).toHaveAttribute('href', '#/workflows/pr-review?task=q');
    expect(rows[1]).toHaveTextContent('Authentication error');
    expect(rows[2]).toHaveTextContent('실행 중');
    expect(list).toHaveAttribute('data-signal', 'amber');
    expect(
      within(node).queryByText(/진행 중 [0-9]|확인 필요 [0-9]/),
    ).toBeNull();
    expect(within(list).queryByRole('button')).toBeNull();
    const stopped = await nodeItem('Is it mine');
    expect(within(stopped).getByRole('list')).toHaveAttribute(
      'data-signal',
      'red',
    );
    expect(within(stopped).getByRole('link')).toHaveAttribute(
      'data-tone',
      'red',
    );
    expect(within(await nodeItem('Fix')).queryByRole('list')).toBeNull();
    expect(within(await nodeItem('Report')).queryByRole('list')).toBeNull();
    expect(within(await running()).getAllByRole('link')).toHaveLength(14);
  });

  it('keeps opening task directly without modal, links go straight to task', async () => {
    stubFlowDom();
    setup({
      tasks: [at('n2', { id: 'e', status: 'stopped', reason: 'error' })],
    });
    await screen.findByRole('list', { name: 'Is it mine 작업' });
    await waitForGraph(6);
    const node = screen.getByRole('group', { name: /Is it mine/ });
    const row = await within(node).findByRole('link', { name: /실행 오류/ });
    expect(row.closest('.yc-node-below')).not.toBeNull();
    node.focus();
    fireEvent.click(within(node).getByText('Is it mine'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(row);
    await waitFor(() =>
      expect(window.location.hash).toBe('#/workflows/pr-review?task=e'),
    );
    expect(node.closest('.react-flow__node')).not.toHaveClass('selected');
  });

  it('keeps opening different tasks with same title, idle nodes do not glow', async () => {
    setup({
      tasks: [
        at('n1', { id: 'task_xxxx1111', title: 'Research', status: 'queued' }),
        at('n1', {
          id: 'task_xxxx2222',
          title: 'Research',
          status: 'queued',
        }),
        at('n3', { id: 'task_xxxx3333', title: 'Research' }),
      ],
    });
    const list = await screen.findByRole('list', { name: 'Review 작업' });
    const node = await nodeItem('Review');
    const rows = within(list).getAllByRole('link');
    expect(rows.map((row) => row.getAttribute('href'))).toEqual([
      '#/workflows/pr-review?task=task_xxxx1111',
      '#/workflows/pr-review?task=task_xxxx2222',
    ]);
    expect(list).not.toHaveAttribute('data-signal');
    expect(list).not.toHaveTextContent(/#|task_/);
    expect(await running()).not.toHaveTextContent(/#|task_/);
    expect(node.querySelector('.w-spin')).toBeNull();
    const next = within(await nodeItem('Fix')).getByRole('list');
    expect(next).toHaveAttribute('data-signal', 'blue');
    expect(next.querySelector('.w-spin')).toBeInTheDocument();
  });

  it('zooms the graph and restores the workspace with Esc when focus is on body like Safari', async () => {
    setup({ tasks: [at('n1')] });
    const toggle = await screen.findByRole('button', {
      name: '그래프 크게 보기',
    });
    await userEvent.click(toggle);
    expect(toggle).toHaveAccessibleName('작업판 다시 보기');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    // In Safari, focusing a button with the mouse keeps the focus on the body element.
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard('{Escape}');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveAccessibleName('그래프 크게 보기');
  });

  it("keeps the departure node from appearing and updates the arrival node's border and list", async () => {
    setup({ tasks: [at('n1', { id: 't1', title: 'PR-12' })] });
    await screen.findByRole('list', { name: 'Review 작업' });

    act(() =>
      client.setQueryData(queryKeys.tasks.list({ workflow: 'pr-review' }), [
        task({
          id: 't1',
          title: 'PR-12',
          status: 'action-required',
          reason: 'question',
          current: agentRun({ node: 'n3', nodeName: 'Fix' }),
        }),
      ]),
    );

    expect(
      await within(await nodeItem('Fix')).findByRole('list'),
    ).toHaveAttribute('data-signal', 'amber');
    expect(within(await nodeItem('Review')).queryByRole('link')).toBeNull();
    const moved = within(await nodeItem('Fix')).getByRole('link', {
      name: /PR-12/,
    });
    expect(moved.querySelector('.w-spin')).toBeNull();
    expect(moved).toHaveAttribute('data-tone', 'amber');
    expect(
      within(await running()).getByRole('link', {
        name: 'PR-12, 사용자 응답 대기 · 질문, Fix',
      }),
    ).toHaveAttribute('data-attention');
  });

  it('returns a read-only start block connected to the first node', async () => {
    stubFlowDom();
    setup({
      detail: workflowDetail({
        definition: reviewDefinition({
          triggers: [
            { id: 'manual', on: 'manual' },
            { id: 'nightly', on: 'cron', name: 'Nightly', cron: '0 3 * * *' },
          ],
        }),
      }),
    });
    await waitForGraph(7);

    const block = screen.getByRole('group', {
      name: '시작 블록, 트리거 2개',
    });
    expect(block).toHaveTextContent('항목당 작업 1개');
    expect(
      screen.getByRole('group', { name: '직접 트리거' }),
    ).toHaveTextContent('직접 입력');
    expect(
      screen.getByRole('group', { name: '트리거 Nightly' }),
    ).toHaveTextContent('Nightly0 3 * * *');
    expect(
      screen.getByRole('img', { name: 'Nightly에서 시작까지' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: '시작에서 Review까지' }),
    ).toBeInTheDocument();
    expect(block.querySelector('.react-flow__handle.source')).not.toHaveClass(
      'connectable',
    );
    expect(
      screen.queryByRole('button', { name: '시작 노드 추가' }),
    ).not.toBeInTheDocument();
    // The trigger execution control in the detail view remains unchanged.
    expect(screen.getByRole('button', { name: '트리거' })).toBeInTheDocument();
  });
});

describe('keeps the open task visible in WorkflowDetailScreen', () => {
  it('keeps unfinished tasks displayed in cards with confirmation-required tasks shown first', async () => {
    setup({
      tasks: [
        at('n1', {
          id: 'a',
          title: 'PR-12',
          updatedAt: '2026-12-11T03:00:00.000Z',
        }),
        at('n2', {
          id: 'e',
          title: 'PR-9',
          status: 'stopped',
          reason: 'error',
          error: {
            code: 'CONDITION_RIGHT_MISSING',
            message: 'The comparison value is missing.',
          },
          current: agentRun({ node: 'n2', nodeName: 'Is it mine' }),
          updatedAt: '2026-12-11T01:00:00.000Z',
        }),
        at('n4', {
          id: 'd',
          title: 'PR-3',
          status: 'finished',
          reason: 'done',
        }),
      ],
    });

    const section = await running();
    await waitFor(() => expect(section).toHaveAccessibleName('열린 작업 2'));
    const cards = within(section).getAllByRole('link');
    // The workflow card in the workflow detail does not display the workflow name.
    expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual([
      'PR-9, 중단 · 실행 오류, Is it mine',
      'PR-12, 실행 중, Review',
    ]);
    expect(cards[0]).toHaveTextContent('비교값이 없습니다.');
  });

  it('keeps the task conversation open when the card is pressed', async () => {
    setup({ tasks: [at('n1', { id: 't7', title: 'PR-12' })] });

    await userEvent.click(
      await within(await running()).findByRole('link', { name: /^PR-12/ }),
    );

    await waitFor(() =>
      expect(window.location.hash).toBe('#/workflows/pr-review?task=t7'),
    );
  });

  it('keeps cards showing tasks staying at a deleted node or not started, with no separate grouping', async () => {
    setup({
      tasks: [
        task({
          id: 'gone',
          title: 'PR-20',
          status: 'action-required',
          reason: 'review',
          current: agentRun({ node: 'old', nodeName: 'Legacy node' }),
        }),
        task({ id: 'none', title: 'PR-21', current: null }),
      ],
    });

    const section = await running();
    await waitFor(() =>
      expect(
        within(section)
          .getAllByRole('link')
          .map((card) => card.getAttribute('aria-label')),
      ).toEqual([
        'PR-20, 사용자 응답 대기 · 완료 확인, Legacy node',
        'PR-21, 실행 중',
      ]),
    );
    expect(
      screen.queryByRole('region', { name: 'Task not in graph' }),
    ).not.toBeInTheDocument();
    expect(
      within(await nodeList()).queryByRole('link'),
    ).not.toBeInTheDocument();
  });

  it('keeps indicating no open tasks when no tasks are open', async () => {
    setup({ tasks: [finished(1)] });

    const section = await running();
    await waitFor(() =>
      expect(section).toHaveTextContent('열린 작업이 없습니다'),
    );
  });
});

describe('WorkflowDetailScreen: task history', () => {
  it('keeps the recently completed task at the right side of the graph, in order of completion, and opens task conversation when tapped', async () => {
    setup({
      tasks: [
        task({
          id: 'old',
          title: 'PR-3',
          status: 'finished',
          reason: 'done',
          current: agentRun({ node: 'n4' }),
          updatedAt: '2026-12-10T00:00:00.000Z',
        }),
        task({
          id: 'new',
          title: 'PR-4',
          status: 'finished',
          reason: 'closed',
          updatedAt: '2026-12-11T00:00:00.000Z',
        }),
        at('n1', { id: 'open', title: 'PR-5' }),
      ],
    });

    const section = await history();
    await waitFor(() =>
      expect(section).toHaveAccessibleName('작업 히스토리 2'),
    );
    const rows = within(section).getAllByRole('link');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^PR-4/),
      expect.stringMatching(/^PR-3/),
    ]);
    expect(
      within(rows[0]!).getByRole('img', { name: '사용자 종료' }),
    ).toBeInTheDocument();
    expect(
      within(rows[1]!).getByRole('img', { name: '완료' }),
    ).toBeInTheDocument();
    // Completed tasks are excluded from the node list.
    expect(
      within(await nodeItem('Report')).queryByRole('list'),
    ).not.toBeInTheDocument();

    await userEvent.click(rows[1]!);
    await waitFor(() =>
      expect(window.location.hash).toBe('#/workflows/pr-review?task=old'),
    );
  });

  it('shows initially 30 completed tasks and allows expanding via "see more"', async () => {
    setup({ tasks: Array.from({ length: 35 }, (_, index) => finished(index)) });

    const section = await history();
    await waitFor(() =>
      expect(within(section).getAllByRole('listitem')).toHaveLength(30),
    );
    expect(within(section).getAllByRole('listitem')[0]).toHaveTextContent(
      'Finished 34',
    );

    await userEvent.click(
      within(section).getByRole('button', { name: '5개 더 보기' }),
    );

    expect(within(section).getAllByRole('listitem')).toHaveLength(35);
    expect(
      within(section).queryByRole('button', { name: /더 보기/ }),
    ).not.toBeInTheDocument();
  });

  it('displays "no tasks" when no tasks are available', async () => {
    setup();

    const section = await history();
    await waitFor(() =>
      expect(section).toHaveTextContent('종료된 작업이 없습니다'),
    );
  });
});

describe('WorkflowDetailScreen: load', () => {
  it('shows loading indicator while loading workflow', () => {
    setup({ detail: () => new Promise(() => {}) });

    expect(
      screen.getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
  });

  it('displays "not found" for missing workflow and shows only a path to the main view', async () => {
    setup({
      detail: () =>
        json(
          {
            error: {
              code: 'NOT_FOUND',
              reason: 'TEST_ERROR',
              message: 'Workflow not found: pr-review',
            },
          },
          404,
        ),
    });

    expect(
      await screen.findByRole('heading', {
        name: '워크플로를 찾을 수 없습니다',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '대시보드로' })).toHaveAttribute(
      'href',
      '#/',
    );
    expect(
      screen.queryByRole('link', { name: '수정' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '트리거' }),
    ).not.toBeInTheDocument();
  });

  it('shows error only when unable to read definition file', async () => {
    setup({
      detail: () =>
        json(
          {
            error: {
              code: 'INVALID',
              reason: 'TEST_ERROR',
              message: 'Could not read JSON',
            },
          },
          422,
        ),
      tasks: [at('n1', { title: 'PR-12' })],
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('정의 파일을 읽을 수 없습니다');
    expect(alert).toHaveTextContent('Could not read JSON');
    expect(
      screen.queryByRole('link', { name: '수정' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '트리거' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('PR-12')).not.toBeInTheDocument();
  });

  it('shows error when unable to load workflow and allows retry', async () => {
    let fail = true;
    setup({
      detail: () =>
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
          : workflowDetail({ definition: reviewDefinition() }),
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('Disk error');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));

    expect(await nodeList()).toBeInTheDocument();
  });

  it('keeps the graph unchanged and shows error when unable to load task list, allowing retry', async () => {
    let fail = true;
    setup({
      tasks: () =>
        fail
          ? json(
              {
                error: {
                  code: 'INTERNAL',
                  reason: 'TEST_ERROR',
                  message: 'Could not read task',
                },
              },
              500,
            )
          : [at('n1', { title: 'PR-12' })],
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '작업 목록을 불러오지 못했습니다. (Could not read task)',
    );
    expect(await nodeList()).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));

    expect(
      await within(await running()).findByRole('link', { name: /^PR-12/ }),
    ).toBeInTheDocument();
    expect(
      within(await nodeItem('Review')).getByRole('link', { name: /^PR-12/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps a quiet placeholder in the running and history panels while loading task list', async () => {
    setup({ tasks: () => new Promise(() => {}) });

    expect(
      within(await running()).getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
    expect(
      within(await history()).getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
  });

  it('keeps the area below the graph empty when failing to load task list', async () => {
    setup({
      tasks: () =>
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

    await screen.findByRole('alert');
    expect(
      screen.queryByRole('region', { name: /^열린 작업/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: /^작업 히스토리/ }),
    ).not.toBeInTheDocument();
  });

  it('keeps the address unchanged even when the conversation address does not exist in the list', async () => {
    window.location.hash = '#/workflows/pr-review?task=elsewhere';
    setup({ tasks: [at('n1')] });

    await screen.findByRole('list', { name: 'Review 작업' });

    expect(window.location.hash).toBe('#/workflows/pr-review?task=elsewhere');
  });
});
