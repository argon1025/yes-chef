import * as XY from '@xyflow/react';
import type { WorkflowDefinition } from '@yes-chef/core/api';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../i18n';
import { own } from '../json';
import { flowDuration } from '../ui';
import { toTriggerNodes, toFlowEdges, toFlowNodes, toStartNode, type FlowNode, type FlowEdge, type Mark } from './flow';
import { entryPositions, layoutGraph, nodePositions, type Point, type Size } from './layout';
import { arrangeNodes, moveNodes, panToShow, pinNodes } from './place';
import type { PluginIndex } from '../plugins/model';
import { routeLanes } from './route';
import { sessionGroups } from './session-groups';

export interface CanvasProps {
  catalog: PluginIndex;
  definition: WorkflowDefinition;
  /** Leave the interactive nodes clear of screen overlays, including when fitting manually. */
  fitPadding?: { left: number; right: number; top: number; bottom: number };
  editable?: boolean;
  selected?: string | null;
  onSelect?(nodeId: string | null): void;
  marks?: Record<string, Mark>;
  onChange?(definition: WorkflowDefinition): void;
}

// React Flow 13 interprets the specified gap as pixels.
export const FIT_VIEW = { padding: 36, maxZoom: 1 };

function useGraphViewport(
  root: { current: HTMLDivElement | null },
  definition: WorkflowDefinition,
  editable: boolean,
  selected: string | null,
  sizes: Record<string, Size>,
  shown: Record<string, Point>,
  fitViewOptions: XY.FitViewOptions<FlowNode>,
) {
  const flow = XY.useReactFlow<FlowNode, FlowEdge>();
  const stores = XY.useReactFlowStoreApi();
  const [reveal, setReveal] = useState<{ id: string; focus: boolean } | null>(null);
  const [fitting, setFitting] = useState<'initial' | 'arrange' | null>('initial');
  // Fit late measurements without remounting a focused entry card. Manual zoom and pan always win.
  const width = XY.useViewportStore((view) => view.width);
  const height = XY.useViewportStore((view) => view.height);
  const measured = editable ? null : sizes;
  const autoFit = useRef(true);
  const setAutoFit = (enabled: boolean) => {
    autoFit.current = enabled;
    if (!enabled) setFitting(null);
  };
  const interact = () => setAutoFit(false);
  useEffect(() => {
    if (width && autoFit.current) setFitting('initial');
  }, [width, height, fitViewOptions, measured]);
  // Remember the known nodes so that a node added while editing can be scrolled into view.
  const known = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const before = known.current;
    known.current = new Set(definition.nodes.map((node) => node.id));
    if (before === null || !editable) return;
    const added = definition.nodes.findLast((node) => !before.has(node.id));
    if (!added) return;
    setReveal((current) => ({ id: added.id, focus: current?.id === added.id && current.focus }));
  }, [definition, editable]);

  // When settings open, even if the graph width shrinks, the selected card and the output's "+" button remain on
  // screen.
  useEffect(() => {
    if (!editable || !selected) return;
    autoFit.current = false;
    setFitting(null);
    setReveal((current) => (current?.id === selected ? current : { id: selected, focus: false }));
  }, [editable, selected]);

  useEffect(() => {
    if (reveal === null) return;
    const point = own(shown, reveal.id);
    const size = own(sizes, reveal.id);
    if (!point || !size) return;
    setReveal(null);
    const focus = () => {
      if (!reveal.focus) return;
      root.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${reveal.id}"]`)?.focus();
    };
    // React Flow uses the actual container size before reflecting screen size changes.
    const box = root.current?.getBoundingClientRect();
    const view = box?.width && box.height ? box : stores.viewportStore.getState();
    const next = panToShow(flow.getViewport(), view, { ...point, ...size }, 40);
    // After all nodes are moved, the focus is shifted, and React Flow prevents repositioning the screen to the
    // focused node.
    if (next) void flow.setViewport(next, { duration: flowDuration() }).then(focus);
    else focus();
  }, [reveal, root, shown, sizes, flow, stores]);

  useEffect(() => {
    if (!fitting || !width || Object.keys(shown).some((id) => !own(sizes, id))) return;
    const arrange = fitting === 'arrange';
    if (!arrange && editable && (selected || !height)) return;
    if (arrange || !editable) setFitting(null);
    void flow.fitView({ ...fitViewOptions, duration: arrange ? flowDuration() : 0 });
  }, [fitting, flow, editable, selected, width, height, shown, sizes, fitViewOptions]);

  return { setReveal, fit: () => setFitting('arrange'), interact, setAutoFit };
}

