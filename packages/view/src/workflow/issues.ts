import { inputTitle } from '../json';
import type { Issue, JsonSchema, ValidationResult, WorkflowDefinition } from '@yes-chef/core/api';
import type { Translate } from '../i18n';
import { nodeById } from '@yes-chef/workflow';
import { triggerNodeId, START_BLOCK_ID, nodeName } from './definition';
import { triggerCaption } from './labels';

type Severity = 'error' | 'warning';
type Owner = { node?: string; trigger?: string };
export interface LocatedIssue extends Owner {
  issue: Issue;
  severity: Severity;
  field?: string;
}

export function onBlock({ node, trigger, field }: LocatedIssue): boolean {
  return (
    node === undefined &&
    (trigger !== undefined || ['start', 'triggers', 'input', 'ui', 'taskMode'].includes(field ?? ''))
  );
}

function fieldAt([name, key, part]: readonly string[]) {
  if (name === 'inputs' && key !== undefined) return `inputs.${key}`;
  if (name !== 'from' || key === undefined) return name;
  return key === 'agent' && part !== undefined && part !== 'agent' ? `from.agent.${part}` : `from.${key}`;
}

type InputSchema = (use: string) => JsonSchema | undefined;

function locate(issue: Issue, severity: Severity, definition: WorkflowDefinition, schema?: InputSchema): LocatedIssue {
  const found: LocatedIssue = { issue, severity };
  let { node, trigger, path = [] } = issue;
  // Starts at the document root for format errors lacking an owner ID.
  const [list, index] = path;
  if (node === undefined && trigger === undefined && index !== undefined && /^\d+$/.test(index)) {
    if (list === 'nodes' || list === 'triggers') {
      if (list === 'nodes') node = definition.nodes[Number(index)]?.id;
      else trigger = definition.triggers[Number(index)]?.id;
      path = path.slice(2);
    } else if (list === 'edges') {
      node = definition.edges[Number(index)]?.from;
      path = [];
    }
  }
  const owner = node === undefined ? undefined : nodeById(definition, node);
  if (owner) found.node = owner.id;
  else if (trigger !== undefined && definition.triggers.some((item) => item.id === trigger)) found.trigger = trigger;
  if (path[0] === 'inputs' && path[1] !== undefined) {
    const input = owner?.type === 'plugin' ? schema?.(owner.use) : definition.input;
    found.issue = { ...issue, params: { ...issue.params, field: inputTitle(input, path[1]) } };
  }
  const field = fieldAt(path);
  if (field !== undefined) found.field = field;
  return found;
}

/** Places warnings after errors, in the order the server reports them. */
export function locateIssues(
  result: Pick<ValidationResult, 'errors' | 'warnings'>,
  definition: WorkflowDefinition,
  schema?: InputSchema,
): LocatedIssue[] {
  return [
    ...result.errors.map((issue) => locate(issue, 'error', definition, schema)),
    ...result.warnings.map((issue) => locate(issue, 'warning', definition, schema)),
  ];
}

/** Displays nodes in the graph and the start block (`START_BLOCK_ID`). If any error exists, it's an error. */
export function marksOf(located: readonly LocatedIssue[]): Record<string, Severity> {
  const marks: Record<string, Severity> = Object.create(null);
  for (const item of located) {
    const key = item.trigger !== undefined ? triggerNodeId(item.trigger) : onBlock(item) ? START_BLOCK_ID : item.node;
    if (key === undefined || marks[key] === 'error') continue;
    marks[key] = item.severity;
  }
  return marks;
}

/**
 * Single-digit issue: if `owner` is `{}`, it's a problem with the workflow itself. If no input is provided, it
 * handles all issues related to that node or trigger.
 */
export function at(located: readonly LocatedIssue[], owner: Owner, field?: string): LocatedIssue[] {
  return located.filter(
    (item) =>
      item.node === owner.node && item.trigger === owner.trigger && (field === undefined || item.field === field),
  );
}

export function issuePlace(
  definition: WorkflowDefinition,
  issue: Owner,
  t: Translate,
): { node?: string; trigger?: string } {
  if (issue.node !== undefined) {
    const node = nodeById(definition, issue.node);
    return { node: node ? nodeName(node) : issue.node };
  }
  if (issue.trigger !== undefined) {
    const trigger = definition.triggers.find((item) => item.id === issue.trigger);
    return { trigger: trigger ? triggerCaption(trigger, t, definition.triggers) : issue.trigger };
  }
  return {};
}
