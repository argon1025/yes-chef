import { problems } from './problems.js';
import { prompts } from '../prompts/index.js';
import { defined, type JsonValue } from '../json.js';
import { errorMessage, diagnostic } from '../errors.js';
import { localTimestamp } from './local-time.js';
import { resolvePrompt, resolveRef, resolveTemplate } from '../nodes/bindings.js';
import { judgeCondition } from '../nodes/condition.js';
import { isState, type CurrentRun, type RunRecord, type TaskRecord } from '../records.js';
import { refsOf } from '../workflow/refs.js';
import { WorkflowGraph, nodeById } from '../workflow/graph.js';
import type { WorkflowDefinition, EdgeDefinition, TemplateBinding } from '../workflow/types.js';
import { launchAgent, userMessage } from './agent-run.js';
import { fail, record, recordFor, saveTask, setStatus, type TaskContext } from './task-state.js';
import { chooseSession, previousResult, valueLookup } from './history.js';
import { startPluginNode } from './plugin-node.js';
import { countProgress } from './progress.js';

export async function startNode(ctx: TaskContext, task: TaskRecord, nodeId?: string): Promise<void> {
  const read = await ctx.readDefinition(task.workflow);
  if (!read.ok) {
    fail(ctx, task, read.error);
    return;
  }
  const { definition } = read;
  const target = nodeId ?? definition.start;
  const node = nodeById(definition, target);
  if (!node) return fail(ctx, task, problems.nodeMissing(target));
  const runs = ctx.tasks.runs(task.id);
  const run = ctx.newId('run');
  const base = { run, node: node.id, nodeName: node.name, type: node.type, startedAt: ctx.now() };
  const lookup = valueLookup(task.input, runs, definition);
  const refs = refsOf(node).filter(({ ref }) => ref.startsWith('$'));
  if (refs.length) {
    let shared: string | undefined;
    if (refs.some(({ ref }) => ref === '$workflow.shared')) {
      try {
        shared = await ctx.tasks.prepareShared(task.workflow);
      } catch (error) {
        beginRun(ctx, task, definition, base);
        return fail(ctx, task, problems.sharedUnavailable(errorMessage(error)));
      }
    }
    const now = localTimestamp(base.startedAt);
    lookup.builtins = {
      $now: now,
      $today: now.slice(0, 10),
      '$task.workspace': ctx.tasks.workspaceDir(task.id),
      '$workflow.shared': shared,
      '$task.title': task.title,
      '$task.id': task.id,
      '$task.createdAt': localTimestamp(task.createdAt),
      '$workflow.name': definition.name,
      '$node.name': node.name,
      '$trigger.on': task.trigger.on,
    };
  }

  if (node.type === 'agent') {
    const { agent, model, output } = node;
    // Resolve node permissions separately from assistant and list runs. Keep them fixed on resume.
    const permission = node.permission ?? ctx.agents.get(agent)?.nodeDefaultPermission;
    const { session, problem } = chooseSession(node, runs);
    const sessionFrom = session && node.session?.mode === 'continue' ? node.session.from : undefined;
    // Save the session ID only when the process starts so interrupted queued runs still send their first message.
    beginRun(
      ctx,
      task,
      definition,
      defined({ ...base, agent, model, permission, sessionFrom }),
      session,
      node.session?.mode ?? 'new',
    );
    if (problem) return fail(ctx, task, problems.sessionUnavailable(problem));
    const prompt = resolvePrompt(node.prompt, lookup);
    if (!prompt.ok) return fail(ctx, task, prompt.error);
    const message = prompts.nodeStart({
      workflow: definition.name,
      node: node.name,
      input: task.input,
      previous: previousResult(runs, node.id),
      outputSchema: output,
      prompt: prompt.value,
    });
    const compact = session !== undefined && node.session?.mode === 'continue' && node.session.compact;
    return launchAgent(ctx, task, { resume: session, compact, message, recordPrompt: true, complete: completeNodeRun });
  }

  beginRun(ctx, task, definition, node.type === 'plugin' ? { ...base, use: node.use } : base);
  if (task.status !== 'running') setStatus(ctx, task, { status: 'running' });
  if (node.type === 'plugin') return startPluginNode(ctx, task, node, lookup, completeNodeRun);
  const render = (text: string | TemplateBinding = '') =>
    typeof text === 'string' ? { ok: true as const, value: text } : resolveTemplate(text.template, lookup);
  if (node.type === 'user-input') {
    const question = render(node.question);
    if (!question.ok) return fail(ctx, task, question.error);
    if (!question.value.trim()) return fail(ctx, task, diagnostic('input-question', 'Enter a question.'));
    const initial = render(node.initial);
    if (!initial.ok) return fail(ctx, task, initial.error);
    task.current!.inputRequest = defined({
      question: question.value,
      options: node.options,
      initial: node.initial === undefined ? undefined : initial.value,
    });
    recordFor(ctx, task, { kind: 'user-input', question: question.value });
    return setStatus(ctx, task, { status: 'action-required', reason: 'question' });
  }
  if (node.type === 'switch') {
    const left = resolveRef(node.left, lookup);
    if (!left.ok) return fail(ctx, task, left.error);
    const branch = node.cases.find((entry) => entry.value === left.value)?.id ?? 'default';
    recordFor(ctx, task, { kind: 'switch', left: left.value, branch });
    return completeNodeRun(ctx, task, undefined, { when: branch });
  }
  if (node.type === 'end') {
    const memo = render(node.memo);
    if (!memo.ok) return fail(ctx, task, memo.error);
    return completeNodeRun(ctx, task, undefined, { end: { outcome: node.outcome, memo: memo.value } });
  }
  const judged = judgeCondition(node, lookup);
  if (!judged.ok) return fail(ctx, task, judged.error);
  const { left, result } = judged.value;
  recordFor(ctx, task, defined({ kind: 'condition', left, op: node.op, right: node.right, result }));
  return completeNodeRun(ctx, task, undefined, { when: result });
}

