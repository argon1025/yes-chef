import type { JsonValue } from '../json.js';
import type {
  ListItem,
  TriggerDefinition,
  RuleIssue,
  TriggerOn,
  ValidateContext,
  WorkflowDefinition,
} from '../workflow/types.js';

export type TriggerCaller = 'ui' | 'cli' | 'schedule';

/** Items to pass to the same task from results of a single Cron call */
export interface ScheduledSelection {
  source: string;
  items: ListItem[];
  batch: boolean;
}

export type TriggerErrorCode = 'INVALID' | 'NOT_FOUND' | 'FORBIDDEN';

export interface TriggerKind {
  readonly on: TriggerOn;
  accepts(trigger: TriggerDefinition, caller: TriggerCaller): boolean;
  /** Value to use when no list is present. List items are mapped to itemInput regardless of start method. */
  resolveInput(trigger: TriggerDefinition, input?: JsonValue): JsonValue | undefined;
  check?(trigger: TriggerDefinition, definition: WorkflowDefinition, context: ValidateContext): RuleIssue[];
  schedule?(trigger: TriggerDefinition): string;
}

export interface CronEntry {
  key: string;
  cron: string;
}

export interface CronScheduler {
  sync(entries: CronEntry[]): void;
  stop(): void;
}

export type CreateCronScheduler = (onFire: (key: string) => void) => CronScheduler;
