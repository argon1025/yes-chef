import { messages } from '../errors.js';
import { isLiteral } from '../workflow/refs.js';
import { error } from '../workflow/rules.js';
import type { RuleIssue } from '../workflow/types.js';
import { inputProblems } from './input.js';
import type { TriggerKind } from './types.js';

export const cronKind: TriggerKind = {
  on: 'cron',
  accepts: (trigger, caller) => caller === 'schedule' || (caller === 'ui' && trigger.from !== undefined),

  resolveInput({ input }) {
    return input !== undefined && isLiteral(input) ? input.value : undefined;
  },

  // If no food is provided, it returns an empty meal. The scheduler does not report an incorrect meal.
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
    // Workflows are only recorded, not created, upon trigger type detection—thus they are blocked during save.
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