function beginRun(
  ctx: TaskContext,
  task: TaskRecord,
  definition: WorkflowDefinition | undefined,
  current: CurrentRun,
  session?: string,
  sessionMode?: 'new' | 'continue',
) {
  const { run, node, nodeName: name, type, agent, model } = current;
  task.current = current;
  recountProgress(ctx, task, definition);
  saveTask(ctx, task);
  record(ctx, task.id, defined({ kind: 'node-start', type, name, agent, model, sessionMode }), { run, node, session });
}

/** Follow-ups after completion start a new run. Answers and resumes continue the current run. */
export async function continueRun(
  ctx: TaskContext,
  task: TaskRecord,
  message: string,
  recordPrompt: boolean,
  display?: string,
) {
  const { node, nodeName, agent, model, permission, session, done } = task.current!;
  if (done) {
    const read = await ctx.readDefinition(task.workflow);
    const definition = read.ok ? read.definition : undefined;
    const run = ctx.newId('run');
    beginRun(
      ctx,
      task,
      definition,
      defined<CurrentRun>({
        run,
        node,
        nodeName,
        type: 'agent',
        agent,
        model,
        permission,
        session,
        sessionFrom: node,
        startedAt: ctx.now(),
      }),
      session,
      'continue',
    );
  }
  if (!recordPrompt) record(ctx, task.id, userMessage(message, display), { run: task.current!.run, node, session });
  launchAgent(ctx, task, { message, complete: completeNodeRun, recordPrompt, resume: session });
}

function appendRun(ctx: TaskContext, taskId: string, run: RunRecord): void {
  ctx
    .track(ctx.tasks.appendRun(taskId, run))
    .catch((error: unknown) => ctx.log(`Could not record the node run for task ${taskId}.`, error));
}

