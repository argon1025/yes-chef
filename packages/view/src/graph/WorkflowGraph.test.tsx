import { indexPlugins } from '../plugins/model';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { NodeDefinition, WorkflowDefinition } from '@yes-chef/core/api';
import { createRef, useState, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api';
import { stubFetch } from '../test/fetch';
import { withClient } from '../test/query';
import { pluginList, profileList } from '../test/records';
import { START_BLOCK_ID, type NodeChoice } from '../workflow';
import { agent, condition, definitionOf, edges, plugin } from './fixtures';
import {
  WorkflowGraph as Graph,
  type WorkflowGraphHandle,
  type WorkflowGraphProps as GraphProps,
} from './index';
import { COLUMN_GAP, NODE_HEIGHT, NODE_WIDTH, ROW_GAP } from './layout';
import { LANE_GAP } from './route';
import { dragNode, remeasure, stubFlowDom, waitForGraph } from './testing';

import { useCatalog } from '../plugins/catalog';
type WorkflowGraphProps = Omit<GraphProps, 'catalog'>;
function WorkflowGraph(props: WorkflowGraphProps) {
  return <Graph catalog={useCatalog().plugins} {...props} />;
}

/** Distance from the current node to the next in auto-layout */
const STEP = NODE_WIDTH + COLUMN_GAP;

const REVIEW = definitionOf({
  nodes: [
    agent('n1', { name: 'Review', agent: 'claude', model: 'opus' }),
    condition('n2', { name: 'Is it mine', left: 'n1.mine' }),
    agent('n3', { name: 'Fix' }),
    agent('n4', { name: 'Report' }),
  ],
  edges: edges('n1>n2', 'n2>n3:match', 'n2>n4:default'),
});

/** Creates a new node in the graph using '+'; IDs are assigned sequentially as new1, new2, etc. */
function nodeMaker() {
  let count = 0;
  return vi.fn((choice: NodeChoice): NodeDefinition => {
    count += 1;
    const id = `new${count}`;
    if (choice.type === 'agent') return agent(id, { name: '새 에이전트' });
    if (choice.type === 'compose' || choice.type === 'review')
      return {
        id,
        type: choice.type,
        name: 'Question',
        question: 'Choose a value',
      };
    if (choice.type === 'switch')
      return {
        id,
        type: choice.type,
        name: 'Route',
        left: 'input',
        cases: [{ id: 'yes', value: 'Yes' }],
      };
    if (choice.type === 'plugin')
      return plugin(id, { name: choice.title, use: choice.use });
    return { id, type: choice.type, name: 'Finish', outcome: 'done' };
  });
}

/** Position where the node is drawn (transform applied to the node by React Flow) */
const placeOf = (nodeId: string) =>
  document.querySelector<HTMLElement>(`.react-flow__node[data-id="${nodeId}"]`)
    ?.style.transform;
const viewportOf = () =>
  document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform;

/** The selected node and its parent containing the definition. Passes back the edited result */
function Host({
  initial,
  onChange,
  ...props
}: Omit<WorkflowGraphProps, 'definition'> & { initial: WorkflowDefinition }) {
  const [definition, setDefinition] = useState(initial);
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <WorkflowGraph
      {...props}
      definition={definition}
      selected={selected}
      onSelect={setSelected}
      onChange={(next) => {
        setDefinition(next);
        onChange?.(next);
      }}
    />
  );
}

/** The start block that all triggers share */
const startBlock = (count = 1) =>
  screen.getByRole('group', {
    name: new RegExp(`^시작 블록, 트리거 ${count}개`),
  });

/** Find a node by node name. If the connection name contains the node name, prioritize it as a prefix. */
const nodeNamed = (name: string | RegExp) =>
  screen.getByRole('group', {
    name: typeof name === 'string' ? new RegExp(`노드 ${name}(,|$)`) : name,
  });
/** Click a node. Focus shifts to the clicked node, just as in a browser. */
const clickNode = (name: string) => {
  const node = nodeNamed(name);
  node.focus();
  fireEvent.click(node);
};
const handle = (nodeId: string, type: 'source' | 'target', id?: string) => {
  const found = document.querySelector<HTMLElement>(
    `.react-flow__handle[data-nodeid="${nodeId}"].${type}${id ? `[data-handleid="${id}"]` : ''}`,
  );
  if (!found) throw new Error(`Missing handle for ${nodeId} ${type} ${id}`);
  return found;
};

/** Wait until all nodes are loaded. Set up React Query client to read plugin node names and icons. */
async function draw(ui: ReactElement) {
  const result = render(ui, { wrapper: withClient(createQueryClient()) });
  await waitForGraph();
  // React Flow applies the initial fitView after measuring nodes. Reading the viewport earlier returns scale(1).
  await waitFor(() =>
    expect(viewportOf()).not.toBe('translate(0px, 0px) scale(1)'),
  );
  return result;
}

beforeEach(() => {
  stubFlowDom();
  stubFetch({
    'GET /api/plugins': pluginList(),
    'GET /api/profiles': profileList(),
  });
});

