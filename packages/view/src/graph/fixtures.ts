/** Workflow builders for tests only. */
import type {
  AgentNode,
  SwitchNode,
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
  patch: Partial<SwitchNode> = {},
): SwitchNode {
  return {
    id,
    type: 'switch',
    name: id,
    left: 'input',
    cases: [{ id: 'match', value: true }],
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

/** Connections specified in the format `"n1>n2"`, `"c>n3:match"`. */
export function edges(...specs: string[]): EdgeDefinition[] {
  return specs.map((spec) => {
    const [path = '', when] = spec.split(':');
    const [from = '', to = ''] = path.split('>');
    return when === undefined ? { from, to } : { from, to, when };
  });
}

/** Build a workflow from nodes and edges. Start at the first node by default. */
export function definitionOf(
  patch: Partial<WorkflowDefinition> = {},
): WorkflowDefinition {
  const nodes = patch.nodes ?? [];
  return {
    version: 1,
    ui: { icon: { name: 'workflow', color: 'grey' } },
    name: 'Test',
    triggers: [{ id: 't1', on: 'manual' }],
    start: nodes[0]?.id ?? '',
    edges: [],
    ...patch,
    nodes,
  };
}
