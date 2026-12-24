import type { TriggerDefinition, TriggerOn } from '@yes-chef/workflow';
import type { ValidateContext } from '../workflow/types.js';
import { fieldIssues, listIssues } from './check.js';
import { cliKind } from './cli.js';
import { cronKind } from './cron.js';
import { listKind, manualKind } from './manual.js';
import type { TriggerKind } from './types.js';

export const TRIGGER_KINDS: Readonly<Record<TriggerOn, TriggerKind>> = {
  manual: manualKind,
  list: listKind,
  cron: cronKind,
  cli: cliKind,
};

export function kindOf(trigger: TriggerDefinition): TriggerKind {
  return TRIGGER_KINDS[trigger.on];
}

export const checkTrigger: ValidateContext['checkTrigger'] = (trigger, definition, context) => [
  ...fieldIssues(trigger),
  ...(kindOf(trigger).check?.(trigger, definition, context) ?? []),
  ...listIssues(trigger, definition, context),
];
