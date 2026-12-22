import { producerSchema } from '@yes-chef/workflow';
import { captureOutput } from './capture.js';
import { defined } from '../../json.js';
import { problems } from '../problems.js';
import { CoreError, diagnostic, messages, type Diagnostic } from '../../errors.js';
import type { CommandAck } from '../contracts.js';
import { validateValue } from '../../json-schema.js';
import { readAgentNode } from './context.js';
import { parseJson } from '../../json.js';
import { requireActiveRun, recordAgent } from './agent.js';
import { saveTask, type AgentProc, type TaskContext } from './state.js';
import { runNotFound } from '../types.js';
import type { DeclareCommand } from '../turn.js';

// Only the last valid declaration in the same turn is used for recovery. Node state is updated at turn end.
export async function declareTask(ctx: TaskContext, run: string, command: DeclareCommand): Promise<CommandAck> {
  const proc = requireActiveRun(ctx, run);
  return ctx.lock(proc.taskId, async () => {
    const task = ctx.tasks.get(proc.taskId);
    if (!proc.turn.active || task?.current?.run !== run) throw runNotFound(run);
    let declaration: NonNullable<AgentProc['declaration']> = { state: 'ask' };
    if (command.state === 'done') {
      // Returned files are copied before acknowledgment and stay attached to a recovery declaration.
      const read = readAgentNode(ctx, task.id, proc.node);
      if (!proc.turn.active) throw runNotFound(run);
      if (!read.ok) reject(ctx, proc, read.error);
      const { node } = read;
      const { raw } = command;
      if (node.output !== undefined) {
        const parsed = parseJson(raw);
        if ('error' in parsed) reject(ctx, proc, problems.notJson(parsed.error));
        // Only the declared schema constrains array lengths. Never infer a limit from an earlier round.
        const errors = validateValue(producerSchema(node.output), parsed.value);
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
        const capture = await captureOutput(ctx, task.id, task.current, node.output, parsed.value);
        if (!proc.turn.active) throw runNotFound(run);
        if (!capture.ok) reject(ctx, proc, capture.error);
        declaration = defined({ state: 'done' as const, result: capture.result, files: capture.files });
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
