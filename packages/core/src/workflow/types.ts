import type { Diagnostic } from '../errors.js';
/**
 * Format of the workflow definition file (`workflows/{id}/workflow.json`). References to nodes, triggers, and
 * connections are all internal IDs.
 */

import type { JsonValue, JsonSchema } from '../json.js';

// Strings are references. String literals are wrapped in { value }.
export type Binding = string | { value: JsonValue };

export interface TemplateBinding {
  template: string;
}

export type NodeBinding = Binding | TemplateBinding;

export const INPUT_REF = 'input';

// The $ prefix is reserved for built-ins. Trigger item mappings do not support them.
export const BUILTIN_REFS = [
  '$now',
  '$today',
  '$task.workspace',
  '$workflow.shared',
  '$task.title',
  '$task.id',
  '$task.createdAt',
  '$workflow.name',
  '$node.name',
  '$trigger.on',
] as const;
export type BuiltinRef = (typeof BUILTIN_REFS)[number];

export const WORKFLOW_VERSION = 1;

export type TaskMode = 'each' | 'batch';

export interface WorkflowDefinition {
  version: 1;
  name: string;
  /** Schema for a single trigger item. Defaults to text. */
  input?: JsonSchema;
  /** The start block sets the mode. Batches group items from a single trigger invocation. */
  taskMode?: TaskMode;
  triggers: TriggerDefinition[];
  /**
   * All triggers share one entry node. The editor uses an empty ID when the start block is disconnected. The
   * resulting `start-missing` error prevents saving the workflow.
   */
  start: string;
  nodes: NodeDefinition[];
  edges: EdgeDefinition[];
  ui?: WorkflowUi;
}

export interface WorkflowUi {
  icon?: { name: string; color: string };
  start?: { x: number; y: number };
}

export type NodeType = NodeDefinition['type'];

interface NodeBase {
  id: string;
  name: string;
  ui?: { x: number; y: number };
}

export type SessionSetting =
  | { mode: 'new' }
  | {
      mode: 'continue';
      /**
       * ID of the agent node whose session to resume. It must run first on every path to this node.
       */
      from: string;
      compact?: boolean;
    };

export interface AgentSettings {
  agent: string;
  model: string;
  permission?: string;
}

export interface AgentNode extends NodeBase, AgentSettings {
  type: 'agent';
  prompt: string | TemplateBinding;
  session?: SessionSetting;
  pauseAfter?: boolean;
  output?: JsonSchema;
}

export interface PluginNode extends NodeBase {
  type: 'plugin';
  use: string;
  profile?: string;
  inputs?: Record<string, NodeBinding>;
  pauseAfter?: boolean;
}

export const CONDITION_OPS = [
  'eq',
  'ne',
  'contains',
  'not-contains',
  'starts-with',
  'ends-with',
  'gt',
  'gte',
  'lt',
  'lte',
  'empty',
  'not-empty',
] as const;

export type ConditionOp = (typeof CONDITION_OPS)[number];

export const EMPTY_OPS: readonly ConditionOp[] = ['empty', 'not-empty'];

export interface ConditionNode extends NodeBase {
  type: 'condition';
  left: string;
  op: ConditionOp;
  right?: JsonValue;
}

export interface UserInputNode extends NodeBase {
  type: 'user-input';
  question: string | TemplateBinding;
  initial?: string | TemplateBinding;
  /** When present, the answer must be one of these choices. */
  options?: string[];
}

export interface SwitchNode extends NodeBase {
  type: 'switch';
  left: string;
  cases: { id: string; value: string | number }[];
}

export interface EndNode extends NodeBase {
  type: 'end';
  outcome: 'done' | 'failed';
  memo?: string | TemplateBinding;
}

export type NodeDefinition = AgentNode | ConditionNode | PluginNode | UserInputNode | SwitchNode | EndNode;

export interface EdgeDefinition {
  from: string;
  to: string;
  /** Conditions use booleans. Switches use a case ID or "default". */
  when?: boolean | string;
}

export const TRIGGER_KINDS = ['manual', 'cron', 'cli'] as const;
export type TriggerOn = (typeof TRIGGER_KINDS)[number];

export const ITEM_REF = 'item';

export type ItemSource = FixedSource | PluginSource | AgentSource;

export interface FixedSource {
  values: JsonValue[];
}

export interface PluginSource {
  use: string;
  profile?: string;
  params?: { [key: string]: JsonValue };
}

export interface AgentSource {
  agent: AgentSettings & { prompt: string };
}

export interface TriggerDefinition {
  id: string;
  ui?: { x: number; y: number };
  name?: string;
  on: TriggerOn;
  cron?: string;
  from?: ItemSource;
  each?: 'new' | 'all';
  input?: Binding;
  inputs?: Record<string, Binding>;
}

export interface ListItem {
  id: string;
  title: string;
  data: JsonValue;
}

export interface Issue extends Diagnostic {
  /**
   * If a node or trigger exists, use that item. otherwise, use the defined root. Preserve dots and spaces within
   * the property name.
   */
  path?: string[];
  node?: string;
  trigger?: string;
}

export interface ValidationResult {
  definition: WorkflowDefinition | null;
  errors: Issue[];
  warnings: Issue[];
}

interface PluginShape {
  use: string;
  profile?: string;
  output?: JsonSchema;
}
export interface PluginNodeShape extends PluginShape {
  input?: JsonSchema;
}
export interface PluginSourceShape extends PluginShape {
  params?: JsonSchema;
}

export interface ProfileRef {
  id: string;
  plugin: string;
  type: string;
  /** The same diagnostic that would stop execution with this profile. */
  problem?: Diagnostic;
}

export interface ValidateContext {
  agents: string[];
  /** Validate against the last query result without calling the adapter on save. */
  agentInfo?: ReadonlyMap<string, { name: string; models: readonly { id: string }[]; error?: Diagnostic }>;
  pluginNodes: PluginNodeShape[];
  pluginSources: PluginSourceShape[];
  profiles: ProfileRef[];
  checkCron(expression: string): string | null;
  checkTrigger(trigger: TriggerDefinition, definition: WorkflowDefinition, context: ValidateContext): RuleIssue[];
}

export interface RuleIssue extends Diagnostic {
  level: 'error' | 'warning';
  path?: string[];
}

export type ValidateWorkflow = (input: unknown, context: ValidateContext) => ValidationResult;

export interface StoredWorkflow {
  id: string;
  definition: WorkflowDefinition | null;
  error?: string;
  file?: string;
}

export interface WorkflowRepo {
  list(): Promise<StoredWorkflow[]>;
  get(id: string): Promise<StoredWorkflow | null>;
  save(id: string, definition: WorkflowDefinition): Promise<void>;
  remove(id: string): Promise<void>;
}
