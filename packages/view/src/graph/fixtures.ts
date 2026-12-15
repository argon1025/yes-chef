/** Workflow builders for tests only. */
import type {
  AgentNode,
  ConditionNode,
  EdgeDefinition,
  PluginNode,
  WorkflowDefinition,
} from '@yes-chef/core/api';

/**
 * Agent node. A definition must name its agent, so this defaults to `claude`.
 */
export function agent(id: string, patch: Partial<AgentNode> = {}): AgentNode {
  return {
    id,
    type: 'agent',
    name: id,
    agent: 'claude',
    model: 'sonnet',
    prompt: '',
    ...patch,
  };
}

export function condition(
  id: string,
  patch: Partial<ConditionNode> = {},
): ConditionNode {
  return {
    id,
    type: 'condition',
    name: id,
    left: 'input',
    op: 'eq',
    right: 'me',
    ...patch,
  };
}

/** Plugin node. Default is the notify node (`chef-core/notify`). */
export function plugin(
  id: string,
  patch: Partial<PluginNode> = {},
): PluginNode {
  return { id, type: 'plugin', name: id, use: 'chef-core/notify', ...patch };
}

/** Connections specified in the format `"n1>n2"`, `"c>n3:true"`. */
export function edges(...specs: string[]): EdgeDefinition[] {
  return specs.map((spec) => {
    const [path = '', when] = spec.split(':');
    const [from = '', to = ''] = path.split('>');
    return when === undefined
      ? { from, to }
      : { from, to, when: when === 'true' };
  });
}

/** Build a workflow from nodes and edges. Start at the first node by default. */
export function definitionOf(
  patch: Partial<WorkflowDefinition> = {},
): WorkflowDefinition {
  const nodes = patch.nodes ?? [];
  return {
    version: 1,
    name: 'Test',
    triggers: [{ id: 't1', on: 'manual' }],
    start: nodes[0]?.id ?? '',
    edges: [],
    ...patch,
    nodes,
  };
}
