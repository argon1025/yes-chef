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
    permissionModes: ValidateContext['permissionModes'];
    agentInfo: ValidateContext['agentInfo'];
  };

type DefinitionRead = { ok: true; definition: WorkflowDefinition } | { ok: false; error: Diagnostic };
export type Definitions = ReturnType<typeof createDefinitions>;

/** Stored definitions still need runtime checks, but form defaults only matter when editing. */
export function createDefinitions(ctx: Services) {
  function check(input: unknown, mode: 'edit' | 'stored') {
    const rules = ctx.pluginRules();
    const result = ctx.validate(input, {
      ...(mode === 'stored' && { stored: true }),
      agents: ctx.agentIds,
      permissionModes: ctx.permissionModes,
      agentInfo: ctx.agentInfo,
      ...rules,
      checkCron: ctx.checkCron,
      checkTrigger,
    });
    return { result, profiles: rules.profiles };
  }

  function validateWorkflow(input: unknown, mode: 'edit' | 'stored' = 'edit'): ValidationResult {
    return check(input, mode).result;
  }

  function requireValid(input: unknown, mode: 'edit' | 'stored' = 'edit') {
    const { result, profiles } = check(input, mode);
    const { definition, errors, warnings } = result;
    if (errors.length || !definition)
      throw new CoreError(
        'INVALID',
        diagnostic('WORKFLOW_INVALID', 'The workflow definition contains errors.'),
        errors,
      );
    return { definition, warnings, profiles };
  }

  async function requireDefinition(workflow: string): Promise<WorkflowDefinition> {
    const stored = await ctx.getWorkflow(workflow);
    if (!stored) throw new CoreError('NOT_FOUND', problems.workflowMissing(workflow));
    if (!stored.definition) throw new CoreError('INVALID', problems.workflowUnreadable(workflow, stored.error));
    return requireValid(stored.definition, 'stored').definition;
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
