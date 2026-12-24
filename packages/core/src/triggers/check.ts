import { messages } from '../errors.js';
import { validateValue } from '../json-schema.js';
import { isLiteral, parseRef } from '../workflow/refs.js';
import { agentIssues, error, inputIssues, permitsProperty, profileIssues, warning } from '../workflow/rules.js';
import { ITEM_REF, type FixedSource, type TriggerDefinition, type WorkflowDefinition } from '@yes-chef/workflow';
import { type RuleIssue, type ValidateContext } from '../workflow/types.js';
import { toText as fixedItemId } from '../json.js';

export function fieldIssues({ on, cron, from, each, input, inputs }: TriggerDefinition) {
  const issues: RuleIssue[] = [];
  const reject = (name: string, reason: string) =>
    issues.push(error('trigger-fields', `${name}: ${reason}`, [name], { field: name }));
  const cli = 'CLI triggers read input from stdin.';
  if (cron !== undefined && on !== 'cron') reject('cron', 'Only Cron triggers accept this field.');
  if (on === 'list' && !from)
    issues.push(error('trigger-list-required', 'List selection requires an item source.', ['from']));
  if (from && on === 'manual') reject('from', 'Use a list trigger for item selection.');
  if (from && on === 'cli') reject('from', `CLI triggers do not support lists. ${cli}`);
  if (each !== undefined && (on !== 'cron' || !from))
    reject('each', 'Only Cron triggers with lists accept this field.');
  if (input !== undefined) {
    if (on === 'cli') reject('input', cli);
    else if (on === 'manual') reject('input', 'Manual triggers receive input from the UI.');
    else if (!from && !isLiteral(input))
      reject('input', 'Cron triggers without a list require a literal input ({ "value": … }).');
  }
  if (inputs) {
    if (on === 'cli') reject('inputs', cli);
    else if (!from) reject('inputs', 'Only triggers with lists can map item properties to workflow inputs.');
    else if (input !== undefined)
      reject(
        'inputs',
        'Cannot combine this field with input. Use input for a single value or inputs to map individual schema properties.',
      );
  }
  return issues;
}

function fixedIssues({ values }: FixedSource): RuleIssue[] {
  const issue = (message: string) => error('fixed-items', message, ['from', 'values']);
  if (values.length === 0) {
    return [issue('The fixed list is empty. Add at least one value.')];
  }
  const issues: RuleIssue[] = [];
  const counts = new Map<string, number>();
  for (const [index, value] of values.entries()) {
    const id = fixedItemId(value);
    if (id.trim() === '') {
      issues.push(issue(`The fixed list contains an empty string at index ${index} (zero-based).`));
      continue;
    }
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const [id, count] of counts) {
    if (count < 2) continue;
    issues.push(issue(`Multiple values in the fixed list produce the same item ID: ${JSON.stringify(id)}`));
  }
  return issues;
}

export function listIssues(
  { from, on, input, inputs }: TriggerDefinition,
  definition: WorkflowDefinition,
  context: ValidateContext,
): RuleIssue[] {
  if (!from || (on !== 'list' && on !== 'cron')) return [];
  const issues: RuleIssue[] = [];
  const shape = 'use' in from ? context.pluginSources.find((s) => s.use === from.use) : undefined;
  const addSourceIssues = (path: string[], nested: RuleIssue[]) => {
    for (const issue of nested) issues.push({ ...issue, path: [...path, ...(issue.path ?? [])] });
  };
  if ('values' in from) issues.push(...fixedIssues(from));
  else if ('agent' in from) addSourceIssues(['from', 'agent'], agentIssues(from.agent, context));
  else {
    if (!shape) {
      issues.push(
        warning('unknown-plugin', `No loaded plugin provides data source ${from.use}.`, ['from', 'use'], {
          use: from.use,
        }),
      );
    } else {
      const problems = shape.params ? validateValue(shape.params, from.params ?? {}) : [];
      if (problems.length)
        issues.push(
          error(
            'trigger-params',
            `The params do not match the schema for ${from.use}: ${messages(problems)}`,
            ['from', 'params'],
            { detail: problems },
          ),
        );
      addSourceIssues(['from'], profileIssues(shape, from.profile, context));
    }
  }

  function check(path: string[], ref: typeof input) {
    const where = path.join('.');
    if (typeof ref !== 'string') return;
    const parsed = parseRef(ref);
    if (parsed?.source !== ITEM_REF) {
      const shown = parsed ? ref : JSON.stringify(ref);
      issues.push(
        error(
          'trigger-input-ref',
          `The reference in ${where} must point to an item. Use ${ITEM_REF} or ${ITEM_REF}.{property} instead of ${shown}.`,
          path,
          { ref },
        ),
      );
    } else if (parsed.property !== undefined && !permitsProperty(shape?.output, parsed.property)) {
      issues.push(
        error(
          'trigger-input-ref',
          `The reference in ${where} points to a property missing from the output schema of ${shape?.use}: ${ref}`,
          path,
          { ref },
        ),
      );
    }
  }
  check(['input'], input);
  if (inputs) {
    for (const [key, binding] of Object.entries(inputs)) check(['inputs', key], binding);
    issues.push(...inputIssues(definition.input, inputs));
  }
  return issues;
}
