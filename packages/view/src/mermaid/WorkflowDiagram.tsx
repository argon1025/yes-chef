import { useEffect, useId, useMemo, useRef, type RefObject } from 'react';
import * as XY from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { layers } from '../diagram';
import { useT } from '../i18n';
import { useTheme } from '../theme';
import { NodeBadge } from '../ui';
import { FlowControls } from '../ui/FlowControls';
import type { ChartNode, WorkflowChart } from './workflow-chart';

const HEIGHT = 60;
const VERTICAL_GAP = 38;
type Step = XY.Node<ChartNode & { vertical: boolean; handles: Set<string> }, 'step'>;

function StepCard({ data }: XY.NodeProps<Step>) {
  const t = useT();
  const { kind, vertical, label, handles } = data;
  const side = vertical ? XY.Position.Right : XY.Position.Bottom;
  const input = vertical ? XY.Position.Top : XY.Position.Left;
  const output = vertical ? XY.Position.Bottom : XY.Position.Right;
  return (
    <div className="yc-node-box h-full justify-center px-2.5">
      {handles.has('in') && <XY.Handle id="in" type="target" position={input} />}
      {handles.has('return') && <XY.Handle id="return" type="target" position={side} />}
      <div className="flex min-w-0 items-center gap-2">
        <NodeBadge kind={kind} size={26} />
        <div className="min-w-0">
          <div
            className="line-clamp-2 text-[13px] leading-4 font-semibold wrap-anywhere whitespace-pre-line text-w-fg"
            title={label}
          >
            {label}
          </div>
          <div className="text-[11.5px] leading-4 text-w-fg-3">
            {t(kind === 'trigger' ? 'trigger.title' : kind === 'start' ? 'start.title' : `nodeType.${kind}`)}
          </div>
        </div>
      </div>
      {handles.has('out') && <XY.Handle id="out" type="source" position={output} />}
      {handles.has('repeat') && <XY.Handle id="repeat" type="source" position={side} />}
    </div>
  );
}

function Connection(props: XY.EdgeProps) {
  const repeat = props.sourceHandleId === 'repeat';
  const sideLoop = repeat && props.sourcePosition === XY.Position.Right;
  const [path, x, y] = XY.getSmoothStepPath({ ...props, borderRadius: 10, offset: sideLoop ? 84 : repeat ? 44 : 14 });
  return (
    <>
      <XY.BaseEdge
        id={props.id}
        path={path}
        markerEnd={props.markerEnd}
        style={repeat ? { stroke: 'var(--color-w-blue)', strokeDasharray: '6 4' } : undefined}
      />
      {props.label && (
        <XY.EdgeLabelRenderer>
          <span
            className="yc-edge-label w-max max-w-38 text-center wrap-anywhere"
            style={{
              transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`,
              color: repeat ? 'var(--color-w-blue)' : undefined,
            }}
          >
            {props.label}
          </span>
        </XY.EdgeLabelRenderer>
      )}
    </>
  );
}

const NODE_TYPES = { step: StepCard };
const EDGE_TYPES = { link: Connection };

function layout({ nodes, edges, vertical }: WorkflowChart) {
  const ids = nodes.map((n) => n.id);
  const targets = new Set(edges.map((e) => e.to));
  const { depth, back } = layers([...ids.filter((id) => !targets.has(id)), ...ids], edges);
  const levels = Map.groupBy(nodes, (n) => depth.get(n.id)!);
  const width = vertical ? 222 : levels.size > 3 ? 138 : 174;
  const steps: Step[] = [];
  const handles = new Map(nodes.map(({ id }) => [id, new Set<string>()]));
  const links: XY.Edge[] = edges.map((edge, i) => {
    const repeat = back.has(edge);
    const sourceHandle = repeat ? 'repeat' : 'out';
    const targetHandle = repeat ? 'return' : 'in';
    handles.get(edge.from)!.add(sourceHandle);
    handles.get(edge.to)!.add(targetHandle);
    return {
      id: 'link-' + i,
      source: edge.from,
      target: edge.to,
      sourceHandle,
      targetHandle,
      type: 'link',
      label: edge.label,
      markerEnd: { type: XY.MarkerType.ArrowClosed, color: repeat ? 'var(--color-w-blue)' : null },
    };
  });
  for (const [level, group] of levels) {
    group.forEach((node, i) => {
      const offset = i - (group.length - 1) / 2;
      const x = (vertical ? offset : level) * (width + 62);
      const y = (vertical ? level : offset) * (HEIGHT + VERTICAL_GAP);
      steps.push({
        id: node.id,
        type: 'step',
        position: { x, y },
        width,
        height: HEIGHT,
        data: { ...node, vertical, handles: handles.get(node.id)! },
      });
    });
  }
  const rows = vertical ? levels.size : Math.max(...Array.from(levels.values(), (group) => group.length));
  // React Flow fits nodes only. Reserve space for the return arrow and the zoom controls.
  const bottom = !vertical && back.size ? 114 : 56;
  const padding: XY.FitViewOptions['padding'] = {
    top: '22px',
    bottom: `${bottom}px`,
    left: '20px',
    right: vertical && back.size ? '162px' : '20px',
  };
  const contentHeight = rows * HEIGHT + (rows - 1) * VERTICAL_GAP;
  const height = Math.min(552, contentHeight + (vertical ? 22 : 44) + bottom);
  return { steps, links, height, fit: { padding, minZoom: 0.2, maxZoom: 1 } };
}

function DiagramControls({ fit, autoFit }: { fit: XY.FitViewOptions; autoFit: RefObject<boolean> }) {
  const width = XY.useViewportStore((view) => view.width);
  const { fitView } = XY.useReactFlow();
  // Follow panel resizes while in full view, preserving a user's pan or zoom.
  useEffect(() => {
    if (width && autoFit.current) void fitView(fit);
  }, [width, fit, fitView, autoFit]);
  return (
    <FlowControls
      fit={fit}
      onAutoFitChange={(enabled) => {
        autoFit.current = enabled;
      }}
    />
  );
}

/** Show typed workflow flowcharts in the editor's visual language, without any workflow mutations. */
export default function WorkflowDiagram({ chart }: { chart: WorkflowChart }) {
  const t = useT();
  const id = useId();
  const autoFit = useRef(true);
  const { scheme } = useTheme();
  const { steps, links, height, fit } = useMemo(() => layout(chart), [chart]);
  return (
    <div className="yc-workflow-chart" style={{ height }} role="group" aria-label={t('diagram')}>
      <XY.ReactFlow
        id={id}
        forceColorMode={scheme}
        nodes={steps}
        edges={links}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        zoomOnScroll={false}
        zoomOnDoubleClick={false}
        preventScrolling={false}
        onMoveStart={(event) => {
          if (event) autoFit.current = false;
        }}
        fitView
        fitViewOptions={fit}
        minZoom={0.2}
        maxZoom={1.5}
        defaultMarkerColor={null}
      >
        <XY.Background gap={16} size={1} />
        <DiagramControls fit={fit} autoFit={autoFit} />
      </XY.ReactFlow>
    </div>
  );
}
