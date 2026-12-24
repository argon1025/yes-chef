import { messages } from '../errors.js';
import { isLiteral } from '../workflow/refs.js';
import { error } from '../workflow/rules.js';
import type { RuleIssue } from '../workflow/types.js';
import { inputProblems } from './input.js';
import type { TriggerKind } from './types.js';

export const cronKind: TriggerKind = {
  on: 'cron',
  caller: 'schedule',

  resolveInput({ input }) {
    return input !== undefined && isLiteral(input) ? input.value : undefined;
  },

  // Only eligible Cron triggers are registered.
  schedule: (trigger) => trigger.cron ?? '',

  check(trigger, definition, context) {
    const issues: RuleIssue[] = [];
    const { cron, from, input } = trigger;
    const reason = cron === undefined ? null : context.checkCron(cron);
    if (cron === undefined || reason !== null) {
      const message =
        cron === undefined
          ? 'Specify a schedule for the Cron trigger.'
          : `Invalid cron expression (${cron}): ${reason}`;
      issues.push(error('cron', message, ['cron']));
    }
    // If a list exists, the input comes from the list items. Inputs that are not fixed values are signaled via
    // `trigger-fields`.
    if (from !== undefined || (input !== undefined && !isLiteral(input))) {
      return issues;
    }
    // Fixed input can be checked without waiting for the first scheduled run.
    const problems = inputProblems(definition.input, input?.value);
    if (problems.length > 0) {
      issues.push(
        error(
          'cron-input',
          `Scheduled tasks cannot start because the fixed input does not match the workflow input schema: ${messages(problems)}`,
          ['input'],
          { detail: problems },
        ),
      );
    }
    return issues;
  },
};
