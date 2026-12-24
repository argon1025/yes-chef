import type { WorkflowDefinition } from '@yes-chef/workflow';
import { CoreError, diagnostic, errorMessage, type Diagnostic } from '../errors.js';
import { checkTrigger } from '../triggers/index.js';
import type { ValidateContext, ValidationResult, WorkflowRepo } from '../workflow/types.js';
import type { EngineDeps, InstalledPlugins } from './ports.js';
import { problems } from './problems.js';

type Services = Pick<EngineDeps, 'validate' | 'checkCron'> &
  Pick<InstalledPlugins, 'pluginRules'> & {
    getWorkflow: WorkflowRepo['get'];
    agentIds: string[];
    agentInfo: ValidateContext['agentInfo'];
  };

type DefinitionRead = { ok: true; definition: WorkflowDefinition } | { ok: false; error: Diagnostic };
export type Definitions = ReturnType<typeof createDefinitions>;

/** Inspection keeps the original definition. Saving and starting new work use the same validation result. */
export function createDefinitions(ctx: Services) {
  function validateWorkflow(input: unknown): ValidationResult {
    return ctx.validate(input, {
      agents: ctx.agentIds,
      agentInfo: ctx.agentInfo,
      ...ctx.pluginRules(),
      checkCron: ctx.checkCron,
      checkTrigger,
    });
  }

  function requireValid(input: unknown) {
    const { definition, errors, warnings } = validateWorkflow(input);
    if (errors.length || !definition)
      throw new CoreError(
        'INVALID',
        diagnostic('WORKFLOW_INVALID', 'The workflow definition contains errors.'),
        errors,
      );
    return { definition, warnings };
  }

  async function requireDefinition(workflow: string): Promise<WorkflowDefinition> {
    const stored = await ctx.getWorkflow(workflow);
    if (!stored) throw new CoreError('NOT_FOUND', problems.workflowMissing(workflow));
    if (!stored.definition) throw new CoreError('INVALID', problems.workflowUnreadable(workflow, stored.error));
    return requireValid(stored.definition).definition;
  }

  async function readDefinition(workflow: string): Promise<DefinitionRead> {
    try {
      return { ok: true, definition: await requireDefinition(workflow) };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof CoreError ? error.diagnostic : problems.workflowUnreadable(workflow, errorMessage(error)),
      };
    }
  }

  return { validateWorkflow, requireValid, requireDefinition, readDefinition };
}
