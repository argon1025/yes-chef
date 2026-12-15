import { own } from '../json';
import type { Issue, ValidationResult, WorkflowDefinition } from '@yes-chef/core/api';
import type { Translate } from '../i18n';
import { triggerNodeId, START_BLOCK_ID, nodeById, nodeName } from './definition';
import { triggerCaption } from './labels';

type Severity = 'error' | 'warning';
type Owner = { node?: string; trigger?: string };
export interface LocatedIssue extends Owner {
  issue: Issue;
  severity: Severity;
  field?: string;
  display?: string;
}

// Only handles the issue of position being determined by code. Input with a name uses the original path.
const SOURCE_FIELDS: Record<string, string> = {
  'unknown-agent': 'agent',
  'agent-unavailable': 'agent',
  'unknown-model': 'model',
  'unknown-plugin': 'use',
  'profile-missing': 'profile',
  'profile-secret-missing': 'profile',
  'profile-mismatch': 'profile',
  'profile-unused': 'profile',
};

const NODE_FIELDS: Record<string, string> = {
  ...SOURCE_FIELDS,
  'edge-unknown-node': 'next',
  'edge-when': 'next',
  'edge-count': 'next',
  'condition-branch-missing': 'next',
  unreachable: 'next',
  'session-from': 'session',
};

const TRIGGER_FIELDS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(SOURCE_FIELDS).map(([code, key]) => [code, `from.${key}`])),
  'unknown-model': 'from.agent.model',
  cron: 'cron',
  'cron-input': 'input',
  'fixed-items': 'from.values',
  'trigger-params': 'from.params',
};

const WORKFLOW_FIELDS: Record<string, string> = {
  'workflow-name-required': 'name',
  'start-missing': 'start',
  'no-trigger': 'triggers',
};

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

function locate(issue: Issue, severity: Severity, definition: WorkflowDefinition): LocatedIssue {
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
      path = ['next'];
    }
  }
  if (node !== undefined && nodeById(definition, node)) found.node = node;
  else if (trigger !== undefined && definition.triggers.some((item) => item.id === trigger)) found.trigger = trigger;
  const defaults = node !== undefined ? NODE_FIELDS : trigger !== undefined ? TRIGGER_FIELDS : WORKFLOW_FIELDS;
  const field = fieldAt(path) ?? own(defaults, issue.code);
  if (field !== undefined) found.field = field;
  return found;
}

/** Places warnings after errors, in the order the server reports them. */
export function locateIssues(
  result: Pick<ValidationResult, 'errors' | 'warnings'>,
  definition: WorkflowDefinition,
): LocatedIssue[] {
  return [
    ...result.errors.map((issue) => locate(issue, 'error', definition)),
    ...result.warnings.map((issue) => locate(issue, 'warning', definition)),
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
