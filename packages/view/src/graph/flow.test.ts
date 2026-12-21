import { indexPlugins } from '../plugins/model';
import { describe, expect, it } from 'vitest';
import { START_EDGE_ID, START_BLOCK_ID } from '../workflow';
import { createT } from '../i18n';
import { agent, condition, definitionOf, edges, plugin } from './fixtures';
import {
  freeOutputs,
  nodeKind,
  toFlowEdges,
  toFlowNodes,
  toStartNode,
} from './flow';
import { sessionGroups } from './session-groups';

const t = createT('ko');

/** Only extract node names from the loaded plugin. */
const pluginTitle = (use: string) =>
  use === 'telegram/send-message' ? '메시지 전송' : undefined;

const definition = definitionOf({
  nodes: [
    agent('n1', { name: 'Review' }),
    condition('n2', { name: 'Is it mine', left: 'n1.mine' }),
    plugin('n3', { name: 'Report', use: 'telegram/send-message' }),
  ],
  edges: edges('n1>n2', 'n2>n3:match', 'n2>ghost:default'),
});

describe('freeOutputs', () => {
  it('returns empty output when node has no outgoing connections', () => {
    expect(freeOutputs(definition, definition.nodes[0]!)).toEqual([]);
    expect(freeOutputs(definition, definition.nodes[2]!)).toEqual(['next']);
  });

  it('keeps empty branches only when condition node has no connections', () => {
    const one = definitionOf({
      nodes: [condition('c'), agent('a')],
      edges: edges('c>a:match'),
    });

    expect(freeOutputs(one, one.nodes[0]!)).toEqual(['case:default']);
    expect(freeOutputs(definition, definition.nodes[1]!)).toEqual([]);
  });
});

describe('nodeKind', () => {
  it('identifies agent and condition node types by name, plugin node by plugin name', () => {
    expect(nodeKind(agent('a'), t)).toBe('에이전트');
    expect(nodeKind(condition('c'), t)).toBe('분기');
    expect(
      nodeKind(plugin('p', { use: 'telegram/send-message' }), t, pluginTitle),
    ).toBe('메시지 전송');
  });

  it('shows use when node does not exist in loaded plugin', () => {
    expect(nodeKind(plugin('p', { use: 'jira/comment' }), t, pluginTitle)).toBe(
      'jira/comment',
    );
    expect(nodeKind(plugin('p', { use: 'telegram/send-message' }), t)).toBe(
      'telegram/send-message',
    );
  });
});

describe('toFlowNodes', () => {
  it.each(['__proto__', 'constructor', 'toString'])(
    'does not inherit properties from %s during measurement',
    (id) => {
      const def = definitionOf({ nodes: [agent(id)] });
      const [node] = toFlowNodes(def, {
        positions: {},
        sizes: {},
        marks: {},
        selected: null,
        editable: true,
        t,
      });
      expect(node?.position).toEqual({ x: 0, y: 0 });
      expect(node?.measured).toBeUndefined();
      expect(node?.data.mark).toBeUndefined();
    },
  );
  const nodes = toFlowNodes(definition, {
    positions: { n1: { x: 1, y: 2 } },
    sizes: { n1: { width: 280, height: 90 } },
    selected: 'n2',
    marks: { n3: 'error' },
    editable: true,
    t,
    catalog: { ...indexPlugins(), pluginTitle },
  });

  it('stores position, size, toggle, display, and node type per node', () => {
    expect(nodes.map((node) => node.id)).toEqual(['n1', 'n2', 'n3']);
    expect(nodes[0]).toMatchObject({
      position: { x: 1, y: 2 },
      measured: { width: 280, height: 90 },
      selected: false,
    });
    expect(nodes[1]?.selected).toBe(true);
    expect(nodes[2]?.data.mark).toBe('error');
    expect(nodes.map((node) => node.data.kind)).toEqual([
      '에이전트',
      '분기',
      '메시지 전송',
    ]);
  });

  it('holds subtitle and row data for card content', () => {
    expect(nodes[0]?.data.card.subtitle).toBe('에이전트 · claude · sonnet');
    expect(nodes[1]?.data.card.sections.map((s) => s.rows[0]?.value)).toEqual([
      '{Review.mine}',
    ]);
    expect(nodes[1]?.data.card.branches).toBe(2);
    expect(nodes[2]?.data.card.subtitle).toBe('메시지 전송');
  });

  it('keeps output without next node only in edit mode', () => {
    expect(nodes.map((node) => node.data.free)).toEqual([[], [], ['next']]);
    expect(
      toFlowNodes(definition, {
        positions: {},
        sizes: {},
        selected: null,
        editable: false,
        t,
      }).map((node) => node.data.free),
    ).toEqual([[], [], []]);
  });

  it('allows deletion of first node (start block line is broken)', () => {
    expect(nodes.map((node) => node.deletable)).toEqual([true, true, true]);
  });

  it('informs screen reader of type, name, and issue', () => {
    expect(nodes[0]?.ariaLabel).toBe('에이전트 노드 Review');
    expect(nodes[2]?.ariaLabel).toBe('메시지 전송 노드 Report, 오류 있음');
  });

  it('keeps nodes in a bundle with the same session color and session name in accessibility', () => {
    const shared = definitionOf({
      nodes: [
        agent('dev', { name: 'Development' }),
        agent('review', { name: 'Review' }),
        agent('fix', {
          name: 'Apply feedback',
          session: { mode: 'continue', from: 'dev' },
        }),
        agent('wrap', {
          name: 'Finish',
          session: { mode: 'continue', from: 'fix' },
        }),
      ],
      edges: edges('dev>review', 'review>fix', 'fix>wrap'),
    });
    const [dev, review, fix] = toFlowNodes(shared, {
      positions: {},
      sizes: {},
      selected: null,
      marks: { fix: 'error' },
      editable: false,
      t,
      sessions: sessionGroups(shared),
    });

    expect(dev?.data.session).toEqual({
      tone: 'teal',
      label: '같은 세션: Apply feedback, Finish',
    });
    expect(dev?.ariaLabel).toBe(
      '에이전트 노드 Development, 같은 세션: Apply feedback, Finish',
    );
    expect(fix?.ariaLabel).toBe(
      '에이전트 노드 Apply feedback, 오류 있음, 같은 세션: Development, Finish',
    );
    expect(review?.data).not.toHaveProperty('session');
    expect(review?.ariaLabel).toBe('에이전트 노드 Review');
  });

  it('keeps read-only from being dragged or linked', () => {
    const [first] = toFlowNodes(definition, {
      positions: {},
      sizes: {},
      selected: null,
      editable: false,
      t,
    });

    expect(first).toMatchObject({ draggable: false, connectable: false });
  });
});

