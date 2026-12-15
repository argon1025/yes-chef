import { createComponentImplementation } from '@a2ui/react';
import * as XY from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { memo, useEffect, useMemo, useReducer, useRef, type RefObject } from 'react';
import { z } from 'zod';
import { useT } from '../i18n';
import { useTheme } from '../theme';
import { FlowControls } from '../ui/FlowControls';
import { flowDuration, IconButton, Icons } from '../ui';
import * as flow from './flow';
import { roundedPath } from '../diagram';
import { routeBackEdges } from './flow-route';
import { FLOW_SIMULATION_COMPONENT } from './ids';

/** A property similar to `FlowSimulation` in `packages/core/src/a2ui/catalog/yes-chef.json`. */
const FlowSimulationApi = {
  name: FLOW_SIMULATION_COMPONENT,
  schema: z.object({
    nodes: z.array(z.object({ id: z.string(), label: z.string() })),
    edges: z.array(z.object({ from: z.string(), to: z.string() })),
    steps: z.array(z.object({ at: z.string(), note: z.string() })),
  }),
};

export const STEP_MS = 1800;
const MOVE_MS = 450;
const OVERVIEW_ZOOM = 0.2;
const PADDING = `${flow.FOLLOW_PADDING}px` as const;

type StepNodeData = { label: string; active: boolean };
type StepNodeType = XY.Node<StepNodeData, 'step'>;

function StepNode({ data }: XY.NodeProps<StepNodeType>) {
  return (
    <>
      <XY.Handle id="in" type="target" position={XY.Position.Left} isConnectable={false} className="yc-flow-handle" />
      <div className="yc-flow-node" data-flow-node="" data-active={data.active ? '' : undefined}>
        {data.label}
      </div>
      <XY.Handle id="out" type="source" position={XY.Position.Right} isConnectable={false} className="yc-flow-handle" />
    </>
  );
}

const NODE_TYPES = { step: StepNode };

type BackEdgeType = XY.Edge<{ back: readonly flow.FlowEdge[] }, 'back'>;

function BackEdge({ id, source, target, data, markerEnd, style }: XY.EdgeProps<BackEdgeType>) {
  const nodes = XY.useNodes();
  // The node size applies only to nodes internally defined by React Flow. It is not included in the passed nodes
  // (`useNodes`).
  const ids = useMemo(() => nodes.map((node) => node.id), [nodes]);
  const internals = XY.useInternalNodes(ids);
  const back = data?.back;
  const routes = useMemo(() => {
    const sizes = new Map(internals.map((node) => [node.id, node.measured]));
    const boxes = new Map(
      nodes.map((node) => [
        node.id,
        {
          ...node.position,
          width: sizes.get(node.id)?.width ?? flow.NODE_BOX.width,
          height: sizes.get(node.id)?.height ?? flow.NODE_BOX.height,
        },
      ]),
    );
    return routeBackEdges(boxes, back ?? []);
  }, [nodes, internals, back]);
  const points = routes.get(flow.edgeKey({ from: source, to: target }));
  if (!points) return null;
  return <XY.BaseEdge id={id} path={roundedPath(points, 6)} markerEnd={markerEnd} style={style} />;
}

const EDGE_TYPES = { back: BackEdge };

function FollowStep({
  index,
  target,
  links,
  placed,
  canvas,
}: {
  index: number;
  target: string | null;
  links: readonly flow.FlowEdge[];
  placed: ReadonlyMap<string, { x: number; y: number }>;
  canvas: RefObject<HTMLDivElement | null>;
}) {
  const { fitView } = XY.useReactFlow();
  // The last step added. Only moves when the step changes. Shows immediately when re-adding the same step (e.g.,
  // in StrictMode).
  const framed = useRef<number | null>(null);
  useEffect(() => {
    if (target === null) return;
    const box = canvas.current;
    const view = { width: box?.clientWidth ?? 0, height: box?.clientHeight ?? 0 };
    const nodes = flow.focusNodes(target, links, placed, view, flow.FOLLOW_ZOOM);
    const animate = framed.current !== null && framed.current !== index;
    void fitView({
      nodes: nodes.map((id) => ({ id })),
      minZoom: flow.FOLLOW_ZOOM,
      maxZoom: 1,
      padding: PADDING,
      duration: animate ? flowDuration(MOVE_MS) : 0,
    });
    framed.current = index;
  }, [index, target, links, placed, canvas, fitView]);
  return null;
}

