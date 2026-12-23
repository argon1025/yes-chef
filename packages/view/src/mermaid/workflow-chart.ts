import type { FlowDB } from 'mermaid/dist/diagrams/flowchart/flowDb.js';
import type { NodeKind } from '../ui';

export type ChartNode = { id: string; label: string; kind: NodeKind };
export interface WorkflowChart {
  vertical: boolean;
  nodes: ChartNode[];
  edges: { from: string; to: string; label: string }[];
}

// "end" is reserved by Mermaid. The portable :::finish class corresponds to the editor's end node.
const kinds = new Map<string, NodeKind>([
  ['trigger', 'trigger'],
  ['start', 'start'],
  ['agent', 'agent'],
  ['review', 'review'],
  ['switch', 'switch'],
  ['compose', 'compose'],
  ['plugin', 'plugin'],
  ['finish', 'end'],
]);

/** Read Mermaid's parsed graph, never infer node types from prose. Fall back to SVG for any diagram
 * that would lose information in a compact, read-only workflow view. */
export function workflowChart(db: Partial<FlowDB>): WorkflowChart | undefined {
  const direction = db.getDirection?.();
  if (direction !== 'LR' && direction !== 'TB' && direction !== 'TD') return;
  if (!db.getVertices || !db.getEdges || db.getSubGraphs?.().length || db.getClasses?.().size) return;
  const nodes: ChartNode[] = [];
  const edges: WorkflowChart['edges'] = [];
  const ids = new Map<string, string>();
  for (const node of db.getVertices().values()) {
    const kind = node.classes.length === 1 && kinds.get(node.classes[0]!);
    if (!kind || node.styles?.length || node.link || node.img || node.icon || node.labelType === 'markdown') return;
    const label = (node.text ?? node.id).replace(/<br\s*\/?>/gi, '\n');
    if (!label.trim() || label.length > 52 || label.includes('<')) return;
    // Keep React Flow identifiers independent of agent-supplied IDs.
    const id = 'step-' + nodes.length;
    ids.set(node.id, id);
    nodes.push({ id, kind, label });
  }
  if (nodes.length < 2 || nodes.length > 32) return;
  const links = db.getEdges();
  if (links.defaultStyle?.length || links.defaultInterpolate) return;
  for (const edge of links) {
    const from = ids.get(edge.start);
    const to = ids.get(edge.end);
    if (!from || !to || from === to || edges.some((link) => link.from === from && link.to === to)) return;
    if (
      edge.type !== 'arrow_point' ||
      edge.stroke !== 'normal' ||
      edge.style?.length ||
      edge.classes?.length ||
      edge.text.length > 32 ||
      edge.text.includes('<') ||
      edge.labelType === 'markdown'
    )
      return;
    edges.push({ from, to, label: edge.text });
  }
  if (!edges.length) return;
  return { vertical: direction !== 'LR', nodes, edges };
}