describe('WorkflowGraph: view', () => {
  it('Keeps initial screen aligned when task instructions arrive late and maintains user-defined scale and position', async () => {
    let height = 600;
    stubFlowDom({
      size: (el) =>
        el.classList.contains('react-flow__node')
          ? { width: NODE_WIDTH, height: NODE_HEIGHT }
          : { width: 800, height },
    });
    await draw(<WorkflowGraph definition={REVIEW} editable />);
    await screen.findByText(
      Math.round(((800 - 2 * 36) * 100) / (STEP * 4 + NODE_WIDTH)) + '%',
    );
    const before = viewportOf();
    height -= 36;
    await remeasure();
    await waitFor(() => expect(viewportOf()).not.toBe(before));
    const centered = viewportOf();
    const y = (view: string) => Number(view.match(/,\s*(-?[\d.]+)px/)?.[1]);
    expect(y(centered)).toBeCloseTo(y(before) - 18);

    await userEvent.click(screen.getByRole('button', { name: '축소' }));
    await waitFor(() => expect(viewportOf()).not.toBe(centered));
    const adjusted = viewportOf();
    height += 36;
    await remeasure();
    expect(viewportOf()).toBe(adjusted);
  });

  it.each([false, true])(
    'follows sidebar resizes in fit mode and preserves manual zoom (editable %s)',
    async (editable) => {
      let width = 1280;
      stubFlowDom({
        size: (el) =>
          el.classList.contains('react-flow__node')
            ? { width: NODE_WIDTH, height: NODE_HEIGHT }
            : { width, height: 600 },
      });
      await draw(<WorkflowGraph definition={REVIEW} editable={editable} />);
      const tools = within(screen.getByRole('group', { name: '그래프 조작' }));
      const fitted = () =>
        tools.findByText(
          Math.round(((width - 72) * 100) / (STEP * 4 + NODE_WIDTH)) + '%',
        );
      await fitted();
      width -= 188;
      await remeasure();
      await fitted();
      const initial = viewportOf();
      await userEvent.click(tools.getByRole('button', { name: '축소' }));
      await waitFor(() => expect(viewportOf()).not.toBe(initial));
      const manual = viewportOf();
      width += 188;
      await remeasure();
      expect(viewportOf()).toBe(manual);
      await userEvent.click(tools.getByRole('button', { name: '전체 보기' }));
      await fitted();
      width -= 188;
      await remeasure();
      await fitted();
    },
  );

  it('Returns nodes to original scale when expanding and then clicking full view', async () => {
    await draw(<WorkflowGraph definition={REVIEW} />);
    const tools = within(screen.getByRole('group', { name: '그래프 조작' }));
    // At the base screen width of 800px, subtract 36px from each side to trigger the tree, start, and three-level
    // sections.
    const initial =
      Math.round(((800 - 2 * 36) * 100) / (STEP * 4 + NODE_WIDTH)) + '%';
    fireEvent.click(tools.getByRole('button', { name: '전체 보기' }));
    await tools.findByText(initial);
    fireEvent.click(tools.getByRole('button', { name: '축소' }));
    await waitFor(() =>
      expect(parseInt(tools.getByText(/^\d+%$/).textContent!)).toBeLessThan(
        parseInt(initial),
      ),
    );
    fireEvent.click(tools.getByRole('button', { name: '전체 보기' }));
    await tools.findByText(initial);
  });

  it.each([
    ['failed', '실패', 'red'],
    ['done', '정상 종료', 'green'],
  ] as const)(
    'shows the %s outcome as colored text in both views',
    async (outcome, label, tone) => {
      const definition = definitionOf({
        nodes: [{ id: 'finish', type: 'end', name: 'Finish', outcome }],
      });
      await draw(<WorkflowGraph definition={definition} />);
      const node = nodeNamed('Finish');
      fireEvent.click(
        within(node).getByRole('button', { name: 'Finish 상세 보기' }),
      );
      const dialog = await screen.findByRole('dialog', { name: 'Finish' });
      for (const container of [node, dialog]) {
        const result = container.querySelector('[data-kind="result"] dd');
        expect(result).toHaveTextContent(label);
        expect(result?.querySelector('[data-tone]')).toHaveAttribute(
          'data-tone',
          tone,
        );
        expect(result?.querySelector('.w-dot, svg')).toBeNull();
      }
    },
  );

  it('Displays node card with name, subtitle, body, settings, and output', async () => {
    await draw(<WorkflowGraph definition={REVIEW} />);

    const graph = screen.getByRole('application', { name: '워크플로 그래프' });
    const review = within(graph).getByRole('group', {
      name: '에이전트 노드 Review',
    });
    expect(review).not.toHaveTextContent('시작');
    expect(review.querySelector('.yc-node-icon svg')).toHaveAttribute(
      'data-agent-icon',
      'claude',
    );
    expect(review.querySelector('.yc-node-sub')).toHaveTextContent(
      '에이전트 · claude · opus',
    );
    expect(review.querySelector('.yc-node-body')).toHaveTextContent(
      '프롬프트 없음',
    );
    expect(review).toHaveTextContent('세션새 세션');
    expect(review.querySelectorAll('.yc-node-label svg')).toHaveLength(3);
    expect(review).toHaveTextContent('출력텍스트 (Markdown)');

    const mine = nodeNamed(/^분기 노드 Is it mine$/);
    expect(mine).toHaveTextContent('비교 대상{Review.mine}');
    expect(mine.querySelector('.yc-node-chip')).toHaveTextContent(
      '{Review.mine}',
    );
    expect(mine).toHaveTextContent('true');
    expect(mine).toHaveTextContent('그 외');
  });

  it('selects an editable card from its prompt and shows no detail overlays', async () => {
    const onChange = vi.fn();
    const onSelect = vi.fn();
    const properties = Object.fromEntries(
      Array.from({ length: 7 }, (_, i) => ['field' + i, { type: 'string' }]),
    );
    const nodes = [
      agent('test', {
        prompt: 'First\nSecond\nThird\nLast',
        output: { type: 'object', properties },
      }),
    ];
    await draw(
      <WorkflowGraph
        editable
        onChange={onChange}
        onSelect={onSelect}
        definition={definitionOf({ nodes })}
      />,
    );
    const node = within(nodeNamed(/^에이전트 노드 test$/));
    expect(node.getByText('field6')).toBeInTheDocument();
    expect(node.getByText(/Last/)).toHaveClass('line-clamp-4');
    expect(node.queryByRole('button', { name: '2개 더 보기' })).toBeNull();
    expect(
      screen.queryAllByRole('button', { name: /상세 보기$/ }),
    ).toHaveLength(0);
    fireEvent.click(node.getByText(/Last/));
    expect(onSelect).toHaveBeenLastCalledWith('test');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows complete brace references in one-line options and four-line text previews', async () => {
    const plugins = pluginList();
    const info = plugins.find((plugin) => plugin.id === 'chef-core')!;
    info.nodes[0]!.input = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        body: { type: 'string', 'x-multiline': true },
      },
    };
    const nodes = [
      agent('review', { name: 'Change review' }),
      plugin('summary', {
        inputs: {
          title: 'review.approved',
          body: {
            template: 'First\nSecond\nThird\nFourth\n{{review.description}}',
          },
        },
      }),
    ];
    await draw(
      <Graph
        catalog={indexPlugins(plugins)}
        definition={definitionOf({ nodes, edges: edges('review>summary') })}
      />,
    );
    const node = nodeNamed(/노드 summary$/);
    const field = node.querySelector('.yc-option .yc-node-chip')!;
    expect(field).toHaveTextContent('{Change review.approved}');
    expect(field.querySelector('svg')).toHaveClass('lucide-bot');
    const content = node.querySelector('.yc-node-body')!;
    expect(content.firstElementChild).toHaveClass('line-clamp-4');
    expect(content).toHaveTextContent('{Change review.description}');
    fireEvent.click(
      within(node).getByRole('button', { name: 'summary 상세 보기' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'summary' });
    expect(dialog.querySelector('.line-clamp-4,.yc-option')).toBeNull();
    expect(dialog).toHaveTextContent('{Change review.description}');
  });

  it('uses the source icon for plugin triggers and a flag for manual or missing sources', async () => {
    const plugins = pluginList();
    const source = plugins.find((plugin) => plugin.id === 'telegram')!
      .sources[0]!;
    source.icon = true;
    const triggers = [
      { id: 'files', on: 'list', from: { use: source.use } },
      { id: 'direct', on: 'manual' },
    ] as const;
    await draw(
      <Graph
        catalog={indexPlugins(plugins)}
        definition={definitionOf({ triggers: [...triggers] })}
      />,
    );
    const icons = document.querySelectorAll(
      '.yc-node[data-type="trigger"] .yc-node-icon',
    );
    const img = icons[0]!.querySelector('img')!;
    expect(img).toHaveAttribute(
      'src',
      '/api/plugins/telegram/icon?source=' + source.name,
    );
    expect(icons[1]?.querySelector('svg')).toBeTruthy();
    fireEvent.error(img);
    expect(icons[0]?.querySelector('svg')).toHaveClass('lucide-flag');
  });

  it('Renders reference placeholders as chips in string template prompt body', async () => {
    await draw(
      <WorkflowGraph
        definition={definitionOf({
          nodes: [
            agent('n1', { name: 'Research' }),
            agent('n2', {
              name: '확인',
              prompt: { template: '주소 {{n1.url}} 로 가서 확인하세요' },
            }),
          ],
          edges: edges('n1>n2'),
        })}
      />,
    );

    const body =
      nodeNamed(/^에이전트 노드 확인$/).querySelector('.yc-node-body');
    expect(body).toHaveTextContent('주소 {Research.url} 로 가서 확인하세요');
    const chips = body?.querySelectorAll('.yc-node-chip') ?? [];
    expect([...chips].map((chip) => chip.textContent)).toEqual([
      '{Research.url}',
    ]);
    // The plain-text tooltip follows the same format without an icon.
    expect(body).toHaveAttribute(
      'title',
      '주소 {Research.url} 로 가서 확인하세요',
    );
    // The body of the prompt written as text does not include any chips.
    expect(
      nodeNamed(/^에이전트 노드 Research$/).querySelector('.yc-node-chip'),
    ).toBeNull();
  });

  it('Plugin node card shows plugin profile, input-specific value, and output name', async () => {
    await draw(
      <WorkflowGraph
        definition={definitionOf({
          nodes: [
            agent('n1', { name: 'Review' }),
            plugin('n2', {
              name: 'Report',
              use: 'telegram/send-message',
              profile: 'p-2',
              inputs: { chatId: { value: '42' }, text: 'n1.summary' },
            }),
          ],
          edges: edges('n1>n2'),
        })}
      />,
    );

    const report = await screen.findByRole('group', {
      name: '메시지 전송 노드 Report',
    });
    await waitFor(() => expect(report).toHaveTextContent('프로필Team bot'));
    const values = [...report.querySelectorAll('.yc-node-section')].map(
      (section) => section.textContent,
    );
    expect(values).toEqual([
      '프로필Team bot',
      '입력채팅방 ID"42"텍스트{Review.summary}',
      '출력messageId숫자',
    ]);
  });

  it('renders only references as chips for plugin inputs, in the graph and the dialog', async () => {
    const nodes = [
      agent('a'),
      plugin('send', {
        inputs: {
          title: { value: '[fixed]' },
          body: { template: 'Go to {{a}} or {{input}}' },
        },
      }),
    ];
    await draw(
      <WorkflowGraph
        definition={definitionOf({ nodes, edges: edges('a>send') })}
      />,
    );
    const node = nodeNamed(/노드 send$/);
    const labels = (root: HTMLElement) =>
      [...root.querySelectorAll('.yc-node-chip')].map((c) => c.textContent);
    expect(labels(node)).toEqual(['{a.본문}', '{트리거 입력.텍스트}']);
    fireEvent.click(
      within(node).getByRole('button', { name: 'send 상세 보기' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'send' });
    expect(labels(dialog)).toEqual(labels(node));
    expect(dialog).toHaveTextContent('[fixed]');
  });

  it('Plugin node shows icon and name, with type as node name indicating minimal plugin usage', async () => {
    await draw(
      <WorkflowGraph
        definition={definitionOf({
          nodes: [
            plugin('n1', { name: 'Report', use: 'telegram/send-message' }),
            plugin('n2', { name: 'Legacy node', use: 'jira/comment' }),
          ],
          edges: edges('n1>n2'),
        })}
      />,
    );

    const report = await screen.findByRole('group', {
      name: '메시지 전송 노드 Report',
    });
    expect(report).toHaveTextContent('메시지 전송');
    expect(report.querySelector('img')).toHaveAttribute(
      'src',
      expect.stringContaining('/api/plugins/telegram/icon'),
    );
    // For nodes not present in the loaded plugin, display them as a type of pointing node (use).
    expect(nodeNamed(/^jira\/comment 노드 Legacy node$/)).toHaveTextContent(
      'jira/comment',
    );
  });

  it('Card icon rendering uses the plugin list subscribed by the graph', async () => {
    const client = createQueryClient();
    const nodes = Array.from({ length: 10 }, (_, i) =>
      plugin('n' + i, { name: 'Dispatch' + i, use: 'telegram/send-message' }),
    );
    render(<WorkflowGraph definition={definitionOf({ nodes, edges: [] })} />, {
      wrapper: withClient(client),
    });
    await waitForGraph();
    await waitFor(() =>
      expect(document.querySelectorAll('img')).toHaveLength(nodes.length),
    );
    expect(
      client
        .getQueryCache()
        .find({ queryKey: ['plugins'], exact: false })
        ?.getObserversCount(),
    ).toBe(1);
  });

  it('returns a single trigger as a common start block that links to the first node', async () => {
    await draw(
      <WorkflowGraph
        definition={{
          ...REVIEW,
          triggers: [
            { id: 'trigger_a', on: 'manual' },
            { id: 'trigger_b', on: 'cron', name: 'Morning', cron: '0 9 * * *' },
          ],
          input: {
            type: 'object',
            properties: { pr: { type: 'string', description: 'PR 주소' } },
          },
        }}
      />,
    );

    const block = startBlock(2);
    expect(block.querySelector('.yc-node')).toHaveAttribute(
      'data-type',
      'start',
    );
    expect(block.querySelector('.yc-node-icon')).toBeInTheDocument();
    expect(block.querySelector('.yc-node-name')).toHaveTextContent('시작');
    expect(block.querySelector('.yc-node-sub')).toHaveTextContent(
      '항목당 작업 1개',
    );
    expect(block).not.toHaveTextContent('직접 입력');
    expect(
      screen.getByRole('group', { name: '트리거 직접 입력' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: '트리거 Morning' }),
    ).toHaveTextContent('0 9 * * *');
    expect(block).toHaveTextContent('출력prPR 주소');
    expect(block.querySelectorAll('.react-flow__handle.target')).toHaveLength(
      1,
    );
    expect(block.querySelectorAll('.react-flow__handle.source')).toHaveLength(
      1,
    );
    expect(
      screen.getByRole('img', { name: '시작에서 Review까지' }),
    ).toBeInTheDocument();
  });

  it('keeps a block present even without a trigger and highlights trigger absence in warning color', async () => {
    await draw(
      <WorkflowGraph
        definition={{ ...REVIEW, triggers: [] }}
        marks={{ [START_BLOCK_ID]: 'warning' }}
      />,
    );

    const block = screen.getByRole('group', {
      name: '시작 블록, 트리거 0개, 경고 있음',
    });
    expect(block.querySelector('.yc-node')).toHaveAttribute(
      'data-mark',
      'warning',
    );
    expect(block.querySelector('[data-warning]')).toHaveTextContent(
      '트리거가 없습니다',
    );
    expect(block).toHaveTextContent('출력텍스트');
  });

  it('adds true and false names to connections exiting a condition node', async () => {
    await draw(<WorkflowGraph definition={REVIEW} />);

    expect(
      screen.getByRole('img', { name: 'Is it mine에서 Fix까지, true일 때' }),
    ).toBeInTheDocument();
    const labels = document.querySelectorAll('.yc-edge-label');
    expect([...labels].map((label) => label.textContent)).toEqual([
      'true',
      '그 외',
    ]);
  });

  it('displays a node as problematic', async () => {
    await draw(
      <WorkflowGraph
        definition={REVIEW}
        marks={{ n3: 'error', n4: 'warning' }}
      />,
    );

    expect(nodeNamed(/^에이전트 노드 Fix, 오류 있음$/)).toBeInTheDocument();
    expect(nodeNamed(/^에이전트 노드 Report, 경고 있음$/)).toBeInTheDocument();
  });

  it('selects a node when clicked and unselects when clicking an empty space', async () => {
    const onSelect = vi.fn();
    const { rerender } = await draw(
      <WorkflowGraph definition={REVIEW} onSelect={onSelect} />,
    );

    clickNode('Fix');
    expect(onSelect).toHaveBeenLastCalledWith('n3');

    rerender(
      <WorkflowGraph definition={REVIEW} selected="n3" onSelect={onSelect} />,
    );
    fireEvent.click(document.querySelector('.react-flow__pane')!);
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it('selects a node by navigating to it with keyboard and pressing Enter', async () => {
    const onSelect = vi.fn();
    await draw(<WorkflowGraph definition={REVIEW} onSelect={onSelect} />);

    nodeNamed('Report').focus();
    await userEvent.keyboard('{Enter}');

    expect(onSelect).toHaveBeenLastCalledWith('n4');
  });

  it('selects the start block by clicking it or by navigating to it with keyboard and pressing Enter', async () => {
    const onSelect = vi.fn();
    await draw(<WorkflowGraph definition={REVIEW} onSelect={onSelect} />);

    const block = startBlock();
    block.focus();
    fireEvent.click(block);
    expect(onSelect).toHaveBeenLastCalledWith(START_BLOCK_ID);

    onSelect.mockClear();
    nodeNamed('Report').focus();
    await userEvent.keyboard('{Enter}');
    startBlock().focus();
    await userEvent.keyboard('{Enter}');
    expect(onSelect).toHaveBeenLastCalledWith(START_BLOCK_ID);
  });

  it('shows a rendered element below the node via renderBelow and does not select the node when clicking inside it', async () => {
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    await draw(
      <WorkflowGraph
        definition={REVIEW}
        onSelect={onSelect}
        renderBelow={(node) =>
          node.id === 'n1' ? (
            <button type="button" onClick={onOpen}>
              PR-12 작업 중
            </button>
          ) : null
        }
      />,
    );

    await userEvent.click(
      within(nodeNamed('Review')).getByRole('button', {
        name: 'PR-12 작업 중',
      }),
    );

    expect(onOpen).toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('advances to the next node at the same level by the height of the rendered element below the node', async () => {
    stubFlowDom({
      size: (element) =>
        element.classList.contains('react-flow__node')
          ? {
              width: NODE_WIDTH,
              height: element.querySelector('.yc-node-below')
                ? 300
                : NODE_HEIGHT,
            }
          : { width: 800, height: 600 },
    });
    await draw(
      <WorkflowGraph
        definition={REVIEW}
        renderBelow={(node) => (node.id === 'n3' ? <p>작업 여럿</p> : null)}
      />,
    );

    const below = document.querySelector<HTMLElement>('[data-id="n4"]')!;
    expect(below.style.transform).toContain(`${300 + ROW_GAP}px`);
  });

  it('keeps delete key from removing a read-only node and prevents linking to connection points', async () => {
    const onChange = vi.fn();
    await draw(
      <WorkflowGraph definition={REVIEW} selected="n3" onChange={onChange} />,
    );

    nodeNamed('Fix').focus();
    await userEvent.keyboard('{Delete}');

    expect(onChange).not.toHaveBeenCalled();
    expect(handle('n3', 'source')).not.toHaveClass('connectable');
  });
});

describe('WorkflowGraph edits a task', () => {
  it('Saves coordinates even when node ID is __proto__', async () => {
    const onChange = vi.fn();
    await draw(
      <Host
        initial={definitionOf({
          nodes: [agent('__proto__', { name: '입력' })],
        })}
        editable
        onChange={onChange}
      />,
    );
    dragNode(nodeNamed('입력'), { x: 80, y: 35 });
    const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    const zoom = (800 - 72) / (STEP * 2 + NODE_WIDTH);
    expect(next?.nodes[0]?.ui).toEqual({
      x: Math.round(80 / zoom),
      y: Math.round(35 / zoom),
    });
  });
  it('When a selected node is deleted with Delete key it removes connected edges too', async () => {
    const onChange = vi.fn();
    await draw(<Host initial={REVIEW} editable onChange={onChange} />);

    clickNode('Fix');
    await userEvent.keyboard('{Delete}');

    const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    expect(next.nodes.map((node) => node.id)).toEqual(['n1', 'n2', 'n4']);
    expect(next.edges).toEqual(edges('n1>n2', 'n2>n4:default'));
    expect(
      screen.queryByRole('group', { name: /Fix/ }),
    ).not.toBeInTheDocument();
  });

  it('When the first node is deleted the start block line breaks and the first node becomes empty', async () => {
    const onChange = vi.fn();
    await draw(<Host initial={REVIEW} editable onChange={onChange} />);

    clickNode('Review');
    await userEvent.keyboard('{Backspace}');

    const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    expect(next.start).toBe('');
    expect(next.nodes.map((node) => node.id)).toEqual(['n2', 'n3', 'n4']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: /^시작에서/ }),
    ).not.toBeInTheDocument();
  });

  it('The start block is not deleted with Delete key', async () => {
    const onChange = vi.fn();
    await draw(<Host initial={REVIEW} editable onChange={onChange} />);

    const block = startBlock();
    block.focus();
    fireEvent.click(block);
    expect(block).toHaveClass('selected');
    await userEvent.keyboard('{Delete}');
    await userEvent.keyboard('{Backspace}');

    expect(onChange).not.toHaveBeenCalled();
    expect(startBlock()).toBeInTheDocument();
    // The keyboard guidance is not removed.
    expect(startBlock()).toHaveAccessibleDescription(
      'Enter 키나 스페이스바로 시작 블록을 선택하고 방향키로 이동합니다. 시작 블록은 삭제할 수 없습니다.',
    );
    expect(nodeNamed('Review')).toHaveAccessibleDescription(
      expect.stringContaining('Delete 키로 삭제합니다'),
    );
  });

  it('When the start block line is deleted the first node becomes empty', async () => {
    const onChange = vi.fn();
    await draw(<Host initial={REVIEW} editable onChange={onChange} />);

    screen.getByRole('group', { name: '시작에서 Review까지' }).focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{Delete}');

    const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    expect(next.start).toBe('');
    expect(next.nodes).toHaveLength(4);
    expect(next.edges).toEqual(REVIEW.edges);
  });

  it('When output point of start block connects to another node the first node changes and only one line exists', async () => {
    const onChange = vi.fn();
    await draw(<Host initial={REVIEW} editable onChange={onChange} />);

    await userEvent.click(handle(START_BLOCK_ID, 'source'));
    await userEvent.click(handle('n2', 'target'));

    const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    expect(next.start).toBe('n2');
    expect(next.edges).toEqual(REVIEW.edges);
    expect(
      screen.getByRole('group', { name: '시작에서 Is it mine까지' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('group', { name: '시작에서 Review까지' }),
    ).not.toBeInTheDocument();
  });

  it('Input of start block is exclusive for fixed connections', async () => {
    await draw(<Host initial={REVIEW} editable />);

    expect(
      document.querySelector(
        `.react-flow__handle[data-nodeid="${START_BLOCK_ID}"].target.connectable`,
      ),
    ).toBeNull();
  });

  it('Deletes a connection by selecting it and pressing Delete or the delete button', async () => {
    const onChange = vi.fn();
    await draw(<Host initial={REVIEW} editable onChange={onChange} />);

    screen.getByRole('group', { name: 'Review에서 Is it mine까지' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByText('연결 1개를 선택했습니다.')).toBeInTheDocument();
    await userEvent.keyboard('{Delete}');

    expect(onChange.mock.lastCall?.[0].edges).toEqual(
      edges('n2>n3:match', 'n2>n4:default'),
    );

    screen
      .getByRole('group', { name: 'Is it mine에서 Fix까지, true일 때' })
      .focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(screen.getByRole('button', { name: '연결 삭제' }));

    expect(onChange.mock.lastCall?.[0].edges).toEqual(edges('n2>n4:default'));
  });

  it('Connects when pressing output point and then input point of another node in sequence', async () => {
    const onChange = vi.fn();
    const open = definitionOf({
      nodes: [
        agent('a', { name: '가' }),
        condition('c', { name: '나' }),
        agent('b', { name: '다' }),
      ],
      edges: edges('a>c'),
    });
    await draw(<Host initial={open} editable onChange={onChange} />);

    await userEvent.click(handle('c', 'source', 'case:default'));
    await userEvent.click(handle('b', 'target'));

    expect(onChange.mock.lastCall?.[0].edges).toEqual(
      edges('a>c', 'c>b:default'),
    );
  });

  it('returns a non-cyclic connection and shows the reason', async () => {
    const onChange = vi.fn();
    await draw(<Host initial={REVIEW} editable onChange={onChange} />);

    await userEvent.click(handle('n3', 'source'));
    await userEvent.click(handle('n1', 'target'));

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      '반복하려면 회차 검토 노드에서 반복 시작 노드를 지정하세요.',
    );
    await userEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('returns a non-cyclic output and shows the reason', async () => {
    await draw(<Host initial={REVIEW} editable />);

    await userEvent.click(handle('n1', 'source'));
    await userEvent.click(handle('n4', 'target'));

    expect(screen.getByRole('alert')).toHaveTextContent(
      '이미 연결된 출력입니다.',
    );
  });

  it('keeps all node positions updated by 5px with arrow keys', async () => {
    const onChange = vi.fn();
    await draw(<Host initial={REVIEW} editable onChange={onChange} />);

    clickNode('Report');
    await userEvent.keyboard('{ArrowDown}');

    const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    expect(next.nodes.map((node) => node.ui)).toEqual([
      { x: 0, y: 0 },
      { x: STEP, y: 0 },
      { x: STEP * 2, y: 0 },
      { x: STEP * 2, y: NODE_HEIGHT + ROW_GAP + 5 },
    ]);
  });

  async function drawEditorAtWidth(width: number) {
    stubFlowDom({
      size: (element) =>
        element.classList.contains('react-flow__node')
          ? { width: NODE_WIDTH, height: NODE_HEIGHT }
          : { width, height: 600 },
    });
    const onChange = vi.fn();
    await draw(<Host initial={REVIEW} editable onChange={onChange} />);
    // At the same screen distance, a reduced canvas causes movement to appear farther away.
    const zoom = Math.min(1, (width - 72) / (STEP * 4 + NODE_WIDTH));
    await screen.findByText(`${Math.round(zoom * 100)}%`);
    return { onChange, zoom };
  }

  it.each([1860, 800])(
    'keeps the node position in the settings panel when dragged at width %ipx',
    async (width) => {
      const { onChange, zoom } = await drawEditorAtWidth(width);
      const before = viewportOf();
      dragNode(nodeNamed('Report'), { x: 100, y: 40 });
      expect(viewportOf()).toBe(before);
      expect(nodeNamed('Report')).not.toHaveClass('selected');

      const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
      expect(next.nodes.find((item) => item.id === 'n4')?.ui).toEqual({
        x: STEP * 2 + Math.round(100 / zoom),
        y: NODE_HEIGHT + ROW_GAP + Math.round(40 / zoom),
      });
    },
  );

  it.each([1860, 800])(
    'keeps the start block position in ui.start when dragged at width %ipx',
    async (width) => {
      const { onChange, zoom } = await drawEditorAtWidth(width);
      dragNode(startBlock(), { x: -40, y: 60 });

      const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
      expect(next.ui).toEqual({
        icon: { name: 'workflow', color: 'grey' },
        start: {
          x: -STEP - Math.round(40 / zoom),
          y: Math.round(60 / zoom),
        },
      });
      expect(next.nodes[0]?.ui).toEqual({ x: 0, y: 0 });
    },
  );

  it('keeps the empty state and indicates the start block exists', async () => {
    await draw(<WorkflowGraph definition={definitionOf()} editable />);

    expect(screen.getByText('노드가 없습니다.')).toBeInTheDocument();
    expect(startBlock()).toBeInTheDocument();
  });
});

describe('keeps node positions in WorkflowGraph', () => {
  it('keeps the current drawn position for a node that previously had no position, and prevents automatic layout from moving it', async () => {
    const onChange = vi.fn();
    const open = definitionOf({
      nodes: [
        agent('a', { name: '가' }),
        condition('c', { name: '나' }),
        agent('b', { name: '다' }),
      ],
      edges: edges('a>c'),
    });
    await draw(<Host initial={open} editable onChange={onChange} />);
    const before = ['a', 'c', 'b'].map(placeOf);

    await userEvent.click(handle('c', 'source', 'case:default'));
    await userEvent.click(handle('b', 'target'));

    const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    expect(next.edges).toEqual(edges('a>c', 'c>b:default'));
    expect(next.nodes.every((node) => node.ui !== undefined)).toBe(true);
    expect(['a', 'c', 'b'].map(placeOf)).toEqual(before);
  });

  it('removes node without shifting remaining node to its position or moving node below', async () => {
    const onChange = vi.fn();
    await draw(<Host initial={REVIEW} editable onChange={onChange} />);

    clickNode('Fix');
    await userEvent.keyboard('{Delete}');

    const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    expect(next.nodes.map((node) => [node.id, node.ui])).toEqual([
      ['n1', { x: 0, y: 0 }],
      ['n2', { x: STEP, y: 0 }],
      ['n4', { x: STEP * 2, y: NODE_HEIGHT + ROW_GAP }],
    ]);
  });

  it('parent sets pin reference to current position before graph edit from outside', async () => {
    const graph = createRef<WorkflowGraphHandle>();
    await draw(<WorkflowGraph ref={graph} definition={REVIEW} editable />);

    const pinned = graph.current!.pin(REVIEW);

    expect(pinned.nodes.map((node) => node.ui)).toEqual([
      { x: 0, y: 0 },
      { x: STEP, y: 0 },
      { x: STEP * 2, y: 0 },
      { x: STEP * 2, y: NODE_HEIGHT + ROW_GAP },
    ]);
    // The start block is positioned at the far left in automatic layout, to the left of the first node.
    expect(pinned.ui).toEqual({
      icon: { name: 'workflow', color: 'grey' },
      start: { x: -STEP, y: 0 },
    });
    expect(REVIEW.nodes[0]!.ui).toBeUndefined();
  });

  it('aligns button places all nodes and start block into automatic layout position', async () => {
    const onChange = vi.fn();
    const scattered = {
      ...definitionOf({
        nodes: [
          agent('a', { name: '가', ui: { x: 500, y: 500 } }),
          agent('b', { name: '나', ui: { x: 0, y: 300 } }),
        ],
        edges: edges('a>b'),
      }),
      ui: {
        icon: { name: 'workflow', color: 'grey' },
        start: { x: 900, y: 900 },
      },
    };
    await draw(<Host initial={scattered} editable onChange={onChange} />);

    await userEvent.click(screen.getByRole('button', { name: '자동 배치' }));

    const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    expect(next.nodes.map((node) => node.ui)).toEqual([
      { x: 0, y: 0 },
      { x: STEP, y: 0 },
    ]);
    expect(next.ui).toEqual({
      icon: { name: 'workflow', color: 'grey' },
      start: { x: -STEP, y: 0 },
    });
  });

  it('read-only has no align button', async () => {
    await draw(<WorkflowGraph definition={REVIEW} />);

    expect(
      screen.queryByRole('button', { name: '자동 배치' }),
    ).not.toBeInTheDocument();
  });
});

describe('WorkflowGraph: output node +', () => {
  it('places + only on output nodes with no following node', async () => {
    const half = definitionOf({
      nodes: [
        agent('a', { name: '가' }),
        condition('c', { name: '나' }),
        agent('b', { name: '다' }),
      ],
      edges: edges('a>c', 'c>b:match'),
    });
    await draw(<Host initial={half} editable createNode={nodeMaker()} />);

    expect(
      screen
        .getAllByRole('button', { name: /노드 추가$/ })
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['나의 그 외 분기에 노드 추가', '다 다음에 노드 추가']);
  });

  it('has no + if read-only or no node creation function', async () => {
    const { rerender } = await draw(<WorkflowGraph definition={REVIEW} />);
    expect(
      screen.queryByRole('button', { name: /노드 추가$/ }),
    ).not.toBeInTheDocument();

    rerender(<WorkflowGraph definition={REVIEW} editable onChange={vi.fn()} />);
    expect(
      screen.queryByRole('button', { name: /노드 추가$/ }),
    ).not.toBeInTheDocument();
  });

  it('when + is clicked and selected, places node one right after output, selects and moves focus', async () => {
    const onChange = vi.fn();
    const createNode = nodeMaker();
    const pair = definitionOf({
      nodes: [agent('a', { name: '가' }), agent('b', { name: '나' })],
      edges: edges('a>b'),
    });
    await draw(
      <Host
        initial={pair}
        editable
        onChange={onChange}
        createNode={createNode}
      />,
    );

    const add = screen.getByRole('button', { name: '나 다음에 노드 추가' });
    await userEvent.click(add);
    expect(add).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('combobox', { name: '노드 검색' })).toHaveFocus();
    await userEvent.click(screen.getByRole('option', { name: '분기' }));

    // The definition received when creating a node already includes its current position.
    expect(createNode).toHaveBeenCalledWith(
      { type: 'switch' },
      expect.objectContaining({
        nodes: [
          expect.objectContaining({ id: 'a', ui: { x: 0, y: 0 } }),
          expect.objectContaining({ id: 'b', ui: { x: STEP, y: 0 } }),
        ],
      }),
    );
    const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    expect(next.edges).toEqual(edges('a>b', 'b>new1'));
    expect(next.nodes.map((node) => [node.id, node.ui])).toEqual([
      ['a', { x: 0, y: 0 }],
      ['b', { x: STEP, y: 0 }],
      ['new1', { x: STEP * 2, y: 0 }],
    ]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(nodeNamed('Route')).toHaveFocus());
    expect(nodeNamed('Route')).toHaveClass('selected');
  });

  it('from output +, searches existing node to connect and hides cyclic targets', async () => {
    const onChange = vi.fn();
    const createNode = nodeMaker();
    const initial = definitionOf({
      nodes: [
        agent('a', { name: '시작' }),
        condition('b', { name: 'Decision' }),
        agent('c', { name: 'Final report' }),
      ],
      edges: edges('a>b'),
    });
    await draw(
      <Host
        initial={initial}
        editable
        onChange={onChange}
        createNode={createNode}
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Decision의 그 외 분기에 노드 추가' }),
    );
    expect(
      screen.getByRole('group', { name: '기존 노드에 연결' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: '시작' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: 'Decision' }),
    ).not.toBeInTheDocument();
    await userEvent.keyboard('Final{Enter}');
    expect(createNode).not.toHaveBeenCalled();
    expect(onChange.mock.lastCall?.[0].edges).toEqual(
      edges('a>b', 'b>c:default'),
    );
    await waitFor(() => expect(nodeNamed('Final report')).toHaveFocus());
  });

  it('true branch node is placed above, false branch node below, and connected to branches', async () => {
    const onChange = vi.fn();
    await draw(
      <Host
        initial={definitionOf({ nodes: [condition('c', { name: '나' })] })}
        editable
        onChange={onChange}
        createNode={nodeMaker()}
      />,
    );

    await userEvent.click(
      screen.getByRole('button', { name: '나의 그 외 분기에 노드 추가' }),
    );
    await userEvent.click(screen.getByRole('option', { name: '에이전트' }));
    let next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    expect(next.edges).toEqual(edges('c>new1:default'));
    expect(next.nodes[1]?.ui).toEqual({
      x: STEP,
      y: NODE_HEIGHT / 2 + ROW_GAP / 2,
    });

    await waitForGraph(4);
    await userEvent.click(
      screen.getByRole('button', { name: '나의 true 분기에 노드 추가' }),
    );
    await userEvent.click(screen.getByRole('option', { name: '에이전트' }));
    next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    expect(next.edges).toEqual(edges('c>new1:default', 'c>new2:match'));
    const top = next.nodes[2]!.ui!;
    expect(top.x).toBe(STEP);
    expect(top.y).toBeLessThan(0);
  });

  it('returns a plus sign at the output point of the start block when no node exists and adds the selected node to the right side of the block as the first node', async () => {
    const onChange = vi.fn();
    await draw(
      <Host
        initial={definitionOf({
          start: '',
          nodes: [agent('a', { name: '가' })],
        })}
        editable
        onChange={onChange}
        createNode={nodeMaker()}
      />,
    );

    await userEvent.click(
      screen.getByRole('button', { name: '시작 노드 추가' }),
    );
    await userEvent.click(screen.getByRole('option', { name: '에이전트' }));

    const next = onChange.mock.lastCall?.[0] as WorkflowDefinition;
    expect(next.start).toBe('new1');
    expect(next.edges).toEqual([]);
    const block = next.ui!.start!;
    expect(next.nodes[1]?.ui?.x).toBe(block.x + STEP);
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: '시작 노드 추가' }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole('group', { name: '시작에서 새 에이전트까지' }),
    ).toBeInTheDocument();
  });

  it('hides the start block add button when the workflow already has a node', async () => {
    await draw(<Host initial={REVIEW} editable createNode={nodeMaker()} />);

    expect(
      screen.queryByRole('button', { name: '시작 노드 추가' }),
    ).not.toBeInTheDocument();
  });

  it.each([260, 500])(
    'keeps the node selector popup from overflowing outside the editor at height %ipx',
    async (height) => {
      const { container } = await draw(
        <Host initial={REVIEW} editable createNode={nodeMaker()} />,
      );
      const graph = container.querySelector<HTMLElement>('.yc-graph')!;
      const add = screen.getByRole('button', {
        name: 'Report 다음에 노드 추가',
      });
      vi.spyOn(graph, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(200, 80, 740, height),
      );
      vi.spyOn(add, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(750, 80 + height / 2, 22, 22),
      );
      await userEvent.click(add);
      const { top, maxHeight } = screen.getByRole('dialog', {
        name: '노드 추가',
      }).style;
      expect(parseFloat(top) + parseFloat(maxHeight)).toBeLessThanOrEqual(
        height - 8,
      );
    },
  );

  it('returns focus to the plus sign when closing the selector with Escape', async () => {
    const onChange = vi.fn();
    await draw(
      <Host
        initial={REVIEW}
        editable
        onChange={onChange}
        createNode={nodeMaker()}
      />,
    );

    const add = screen.getByRole('button', { name: 'Report 다음에 노드 추가' });
    await userEvent.click(add);
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(add).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the same zoom level and positions the added node visibly off-screen', async () => {
    await draw(<Host initial={REVIEW} editable createNode={nodeMaker()} />);
    const before = viewportOf();
    const scale = before.match(/scale\(([^)]+)\)/)?.[1];

    await userEvent.click(
      screen.getByRole('button', { name: 'Report 다음에 노드 추가' }),
    );
    await userEvent.click(screen.getByRole('option', { name: '에이전트' }));

    await waitFor(() => expect(viewportOf()).not.toBe(before));
    expect(viewportOf()).toContain(`scale(${scale})`);
  });
});

describe('keeps the same session in WorkflowGraph', () => {
  /** Review reflection specifies a session from the development node. */
  const SHARED = definitionOf({
    nodes: [
      agent('dev', { name: 'Development' }),
      condition('check', { name: '통과했나', left: 'dev.ok' }),
      agent('review', { name: 'Review', agent: 'codex' }),
      agent('fix', {
        name: 'Apply feedback',
        session: { mode: 'continue', from: 'dev' },
      }),
    ],
    edges: edges('dev>check', 'check>review:match', 'review>fix'),
  });

  const cardOf = (nodeId: string) =>
    document.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${nodeId}"]`,
    )!;
  /** The color of the strip and the icon color. Null if no strip exists. */
  const tonesOf = (nodeId: string) => ({
    stripe:
      cardOf(nodeId).querySelector<HTMLElement>('.yc-node-stripe')?.dataset
        .tone ?? null,
    icon: cardOf(nodeId).querySelector<HTMLElement>('.yc-node-icon')?.dataset
      .tone,
  });
  /** Nodes are rendered with a blurred effect (including start blocks). */
  const dimmed = () =>
    [
      ...document.querySelectorAll<HTMLElement>('.react-flow__node.yc-dimmed'),
    ].map((node) => node.dataset.id);

  it('keeps nodes from the same session styled with the same color in the left panel and icon, while other nodes remain unchanged', async () => {
    await draw(<WorkflowGraph definition={SHARED} />);

    expect(tonesOf('dev')).toEqual({ stripe: 'teal', icon: 'teal' });
    expect(tonesOf('fix')).toEqual({ stripe: 'teal', icon: 'teal' });
    expect(tonesOf('review')).toEqual({ stripe: null, icon: 'violet' });
    expect(tonesOf('check')).toEqual({ stripe: null, icon: 'amber' });
    expect(tonesOf('@trigger:t1')).toEqual({ stripe: null, icon: 'green' });
    expect(tonesOf(START_BLOCK_ID)).toEqual({ stripe: null, icon: 'blue' });
    // The text of the session row remains unchanged.
    expect(cardOf('fix')).toHaveTextContent('세션재사용 · Development');
  });

  it('keeps the tooltip text and accessibility name visible when hovering over another node from the same session', async () => {
    await draw(<WorkflowGraph definition={SHARED} />);

    expect(
      screen.getByRole('group', {
        name: '에이전트 노드 Development, 같은 세션: Apply feedback',
      }),
    ).toBe(cardOf('dev'));
    expect(cardOf('fix').querySelector('.yc-node-box')).toHaveAttribute(
      'title',
      '같은 세션: Development',
    );
    expect(cardOf('review').querySelector('.yc-node-box')).not.toHaveAttribute(
      'title',
    );
  });

  it('hovers over a node in a bundle keeps only that bundle highlighted and others faded then restores on click', async () => {
    await draw(<WorkflowGraph definition={SHARED} />);
    expect(dimmed()).toEqual([]);

    fireEvent.mouseEnter(cardOf('dev'));
    expect(dimmed()).toEqual([
      '@trigger:t1',
      START_BLOCK_ID,
      'check',
      'review',
    ]);

    fireEvent.mouseLeave(cardOf('dev'));
    expect(dimmed()).toEqual([]);

    // Nodes not part of a group are not blurred when lifted.
    fireEvent.mouseEnter(cardOf('review'));
    expect(dimmed()).toEqual([]);
  });

  it('when a selected node is in a bundle fades other nodes and restores the selected node on mouse leave', async () => {
    const { rerender } = await draw(
      <WorkflowGraph definition={SHARED} selected="fix" />,
    );
    expect(dimmed()).toEqual([
      '@trigger:t1',
      START_BLOCK_ID,
      'check',
      'review',
    ]);

    // The node under the mouse cursor is prioritized first.
    fireEvent.mouseEnter(cardOf('review'));
    expect(dimmed()).toEqual([]);
    fireEvent.mouseLeave(cardOf('review'));
    expect(dimmed()).toEqual([
      '@trigger:t1',
      START_BLOCK_ID,
      'check',
      'review',
    ]);

    rerender(<WorkflowGraph definition={SHARED} selected="review" />);
    expect(dimmed()).toEqual([]);
    rerender(<WorkflowGraph definition={SHARED} selected={START_BLOCK_ID} />);
    expect(dimmed()).toEqual([]);
  });

  it('passes a session setting change returns immediate color update', async () => {
    const { rerender } = await draw(
      <WorkflowGraph definition={SHARED} editable onChange={vi.fn()} />,
    );
    expect(tonesOf('dev').stripe).toBe('teal');

    // Review reflection switches a reused session from development to review mode.
    const changed = {
      ...SHARED,
      nodes: SHARED.nodes.map((node) =>
        node.id === 'fix'
          ? agent('fix', {
              name: 'Apply feedback',
              agent: 'codex',
              session: { mode: 'continue', from: 'review' },
            })
          : node,
      ),
    };
    rerender(
      <WorkflowGraph definition={changed} editable onChange={vi.fn()} />,
    );
    expect(tonesOf('dev')).toEqual({ stripe: null, icon: 'violet' });
    expect(tonesOf('review')).toEqual({ stripe: 'teal', icon: 'teal' });
    expect(tonesOf('fix')).toEqual({ stripe: 'teal', icon: 'teal' });

    rerender(
      <WorkflowGraph
        definition={{
          ...changed,
          nodes: changed.nodes.map((node) =>
            node.id === 'fix' ? agent('fix', { name: 'Apply feedback' }) : node,
          ),
        }}
        editable
        onChange={vi.fn()}
      />,
    );
    expect(document.querySelector('.yc-node-stripe')).toBeNull();
  });
});

describe('WorkflowGraph: unreachable areas', () => {
  it('without ResizeObserver draws node name list and selection remains unchanged', async () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const onSelect = vi.fn();
    render(
      <Graph
        catalog={indexPlugins()}
        definition={REVIEW}
        onSelect={onSelect}
        renderBelow={(node) => (node.id === 'n1' ? <span>PR-12</span> : null)}
      />,
    );

    const list = screen.getByRole('list', { name: '노드 목록' });
    expect(
      within(list)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Review', 'Is it mine', 'Fix', 'Report']);
    expect(within(list).getByText('PR-12')).toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: 'Fix' }));
    expect(onSelect).toHaveBeenCalledWith('n3');

    // The start block is set by a button outside of the list
    await userEvent.click(
      screen.getByRole('button', { name: '시작 블록, 트리거 1개' }),
    );
    expect(onSelect).toHaveBeenLastCalledWith(START_BLOCK_ID);
  });
});