function runRecord(ctx: TaskContext, task: TaskRecord, status: RunRecord['status'], result?: JsonValue): RunRecord {
  const { run, node, nodeName, type, agent, model, permission, session, costUsd, sessionCostUsd, startedAt } =
    task.current!;
  return defined({
    run,
    node,
    nodeName,
    type,
    status,
    error: status === 'failed' ? task.error : undefined,
    result,
    agent,
    model,
    permission,
    session,
    costUsd,
    sessionCostUsd,
    startedAt,
    endedAt: ctx.now(),
  });
}

function recountProgress(
  ctx: TaskContext,
  task: TaskRecord,
  definition: WorkflowDefinition | undefined,
  options: { finished?: boolean } = {},
): void {
  if (!task.current) return;
  task.progress = countProgress(ctx.tasks.runs(task.id), task.current, definition, options);
}

/**
 * Records a completed node run, then pauses for review or advances to the next node. Both decisions use the workflow
 * definition as it is now, not as it was when the node started. Only `runs.jsonl` stores the result, and `node-end`
 * omits it. Conditions and plugins without an output schema have no `result`.
 */
export async function completeNodeRun(
  ctx: TaskContext,
  task: TaskRecord,
  result: JsonValue | undefined,
  options: {
    when?: EdgeDefinition['when'];
    recovering?: boolean;
    end?: { outcome: 'done' | 'failed'; memo: string };
  } = {},
): Promise<void> {
  const current = task.current!;
  // To re-calculate progress up to the completed node, the definition at that time must first be read.
  const read = await ctx.readDefinition(task.workflow);
  appendRun(ctx, task.id, runRecord(ctx, task, 'done', result));
  recordFor(ctx, task, { kind: 'node-end', status: 'done' });
  current.done = true;
  delete current.approval;
  delete current.inputRequest;
  if (options.end) {
    recountProgress(ctx, task, read.ok ? read.definition : undefined, { finished: true });
    return setStatus(ctx, task, { status: 'finished', reason: options.end.outcome }, undefined, options.end.memo);
  }
  recountProgress(ctx, task, read.ok ? read.definition : undefined);
  saveTask(ctx, task);

  if (!read.ok) {
    const reason = read.error;
    return fail(ctx, task, reason);
  }
  const node = nodeById(read.definition, current.node);
  const pause = (node?.type === 'agent' || node?.type === 'plugin') && node.pauseAfter;
  if (pause || (options.recovering && read.definition.edges.some((edge) => edge.from === current.node))) {
    return setStatus(ctx, task, { status: 'action-required', reason: 'review' });
  }
  return advance(ctx, task, read.definition, options.when);
}

export async function advance(
  ctx: TaskContext,
  task: TaskRecord,
  definition?: WorkflowDefinition,
  when?: EdgeDefinition['when'],
): Promise<void> {
  if (!definition) {
    const read = await ctx.readDefinition(task.workflow);
    if (!read.ok) {
      return fail(ctx, task, read.error);
    }
    definition = read.definition;
  }
  const current = task.current!;
  const graph = new WorkflowGraph(definition);
  if (!graph.nodes.has(current.node)) {
    return fail(ctx, task, problems.nextNodeMissing(current.nodeName));
  }
  const next = graph.next(current.node, when);
  if (next === null) {
    if (current.type === 'switch')
      return fail(ctx, task, diagnostic('switch-edge', 'Select a valid case or the default branch.'));
    recountProgress(ctx, task, definition, { finished: true });
    return setStatus(ctx, task, { status: 'finished', reason: 'done' });
  }
  return startNode(ctx, task, next);
}

export function cancelCurrent(ctx: TaskContext, task: TaskRecord): void {
  const current = task.current;
  if (!current) return;
  if (ctx.tasks.runs(task.id).some((run) => run.run === current.run)) {
    return;
  }
  // Executions that fail are marked as failed. Those that were stopped before completion are marked as canceled.
  const status = isState(task, 'stopped', 'error') ? 'failed' : 'cancelled';
  appendRun(ctx, task.id, runRecord(ctx, task, status));
  recordFor(ctx, task, defined({ kind: 'node-end', status, error: status === 'failed' ? task.error : undefined }));
}
