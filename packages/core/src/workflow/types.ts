import type { Diagnostic } from '../errors.js';
import type { JsonSchema, WorkflowDefinition, TriggerDefinition } from '@yes-chef/workflow';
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

export interface AgentCatalog {
  name: string;
  models: readonly { id: string; efforts?: readonly string[] }[];
  error?: Diagnostic;
}

export interface ValidateContext {
  agents: string[];
  /** Validate against the last query result without calling the adapter on save. */
  agentInfo?: ReadonlyMap<string, AgentCatalog>;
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
  /** Explicit recovery read, even if JSON parsing or schema validation fails. */
  getSource(id: string): Promise<string | null>;
  save(id: string, definition: WorkflowDefinition): Promise<void>;
  remove(id: string): Promise<void>;
}
