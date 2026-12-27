/** Workflow builders for tests. */
import type {
  AgentNode,
  ConditionOp,
  SwitchNode,
  EdgeDefinition,
  NodeDefinition,
  PluginNode,
  ComposeNode,
  ReviewNode,
  WorkflowDefinition,
} from '@yes-chef/workflow';
import type {
  PluginNodeShape,
  PluginSourceShape,
  ProfileRef,
} from '../workflow/types.js';
import type { JsonValue } from '../json.js';

/**
 * Agent node. A definition must name its agent, so this defaults to `claude`
 */
export function agentNode(
  id: string,
  patch: Partial<AgentNode> = {},
): AgentNode {
  return {
    id,
    type: 'agent',
    name: `${id} node`,
    agent: 'claude',
    model: 'sonnet',
    prompt: `${id} instruction`,
    ...patch,
  };
}

export function reviewNode(id = 'check'): ReviewNode {
  return { id, name: 'Review', type: 'review', question: 'Another pass?' };
}

export function composeNode(
  id = 'check',
  output?: ComposeNode['output'],
): ComposeNode {
  return {
    id,
    name: 'Compose',
    type: 'compose',
    question: 'Choose a result',
    output,
  };
}

/** Plugin node. `use` takes the format `{plugin ID}/{name}` (e.g., `test/echo`) */
export function pluginNode(
  id: string,
  use: string,
  patch: Partial<PluginNode> = {},
): PluginNode {
  return { id, type: 'plugin', name: `${id} node`, use, ...patch };
}

/**
 * Condition node. Default operator is `eq`. If the comparison value is `undefined`, it is omitted (`empty`,
 * `not-empty`)
 */
export function conditionNode(
  id: string,
  left: string,
  right: JsonValue | undefined,
  { name = `${id} node`, op = 'eq' }: { name?: string; op?: ConditionOp } = {},
): SwitchNode {
  return {
    id,
    type: 'switch',
    name,
    left,
    cases: [{ id: 'match', op, ...(right !== undefined && { value: right }) }],
  };
}

/** Connection linking nodes in the order they are defined */
export function chain(...ids: string[]): EdgeDefinition[] {
  return ids.slice(1).map((to, index) => ({ from: ids[index]!, to }));
}

/**
 * Workflow definition. If connections are not specified, nodes are linked in definition order. If triggers are
 * not specified, a manual trigger is included by default
 */
export function workflow(
  nodes: NodeDefinition[],
  patch: Partial<WorkflowDefinition> = {},
): WorkflowDefinition {
  return {
    version: 1,
    ui: { icon: { name: 'workflow', color: 'grey' } },
    name: 'Test workflow',
    triggers: [{ id: 'manual', on: 'manual' }],
    start: nodes[0]?.id ?? 'n1',
    nodes,
    edges: chain(...nodes.map((node) => node.id)),
    ...patch,
  };
}

/**
 * Shape of the node for the test mock plugin `test`. This is passed to `ValidateContext.pluginNodes` when
 * validating. If the mock plugin for the test run has the same name and schema, validation and execution will not
 * mismatch.
 */
export const TEST_PLUGIN_NODES: PluginNodeShape[] = [
  // Returns the input text unchanged as the output.
  {
    use: 'test/echo',
    input: { type: 'object', properties: { text: { type: 'string' } } },
    output: { type: 'object', properties: { text: { type: 'string' } } },
  },
  // Sends a message using the `bot` plugin profile. Without an output schema,
  // the node produces no result.
  {
    use: 'test/send',
    profile: 'bot',
    input: {
      type: 'object',
      properties: { message: { type: 'string' }, target: { type: 'string' } },
      required: ['message'],
    },
  },
  // Sends a notification. No output schema is defined, so no result is generated.
  {
    use: 'test/notify',
    input: {
      type: 'object',
      properties: { title: { type: 'string' }, body: { type: 'string' } },
      required: ['title'],
    },
  },
];

/** Shape of the data source for the test mock plugin `test`. This is passed to `ValidateContext.pluginSources`. */
export const TEST_PLUGIN_SOURCES: PluginSourceShape[] = [
  // List of issues in the project. Each item's data is `{ key, url }`.
  {
    use: 'test/issues',
    params: { type: 'object', properties: { project: { type: 'string' } } },
    output: {
      type: 'object',
      properties: { key: { type: 'string' }, url: { type: 'string' } },
    },
  },
];

/** Sets the plugin profile for `test/send`. Passed as `ValidateContext.profiles`. */
export const TEST_PROFILES: ProfileRef[] = [
  { id: 'profile_bot', plugin: 'test', type: 'bot' },
];
