import { Background, ConnectionLineType, Panel, ReactFlow, ReactFlowProvider, type Connection } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import type { NodeDefinition, WorkflowDefinition } from '@yes-chef/core/api';
import { useId, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { useT, type TextKey } from '../i18n';
import { own } from '../json';
import { useTheme } from '../theme';
import { isTyping, Button, cx, IconButton, Icons } from '../ui';
import { FlowControls } from '../ui/FlowControls';
import * as workflow from '../workflow';
import { useCanvas, type CanvasProps } from './canvas';
import { cardHeight, nodeCard } from './card';
import { connectionChoices } from './choices';
import { branchOf, nodeKind, type FlowEdge, type FlowNode } from './flow';
import './graph.css';
import { GraphEdge } from './GraphEdge';
import { AddContext, ContentContext, GraphNode, outputKey, type RenderBelow, type RenderTrigger } from './GraphNode';
import { nodeRects, NODE_WIDTH, roundPoint } from './layout';
import { NodePicker } from './NodePicker';
import { placeAfter } from './place';

export interface WorkflowGraphHandle {
  pin(definition: WorkflowDefinition): WorkflowDefinition;
}

export interface WorkflowGraphProps extends CanvasProps {
  /** Node border color can be set based on the data-signal (blue, amber, red) of the element directly below it */
  renderBelow?: RenderBelow;
  renderTrigger?: RenderTrigger;
  createNode?(choice: workflow.NodeChoice, definition: WorkflowDefinition): NodeDefinition;
  className?: string;
  ref?: Ref<WorkflowGraphHandle>;
}

// React Flow maintains the same reference to avoid re-registering node types on every render
const NODE_TYPES = { workflow: GraphNode, trigger: GraphNode, start: GraphNode };
const EDGE_TYPES = { workflow: GraphEdge };
const PICKER = { width: 300, height: 380, gap: 8 };

function pickerSpot(trigger: DOMRect, box: DOMRect) {
  const { width, height, gap } = PICKER;
  // Matches position and actual drawn height to prevent the editor from scrolling when focus shifts
  const maxHeight = Math.min(height, Math.max(160, box.height - gap * 2));
  const fitX = Math.max(gap, box.width - width - gap);
  let left = trigger.right - box.left + gap;
  if (left > fitX) left = trigger.left - box.left - width - gap;
  const top = trigger.top - box.top - gap;
  return {
    left: Math.min(Math.max(left, gap), fitX),
    top: Math.min(Math.max(top, gap), Math.max(gap, box.height - maxHeight - gap)),
    maxHeight,
  };
}

export function WorkflowGraph(props: WorkflowGraphProps) {
  // React Flow cannot render in places that can't be reached like jsdom, so only node list is displayed
  if (typeof ResizeObserver === 'undefined') return <NodeList {...props} />;
  return (
    <ReactFlowProvider>
      <FlowGraph {...props} />
    </ReactFlowProvider>
  );
}

function FlowGraph(props: WorkflowGraphProps) {
  const { definition, editable = false, selected, onSelect, renderBelow, onChange, createNode, className, ref } = props;
  const t = useT();
  const { scheme } = useTheme();
  const flowId = `workflow-graph-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  const blockHint = `${flowId}-block-hint`;
  const canvas = useCanvas(props, blockHint);
  const { root, catalog, shown, sizes, pin, chosenEdges } = canvas;
  useImperativeHandle(ref, () => ({ pin }), [pin]);
  const [problem, setProblem] = useState<TextKey | null>(null);
  const [picking, setPicking] = useState<{ output: workflow.Output; style: ReturnType<typeof pickerSpot> } | null>(
    null,
  );
  const pickTrigger = useRef<HTMLElement | null>(null);
  const canAdd = editable && createNode !== undefined && onChange !== undefined;
  function closePicker() {
    setPicking(null);
    const trigger = pickTrigger.current;
    pickTrigger.current = null;
    if (trigger?.isConnected) trigger.focus();
  }
  function openPicker(output: workflow.Output, trigger: HTMLElement) {
    if (picking && outputKey(picking.output) === outputKey(output)) return closePicker();
    const box = root.current?.getBoundingClientRect();
    if (!box) return;
    pickTrigger.current = trigger;
    setPicking({ output, style: pickerSpot(trigger.getBoundingClientRect(), box) });
  }
  function apply(result: workflow.EditResult, focus?: string) {
    if ('problem' in result) return setProblem(`graph.problem.${result.problem}`);
    setProblem(null);
    canvas.change(result.definition);
    if (focus !== undefined) {
      canvas.setReveal({ id: focus, focus: true });
      onSelect?.(focus);
    }
  }
  function insert(choice: workflow.NodeChoice) {
    if (!picking || !createNode) return;
    const { output } = picking;
    pickTrigger.current = null;
    closePicker();
    const base = pin();
    const boxes = nodeRects(base, shown, sizes);
    const source = boxes.get(output.from);
    if (!source) return;
    const node = createNode(choice, base);
    const kind = nodeKind(node, t, catalog.pluginTitle);
    const card = nodeCard({ ...base, nodes: [...base.nodes, node] }, node, { t, kind, catalog });
    const size = { width: NODE_WIDTH, height: cardHeight(card) };
    const point = placeAfter({
      source,
      when: output.when === undefined ? undefined : output.when !== 'default',
      size,
      others: [...boxes.values()],
    });
    apply(workflow.addAfter(base, { ...node, ui: roundPoint(point) }, output), node.id);
  }
  const onConnect = ({ source, target, sourceHandle }: Connection, replace = false) => {
    const when = branchOf(sourceHandle);
    const link = replace && source !== workflow.START_BLOCK_ID ? workflow.setNext : workflow.connectNodes;
    apply(link(pin(), { from: source, to: target, when }));
  };
  function remove() {
    const node = !chosenEdges.length && selected && workflow.nodeById(definition, selected);
    const trigger = !chosenEdges.length && workflow.triggerNodes(definition).find((entry) => entry.id === selected);
    if (trigger) {
      canvas.change(pin({ ...definition, triggers: definition.triggers.toSpliced(trigger.index, 1) }));
      onSelect?.(null);
      return;
    }
    if (!chosenEdges.length && !node) return;
    setProblem(null);
    canvas.clearEdges();
    const base = pin();
    const next = workflow.removeElements(base, { nodes: node ? [node.id] : [], edges: chosenEdges });
    if (next !== base) canvas.change(next);
    if (node) onSelect?.(null);
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!editable || isTyping(event.target) || !['Delete', 'Backspace'].includes(event.key)) return;
    event.preventDefault();
    remove();
  }
  return (
    <div
      ref={root}
      className={cx('yc-graph', className)}
      data-empty={definition.nodes.length === 0 || undefined}
      onKeyDown={onKeyDown}
    >
      <ContentContext value={{ renderBelow, renderTrigger: props.renderTrigger }}>
        <AddContext
          value={canAdd ? { open: openPicker, active: picking ? outputKey(picking.output) : null } : undefined}
        >
          <ReactFlow<FlowNode, FlowEdge>
            id={flowId}
            aria-label={t('graph.label')}
            {...canvas.flow}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodeMouseEnter={(_, node) => canvas.setHovered(node.id)}
            onNodeMouseLeave={() => canvas.setHovered(null)}
            onConnect={editable ? onConnect : undefined}
            nodesDraggable={editable}
            // When the settings panel opens during drag, the screen moves and the coordinate position changes.
            // Selection is only allowed by click
            selectNodesOnDrag={false}
            nodesConnectable={editable}
            edgesReconnectable={editable}
            onReconnect={editable ? (_, connection) => onConnect(connection, true) : undefined}
            deleteKeyCode={null}
            selectionKeyCode={null}
            multiSelectionKeyCode={null}
            connectionLineType={ConnectionLineType.SmoothStep}
            defaultMarkerColor={null}
            fitView
            fitViewOptions={canvas.fitViewOptions}
            minZoom={0.2}
            forceColorMode={scheme}
          >
            <Background gap={16} size={1} />
            <FlowControls fit={canvas.fitViewOptions} onAutoFitChange={canvas.setAutoFit} />
            {editable && definition.nodes.length > 0 ? (
              <Panel position="top-right">
                <Button title={t('graph.arrangeHint')} onClick={canvas.arrange}>
                  <Icons.Workflow size={14} />
                  {t('graph.arrange')}
                </Button>
              </Panel>
            ) : null}
            {problem ? (
              <Panel position="top-center">
                <div role="alert" className="yc-graph-notice" data-tone="red">
                  <span>{t(problem)}</span>
                  <IconButton label={t('common.close')} onClick={() => setProblem(null)}>
                    <Icons.X size={14} />
                  </IconButton>
                </div>
              </Panel>
            ) : null}
            {editable && chosenEdges.length > 0 ? (
              <Panel position="bottom-center">
                <div className="yc-graph-notice">
                  <span>{t('graph.edgesSelected', { count: chosenEdges.length })}</span>
                  <Button variant="danger" onClick={remove}>
                    {t('graph.deleteEdges')}
                  </Button>
                </div>
              </Panel>
            ) : !canAdd && definition.nodes.length === 0 ? (
              // The start node is positioned in the center even without a node, so the "empty" notification is
              // placed below.
              <Panel position="bottom-center">
                <p className="m-0 text-[12px] text-w-fg-3">{t('graph.empty')}</p>
              </Panel>
            ) : null}
          </ReactFlow>
        </AddContext>
      </ContentContext>
      {editable ? (
        <p id={blockHint} hidden>
          {t('graph.a11y.block')}
        </p>
      ) : null}
      {picking ? (
        <NodePicker
          plugins={catalog}
          className="absolute z-20"
          style={picking.style}
          ignore={pickTrigger}
          onClose={closePicker}
          onPick={insert}
          connect={{
            targets: connectionChoices(definition, picking.output.from, t),
            onPick: (id) => {
              closePicker();
              apply(workflow.connectNodes(pin(), { ...picking.output, to: id }), id);
            },
          }}
        />
      ) : null}
    </div>
  );
}

function NodeList({
  definition,
  selected = null,
  onSelect,
  renderBelow,
  renderTrigger,
  marks,
  className,
}: WorkflowGraphProps) {
  const t = useT();
  return (
    <div className={cx('flex flex-col gap-2 p-3', className)}>
      {workflow.triggerNodes(definition).map(({ id, trigger }) =>
        renderTrigger ? (
          <div key={id} data-type="trigger">
            {renderTrigger(id)}
          </div>
        ) : onSelect ? (
          <button
            key={id}
            type="button"
            className="self-start"
            data-mark={own(marks, id)}
            aria-pressed={selected === id}
            onClick={() => onSelect?.(id)}
          >
            {workflow.triggerCaption(trigger, t, definition.triggers)}
          </button>
        ) : (
          <span key={id} data-mark={own(marks, id)}>
            {workflow.triggerCaption(trigger, t, definition.triggers)}
          </span>
        ),
      )}
      <button
        type="button"
        className="self-start"
        aria-label={t('graph.start.label', { count: definition.triggers.length })}
        aria-pressed={selected === workflow.START_BLOCK_ID}
        data-mark={own(marks, workflow.START_BLOCK_ID)}
        onClick={() => onSelect?.(workflow.START_BLOCK_ID)}
      >
        {t('start.title')}
      </button>
      {renderBelow?.({ id: workflow.START_BLOCK_ID, name: t('start.title') })}
      <ul aria-label={t('graph.list')} className="flex flex-col gap-2">
        {definition.nodes.map((node) => (
          <li key={node.id} data-mark={own(marks, node.id)}>
            <button type="button" aria-pressed={node.id === selected} onClick={() => onSelect?.(node.id)}>
              {workflow.nodeName(node)}
            </button>
            {renderBelow?.({ id: node.id, name: workflow.nodeName(node) })}
          </li>
        ))}
      </ul>
    </div>
  );
}