describe('toStartNode', () => {
  const options = {
    positions: { [START_BLOCK_ID]: { x: -300, y: 4 } },
    sizes: { [START_BLOCK_ID]: { width: 280, height: 120 } },
    selected: START_BLOCK_ID,
    marks: { [START_BLOCK_ID]: 'warning' as const },
    editable: true,
    t,
  };

  it('keeps start block with reservation ID, size, selection, display, and card and prevents deletion', () => {
    const block = toStartNode(definition, options);

    expect(block).toMatchObject({
      id: '@entry',
      type: 'start',
      position: { x: -300, y: 4 },
      measured: { width: 280, height: 120 },
      selected: true,
      draggable: true,
      connectable: true,
      deletable: false,
      data: { mark: 'warning', free: [] },
    });
    expect(block.data.card.subtitle).toBe('항목당 작업 1개');
  });

  it('keeps screen reader aware of trigger count and issue', () => {
    expect(toStartNode(definition, options).ariaLabel).toBe(
      '시작 블록, 트리거 1개, 경고 있음',
    );
    expect(
      toStartNode(definitionOf({ triggers: [] }), {
        ...options,
        marks: {},
      }).ariaLabel,
    ).toBe('시작 블록, 트리거 0개');
  });

  it('keeps block output empty only in edit mode when no first node exists', () => {
    const empty = { ...definition, start: '' };

    expect(toStartNode(empty, options).data.free).toEqual(['next']);
    expect(
      toStartNode({ ...definition, start: 'gone' }, options).data.free,
    ).toEqual(['next']);
    expect(toStartNode(empty, { ...options, editable: false })).toMatchObject({
      draggable: false,
      connectable: false,
      deletable: false,
      data: { free: [] },
    });
  });
});

describe('toFlowEdges', () => {
  const flowEdges = toFlowEdges(definition, {
    selectedEdges: ['n1>n2'],
    editable: true,
    t,
  });

  it('keeps connection from start block to first node at the front, and omits connections to non-existent nodes', () => {
    expect(flowEdges.map((edge) => edge.id)).toEqual([
      START_EDGE_ID,
      'n1>n2',
      'n2>n3:match',
      '@trigger:t1>entry',
    ]);
    expect(flowEdges.at(-1)).toMatchObject({
      source: '@trigger:t1',
      target: START_BLOCK_ID,
      deletable: false,
      reconnectable: false,
      selectable: false,
    });
  });

  it('keeps connection to first node exiting block output and allows deletion', () => {
    expect(flowEdges[0]).toMatchObject({
      id: '@start',
      source: '@entry',
      sourceHandle: null,
      target: 'n1',
      deletable: true,
      data: { label: null },
      ariaLabel: '시작에서 Review까지',
    });
  });

  it('draws no start edge when the first node is empty or missing', () => {
    for (const start of ['', 'gone']) {
      expect(
        toFlowEdges(
          { ...definition, start },
          { selectedEdges: [], editable: true, t },
        ).map((edge) => edge.id),
      ).toEqual(['n1>n2', 'n2>n3:match', '@trigger:t1>entry']);
    }
  });

  it('keeps conditional branch connections exiting branch output and appends true/false labels', () => {
    expect(flowEdges[2]).toMatchObject({
      source: 'n2',
      sourceHandle: 'case:match',
      target: 'n3',
      data: { label: 'true' },
      ariaLabel: 'Is it mine에서 Report까지, true일 때',
    });
    expect(flowEdges[1]).toMatchObject({
      sourceHandle: null,
      selected: true,
      data: { label: null },
      ariaLabel: 'Review에서 Is it mine까지',
    });
  });

  it('returns an arrow indicating direction at connection end', () => {
    expect(flowEdges[1]?.markerEnd).toMatchObject({ type: 'arrowclosed' });
    expect(flowEdges[0]?.markerEnd).toMatchObject({ type: 'arrowclosed' });
  });

  it('assigns height to paths that need to go back', () => {
    const routed = toFlowEdges(definition, {
      selectedEdges: [],
      editable: false,
      t,
      lanes: { 'n2>n3:match': 120 },
    });

    expect(routed.map((edge) => edge.data?.lane)).toEqual([
      null,
      null,
      120,
      null,
    ]);
  });
});
