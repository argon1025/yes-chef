import type { DeclareResponse } from './contracts.js';
import { validateValue } from '../json-schema.js';
import { nodeById } from '../workflow/graph.js';
import { parseJson } from '../json.js';
import { processOfRun, recordAgent } from './agent-run.js';
import { saveTask, type AgentProc, type TaskContext } from './task-state.js';
import { runNotFound } from './types.js';
import type { DeclareCommand } from './turn.js';

// Only the last valid declaration in the same turn is used for recovery. Node state is updated at turn end.
export async function declareTask(ctx: TaskContext, run: string, command: DeclareCommand): Promise<DeclareResponse> {
  const proc = processOfRun(ctx, run);
  if (!proc?.turn.active) throw runNotFound(run);
  return ctx.lock(proc.taskId, async () => {
    const task = ctx.tasks.get(proc.taskId);
    if (!proc.turn.active || task?.current?.run !== run) throw runNotFound(run);
    let declaration: NonNullable<AgentProc['declaration']> = { state: 'ask' };
    if (command.state === 'done') {
      // Validate the result against the output schema at this moment. The engine does not validate it again when the
      // node ends. Record nothing if the turn ends while the definition is being read.
      const read = await ctx.readDefinition(task.workflow);
      if (!proc.turn.active) throw runNotFound(run);
      const node = read.ok ? nodeById(read.definition, proc.node) : undefined;
      const { raw } = command;
      if (node?.type === 'agent' && node.output) {
        const parsed = parseJson(raw);
        if ('error' in parsed) return reject(ctx, proc, [ctx.text().rejection.notJson(parsed.error)]);
        const errors = validateValue(node.output, parsed.value);
        if (errors.length) return reject(ctx, proc, errors);
        declaration = { state: 'done', result: parsed.value };
      } else {
        // The text removes only the final newline attached to the heredoc.
        declaration = { state: 'done', result: raw.replace(/\r?\n$/, '') };
      }
    }
    proc.declaration = declaration;
    task.current.declared = declaration;
    saveTask(ctx, task);
    recordAgent(ctx, proc, { kind: 'declared', ...declaration });
    return { ok: true };
  });
}

function reject(ctx: TaskContext, proc: AgentProc, errors: string[]): DeclareResponse {
  recordAgent(ctx, proc, { kind: 'declare-rejected', errors });
  return { ok: false, errors };
}
