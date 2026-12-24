import type { JsonValue } from '../json.js';
import type { ListItem, TriggerDefinition, TriggerOn, WorkflowDefinition } from '@yes-chef/workflow';
import type { RuleIssue, ValidateContext } from '../workflow/types.js';

export type TriggerCaller = 'ui' | 'cli' | 'schedule';

/** Items to pass to the same task from results of a single Cron call */
export interface ScheduledSelection {
  source: string;
  items: ListItem[];
  batch: boolean;
}

export interface TriggerKind {
  readonly on: TriggerOn;
  /** One entry point per trigger. Fetching items never changes its caller. */
  readonly caller: TriggerCaller;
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
  calendar(expression: string): CronCalendar | null;
  sync(entries: CronEntry[]): void;
  stop(): void;
}

export interface CronCalendar {
  nextRun(after: Date): Date | null;
  enumerate(after: Date): Iterable<Date>;
}

export type CreateCronScheduler = (onFire: (key: string) => void) => CronScheduler;