export const FlowSimulationView = memo(function FlowSimulationView({
  nodes,
  edges,
  steps,
}: {
  nodes: readonly flow.FlowNode[];
  edges: readonly flow.FlowEdge[];
  steps: readonly flow.FlowStep[];
}) {
  const { scheme } = useTheme();
  const t = useT();
  const canvas = useRef<HTMLDivElement>(null);
  const { known, links, placed, back, ids } = useMemo(() => flow.layoutFlow(nodes, edges), [nodes, edges]);
  const [state, move] = useReducer(
    (current: flow.StepState, action: flow.StepMove) => flow.moveStep(current, action, steps.length),
    { index: 0, playing: false },
  );
  const step = flow.stepAt(steps, state.index, ids);
  // Points to a node with no initial step, showing the start of the flow.
  const target = step.at ?? (state.index === 0 ? (known[0]?.id ?? null) : null);

  useEffect(() => {
    if (!state.playing) return;
    const timer = setInterval(() => move('tick'), STEP_MS);
    return () => clearInterval(timer);
  }, [state.playing]);

  const shownNodes = useMemo(
    (): StepNodeType[] =>
      known.map((node) => ({
        id: node.id,
        type: 'step',
        position: placed.get(node.id)!,
        data: { label: node.label, active: node.id === step.at },
      })),
    [known, placed, step.at],
  );
  const shownEdges = useMemo((): XY.Edge[] => {
    const backLinks = links.filter((edge) => back.has(edge));
    return links.map((edge) => {
      const isBack = back.has(edge);
      return {
        id: flow.edgeKey(edge),
        source: edge.from,
        target: edge.to,
        sourceHandle: 'out',
        targetHandle: 'in',
        ...(isBack ? { type: 'back', data: { back: backLinks }, className: 'yc-flow-back' } : { type: 'default' }),
        markerEnd: { type: XY.MarkerType.ArrowClosed },
        animated: edge.from === step.at,
      };
    });
  }, [links, back, step.at]);

  const total = steps.length;
  return (
    <div
      className="yc-flow overflow-hidden rounded-w-md border border-w-line-2 bg-w-sunken"
      role="group"
      aria-label={t('a2ui.flow')}
    >
      <div ref={canvas} className="h-[280px]">
        <XY.ReactFlow
          forceColorMode={scheme}
          nodes={shownNodes}
          edges={shownEdges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          minZoom={OVERVIEW_ZOOM}
          maxZoom={1.5}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          zoomOnScroll={false}
          zoomOnDoubleClick={false}
          preventScrolling={false}
        >
          <FollowStep index={state.index} target={target} links={links} placed={placed} canvas={canvas} />
          <FlowControls compact fit={{ padding: PADDING, minZoom: OVERVIEW_ZOOM, maxZoom: 1 }} />
        </XY.ReactFlow>
      </div>
      <div className="flex min-h-11 items-center gap-0.5 border-t border-t-w-line py-1.5 pr-2.5 pl-1.5">
        <IconButton label={t('a2ui.flow.prev')} disabled={state.index === 0} onClick={() => move('prev')}>
          <Icons.ChevronLeft />
        </IconButton>
        <IconButton
          label={state.playing ? t('a2ui.flow.pause') : t('a2ui.flow.play')}
          disabled={total < 2}
          onClick={() => move('toggle')}
        >
          {state.playing ? <Icons.Pause /> : <Icons.Play />}
        </IconButton>
        <IconButton label={t('a2ui.flow.next')} disabled={state.index >= total - 1} onClick={() => move('next')}>
          <Icons.ChevronRight />
        </IconButton>
        <div className="ml-2 flex min-w-0 flex-1 items-baseline gap-2.5" aria-live="polite">
          <span className="shrink-0 font-w-mono text-[12px] text-w-fg-3">
            {t('a2ui.flow.step', { current: Math.min(state.index + 1, total), total })}
          </span>
          <span className="min-w-0 text-[13px] leading-[19px] wrap-anywhere text-w-fg">{step.note}</span>
        </div>
      </div>
    </div>
  );
});

export const FlowSimulation = createComponentImplementation(FlowSimulationApi, ({ props }) => (
  <FlowSimulationView nodes={props.nodes} edges={props.edges} steps={props.steps} />
));