// Only update the position on the screen during drag. Only redefine the coordinates when the mouse is released.
export function useCanvas(
  { catalog, definition, fitPadding, editable = false, selected = null, onSelect, marks, onChange }: CanvasProps,
  blockHint: string,
) {
  const root = useRef<HTMLDivElement>(null);
  const t = useT();
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const [dragging, setDragging] = useState<Record<string, Point>>({});
  const [selectedEdges, setSelectedEdges] = useState<string[]>([]);
  const [hovered, setHovered] = useState<string | null>(null);
  const sessions = useMemo(() => sessionGroups(definition), [definition]);
  const placed = useMemo(
    () => nodePositions(definition, sizes, { avoidOverlap: !editable }),
    [definition, sizes, editable],
  );
  const shown = useMemo(() => ({ ...placed, ...dragging }), [placed, dragging]);
  const lanes = useMemo(() => routeLanes(definition, placed, sizes), [definition, placed, sizes]);
  const fitViewOptions = useMemo(() => (fitPadding ? { ...FIT_VIEW, padding: fitPadding } : FIT_VIEW), [fitPadding]);
  const { setReveal, fit, interact, setAutoFit } = useGraphViewport(
    root,
    definition,
    editable,
    selected,
    sizes,
    shown,
    fitViewOptions,
  );
  const pin = (next = definition) => pinNodes(next, shown);
  function change(next: WorkflowDefinition) {
    if (editable && next !== definition) onChange?.(next);
  }
  function arrange() {
    const auto = layoutGraph(definition, sizes);
    change(arrangeNodes(definition, { ...auto, ...entryPositions(definition, auto, sizes, true) }));
    fit();
  }
  const cards = useMemo(() => {
    const options = {
      positions: placed,
      sizes,
      selected,
      marks,
      editable,
      t,
      catalog,
      sessions,
      describedBy: editable ? blockHint : undefined,
    };
    return [
      ...toTriggerNodes(definition, options),
      toStartNode(definition, options),
      ...toFlowNodes(definition, options),
    ];
  }, [definition, placed, sizes, selected, marks, editable, t, catalog, sessions, blockHint]);
  const pointed = hovered !== null && Object.hasOwn(shown, hovered) ? hovered : selected;
  const focus = pointed === null ? undefined : sessions.get(pointed)?.group;
  const nodes = useMemo(
    () =>
      cards.map((node) => {
        const position = own(dragging, node.id);
        const dim = focus !== undefined && sessions.get(node.id)?.group !== focus;
        if (!position && !dim) return node;
        return { ...node, position: position ?? node.position, className: dim ? 'yc-dimmed' : undefined };
      }),
    [cards, dragging, focus, sessions],
  );
  const edges = useMemo(
    () => toFlowEdges(definition, { selectedEdges, editable, t, lanes }),
    [definition, selectedEdges, editable, t, lanes],
  );
  const chosenEdges = edges.filter((edge) => edge.selected).map((e) => e.id);

  const onNodesChange: XY.OnNodesChange<FlowNode> = (changes) => {
    const measured = changes.getByType('dimensions');
    if (measured.length)
      setSizes((previous) => {
        const next: Record<string, Size> = Object.assign(Object.create(null), previous);
        for (const { id, dimensions } of measured) if (dimensions) next[id] = dimensions;
        return next;
      });
    const positions = changes.getByType('position');
    if (positions.length) {
      const moved: Record<string, Point> = Object.create(null);
      for (const { id, position, dragging } of positions) if (position && !dragging) moved[id] = position;
      setDragging((previous) => {
        const next: Record<string, Point> = Object.assign(Object.create(null), previous);
        for (const { id, position, dragging } of positions) {
          if (!position) continue;
          if (dragging) next[id] = position;
          else delete next[id];
        }
        return next;
      });
      if (Object.keys(moved).length) change(moveNodes(definition, moved, shown));
    }
    const selections = changes.getByType('select');
    const picked = selections.find((item) => item.selected);
    if (picked) onSelect?.(picked.id);
    else if (selections.some((item) => item.id === selected)) onSelect?.(null);
  };

  const onEdgesChange: XY.OnEdgesChange<FlowEdge> = (changes) => {
    const selections = changes.getByType('select');
    if (selections.length === 0) return;
    setSelectedEdges((previous) => {
      const next = new Set(previous);
      for (const { id, selected: on } of selections) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return [...next];
    });
  };

  const ariaLabelConfig = useMemo<Partial<XY.AriaLabelConfig>>(() => {
    const node = t(editable ? 'graph.a11y.nodeEditable' : 'graph.a11y.node');
    return {
      'node.a11yDescription.default': node,
      'node.a11yDescription.keyboardDisabled': node,
      'node.a11yDescription.ariaLiveMessage': ({ x, y }) => t('graph.a11y.moved', { x, y }),
      'edge.a11yDescription.default': t('graph.a11y.edge'),
      'handle.ariaLabel': t('graph.handle'),
    };
  }, [t, editable]);

  return {
    root,
    shown,
    sizes,
    catalog,
    pin,
    change,
    arrange,
    setAutoFit,
    fitViewOptions,
    setReveal,
    chosenEdges,
    setHovered,
    clearEdges: () => setSelectedEdges([]),
    flow: {
      nodes,
      edges,
      onNodeDragStart: interact,
      onKeyDownCapture: editable ? interact : undefined,
      onPointerDownCapture: editable ? interact : undefined,
      onMoveStart: (event: MouseEvent | TouchEvent | null) => {
        if (event) interact();
      },
      onWheelCapture: interact,
      onNodesChange,
      onEdgesChange,
      ariaLabelConfig,
    },
  };
}
