import type { WorkflowGroup, WorkflowSummary } from '@yes-chef/core/api';

import { sortWorkflows } from '../../workflow';

// Existing installations start in name order. Workflows added after the last reorder follow the saved ones.
export function orderedWorkflows(items: readonly WorkflowSummary[], order: readonly string[] = []) {
  const positions = new Map(order.map((id, index) => [id, index]));
  return sortWorkflows(items).sort(
    (a, b) => (positions.get(a.id) ?? order.length) - (positions.get(b.id) ?? order.length),
  );
}

export type Side = 'before' | 'after';
export function moveRelative<T>(items: readonly T[], item: T, anchor: T, side: Side): T[] {
  const rest = items.filter((value) => value !== item);
  const index = rest.indexOf(anchor);
  if (!items.includes(item) || index < 0) return [...items];
  return rest.toSpliced(index + Number(side === 'after'), 0, item);
}

/** Workflows without groups are placed in a screen-exclusive list with empty name */
export function groupWorkflows(sorted: readonly WorkflowSummary[], groups: WorkflowGroup[]) {
  const byId = new Map<string, string>();
  const lists = new Map<string, WorkflowSummary[]>();
  for (const group of groups) {
    lists.set(group.name, []);
    for (const id of group.workflows) byId.set(id, group.name);
  }
  lists.set('', []);
  for (const workflow of sorted) lists.get(byId.get(workflow.id) ?? '')!.push(workflow);
  return lists;
}

export type GroupAction =
  | { kind: 'create'; workflow?: WorkflowSummary }
  | { kind: 'edit'; name: string }
  | { kind: 'move'; workflow: WorkflowSummary };

export function groupName(groups: WorkflowGroup[], id: string) {
  return groups.find((group) => group.workflows.includes(id))?.name ?? '';
}

// Group name cannot be empty. Selecting an empty target triggers group release on move and group deletion on edit
export function editGroups(
  groups: WorkflowGroup[],
  action: GroupAction,
  target: string,
  color?: string,
): WorkflowGroup[] {
  const style = color ? { color } : {};
  if (action.kind === 'edit') {
    return target
      ? groups.map((group) => (group.name === action.name ? { ...group, name: target, ...style } : group))
      : groups.filter((group) => group.name !== action.name);
  }
  const next = action.kind === 'create' ? [...groups, { name: target, workflows: [], ...style }] : groups;
  const id = action.workflow?.id;
  if (!id || (target && !next.some((group) => group.name === target)) || groupName(next, id) === target) return next;
  return next.map((group) => {
    if (group.name === target) return { ...group, workflows: [...group.workflows, id] };
    if (group.workflows.includes(id)) return { ...group, workflows: group.workflows.filter((item) => item !== id) };
    return group;
  });
}
