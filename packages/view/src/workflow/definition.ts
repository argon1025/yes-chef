import type { WorkflowSummary, NodeDefinition, WorkflowDefinition } from '@yes-chef/core/api';
/**
 * The ID pointing to the start node in a graph. Begins with characters not allowed in node IDs (`@`) to avoid overlap
 * with any node ID. Also used for graph selection (`selected`, `onSelect`) and highlighting (`marks`).
 */
export const START_BLOCK_ID = '@entry';

export const START_EDGE_ID = '@start';

export function cliCommand(workflow: string, trigger?: string) {
  const target = trigger ? ' --trigger ' + trigger : '';
  return workflow.startsWith('-')
    ? 'yes-chef trigger' + target + ' -- ' + workflow
    : 'yes-chef trigger ' + workflow + target;
}

export const triggerNodeId = (id: string) => '@trigger:' + id;

/** Even when validation fails due to ID duplication, you can individually select and modify each card. */
export function triggerNodes({ triggers }: WorkflowDefinition) {
  const seen = new Set<string>();
  return triggers.map((trigger, index) => {
    const key = seen.has(trigger.id) ? trigger.id + ':' + index : trigger.id;
    seen.add(trigger.id);
    return { key, id: triggerNodeId(key), trigger, index };
  });
}

/** Blank names in existing files are displayed as IDs in both the list and search functionality. */
export function workflowTitle({ name, id }: WorkflowSummary) {
  return name.trim() || id;
}
export function workflowNames(items: readonly WorkflowSummary[]) {
  return new Map(items.map((item) => [item.id, workflowTitle(item)]));
}
export function sortWorkflows(items: readonly WorkflowSummary[]) {
  return items.toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function nodeName(node: NodeDefinition): string {
  return node.name.trim() || node.id;
}
