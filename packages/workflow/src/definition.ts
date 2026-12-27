export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export type JsonSchema = Record<string, unknown>;

/**
 * Format of the workflow definition file (`workflows/{id}/workflow.json`). References to nodes, triggers, and
 * connections are all internal IDs.
 */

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
  '$task.attachments',
  '$workflow.name',
  '$node.name',
  '$trigger.on',
  '$round.input',
  '$round.number',
  '$history',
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
  ui: WorkflowUi;
}

export interface WorkflowUi {
  icon: { name: string; color: string };
  start?: { x: number; y: number };
  /** Prefill for manual text input when no input schema is set. */
  manualText?: string;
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
  /** Omit to let the agent resolve its own effort setting. */
  effort?: string;
  permission?: string;
}

export interface AgentNode extends NodeBase, AgentSettings {
  type: 'agent';
  prompt: string | TemplateBinding;
  session?: SessionSetting;
  output?: JsonSchema;
}

export interface PluginNode extends NodeBase {
  type: 'plugin';
  use: string;
  profile?: string;
  inputs?: Record<string, NodeBinding>;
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

export interface BranchCase {
  id: string;
  /** Omit for an exact match including the JSON type. */
  op?: ConditionOp;
  value?: JsonValue;
}

/** Combine values from completed runs across nodes and rounds, or enter them directly. No loop is required. */
export interface ComposeNode extends NodeBase {
  type: 'compose';
  question: string | TemplateBinding;
  /** Validate the composed value against this schema. Defaults to non-empty text. */
  output?: JsonSchema;
}

/** Repeat the current interval with feedback or accept its last result. The review itself has no output. */
export interface ReviewNode extends NodeBase {
  type: 'review';
  question: string | TemplateBinding;
}

/** Each agent starts fresh or resumes its own previous session, optionally after compaction. */
export type SessionPolicy = 'new' | 'continue' | 'compact';

export interface SwitchNode extends NodeBase {
  type: 'switch';
  left: string;
  cases: BranchCase[];
}

export interface EndNode extends NodeBase {
  type: 'end';
  outcome: 'done' | 'failed';
  memo?: string | TemplateBinding;
  result?: string;
}

export type NodeDefinition = AgentNode | PluginNode | ComposeNode | ReviewNode | SwitchNode | EndNode;

export interface EdgeDefinition {
  from: string;
  to: string;
  /** Branch case ID or default. */
  when?: string;
  /** A review at `from` starts the next round at `to` when the user requests another pass. */
  repeat?: { session: SessionPolicy };
}

export const TRIGGER_KINDS = ['manual', 'list', 'cron', 'cli'] as const;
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
  /** Required for list selection, optional for Cron. Each trigger owns its own source and item history. */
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