describe('WorkflowGraph: skipped connections', () => {
  /** The condition skips one step. Automatic layout places four nodes in a single row */
  const SKIP = definitionOf({
    nodes: [
      agent('review', { name: 'Review' }),
      condition('mine', { name: 'Is it mine' }),
      agent('fix', { name: 'Fix' }),
      agent('report', { name: 'Report' }),
    ],
    edges: edges(
      'review>mine',
      'mine>fix:match',
      'fix>report',
      'mine>report:default',
    ),
  });
  const label = (text: string) =>
    [...document.querySelectorAll<HTMLElement>('.yc-edge-label')].find(
      (item) => item.textContent === text,
    )!;
  const pathOf = (edgeId: string) =>
    document
      .querySelector(`[data-id="${edgeId}"] .react-flow__edge-path`)!
      .getAttribute('d')!;

  it('false connection passing through a node routes below that node and places label on the path', async () => {
    await draw(<WorkflowGraph definition={SKIP} />);

    const lane = NODE_HEIGHT + LANE_GAP;
    expect(label('그 외').style.transform).toContain(`${lane}px)`);
    expect(pathOf('mine>report:default')).toContain(` ${lane} `);
    // Connections without a blocking element remain unchanged
    expect(pathOf('mine>report:default')).not.toBe(pathOf('mine>fix:match'));
    expect(label('true').style.transform).not.toContain(`${lane}px)`);
  });

  it('draws height down to the node below it', async () => {
    stubFlowDom({
      size: (element) =>
        element.classList.contains('react-flow__node')
          ? {
              width: NODE_WIDTH,
              height: element.querySelector('.yc-node-below p')
                ? 300
                : NODE_HEIGHT,
            }
          : { width: 800, height: 600 },
    });
    await draw(
      <WorkflowGraph
        definition={SKIP}
        renderBelow={(node) => (node.id === 'fix' ? <p>작업 여럿</p> : null)}
      />,
    );

    expect(label('그 외').style.transform).toContain(`${300 + LANE_GAP}px)`);
  });

  it('in read-only mode when task list grows or shrinks on reload redraws accordingly', async () => {
    stubFlowDom({
      size: (element) =>
        element.classList.contains('react-flow__node')
          ? {
              width: NODE_WIDTH,
              height: element.querySelector('.yc-node-below p')
                ? 300
                : NODE_HEIGHT,
            }
          : { width: 800, height: 600 },
    });
    const view = (tasks: boolean) => (
      <WorkflowGraph
        definition={SKIP}
        renderBelow={(node) =>
          tasks && node.id === 'fix' ? <p>작업 여럿</p> : null
        }
      />
    );
    const { rerender } = await draw(view(false));
    expect(label('그 외').style.transform).toContain(
      `${NODE_HEIGHT + LANE_GAP}px)`,
    );

    rerender(view(true));
    await remeasure();
    expect(label('그 외').style.transform).toContain(`${300 + LANE_GAP}px)`);

    rerender(view(false));
    await remeasure();
    expect(label('그 외').style.transform).toContain(
      `${NODE_HEIGHT + LANE_GAP}px)`,
    );
  });

  it('cyclic connections can be selected and deleted with the Delete key', async () => {
    const onChange = vi.fn();
    await draw(<Host initial={SKIP} editable onChange={onChange} />);

    screen
      .getByRole('group', { name: 'Is it mine에서 Report까지, 그 외일 때' })
      .focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByText('연결 1개를 선택했습니다.')).toBeInTheDocument();
    await userEvent.keyboard('{Delete}');

    expect(onChange.mock.lastCall?.[0].edges).toEqual(
      edges('review>mine', 'mine>fix:match', 'fix>report'),
    );
  });
});
