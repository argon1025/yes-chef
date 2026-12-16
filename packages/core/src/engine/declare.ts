import { problems } from './problems.js';
import { CoreError, diagnostic, messages, type Diagnostic } from '../errors.js';
import type { CommandAck } from './contracts.js';
import { validateValue } from '../json-schema.js';
import { readAgentNode } from './run-context.js';
import { parseJson } from '../json.js';
import { requireActiveRun, recordAgent } from './agent-run.js';
import { saveTask, type AgentProc, type TaskContext } from './task-state.js';
import { runNotFound } from './types.js';
import type { DeclareCommand } from './turn.js';

// Only the last valid declaration in the same turn is used for recovery. Node state is updated at turn end.
export async function declareTask(ctx: TaskContext, run: string, command: DeclareCommand): Promise<CommandAck> {
  const proc = requireActiveRun(ctx, run);
  return ctx.lock(proc.taskId, async () => {
    const task = ctx.tasks.get(proc.taskId);
    if (!proc.turn.active || task?.current?.run !== run) throw runNotFound(run);
    let declaration: NonNullable<AgentProc['declaration']> = { state: 'ask' };
    if (command.state === 'done') {
      // Validate the result against the output schema at this moment. The engine does not validate it again when the
      // node ends. Record nothing if the turn ends while the definition is being read.
      const read = await readAgentNode(ctx, task.workflow, proc.node);
      if (!proc.turn.active) throw runNotFound(run);
      if (!read.ok) reject(ctx, proc, read.error);
      const { node } = read;
      const { raw } = command;
      if (node.output !== undefined) {
        const parsed = parseJson(raw);
        if ('error' in parsed) reject(ctx, proc, problems.notJson(parsed.error));
        const errors = validateValue(node.output, parsed.value);
        if (errors.length) {
          reject(
            ctx,
            proc,
            diagnostic('OUTPUT_SCHEMA', messages(errors), {
              node: proc.node,
              nodeName: task.current.nodeName,
              detail: errors,
            }),
          );
        }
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

function reject(ctx: TaskContext, proc: AgentProc, error: Diagnostic): never {
  recordAgent(ctx, proc, { kind: 'declare-rejected', error });
  throw new CoreError('INVALID', error);
}
