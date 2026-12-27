import { repeatedReview } from '../../records/improvement.js';
import { defaultDraft, textAnswer, type AgentNode, type NodeDefinition, type Round } from '@yes-chef/workflow';
import { diagnostic } from '../../errors.js';
import { defined, type JsonValue } from '../../json.js';
import { resolvePrompt, resolveRef, resolveTemplate } from '../../nodes/bindings.js';
import { selectBranch } from '../../nodes/condition.js';
import { prompts } from '../../prompts/index.js';
import { isState, type CurrentRun, type ResultFile, type RunRecord, type TaskRecord } from '../../records.js';
import { problems } from '../problems.js';
import { launchAgent } from './agent.js';
import { activeRuns, agentSession, pass, resultFiles, previousResult } from './journal.js';
import { inputs, openPlan, type Plan } from './plan.js';
import { startPluginNode } from './plugin.js';
import { countProgress } from './progress.js';
import { fail, recordFor, record, saveTask, setStatus, type TaskContext } from './state.js';

interface Completion {
  files?: ResultFile[];
  repeat?: RunRecord['repeat'];
  recovering?: boolean;
  end?: { outcome: 'done' | 'failed'; memo: string };
  branch?: string;
}

function append(
  ctx: TaskContext,
  task: TaskRecord,
  status: RunRecord['status'],
  result?: JsonValue,
  details?: Completion,
): RunRecord {
  const c = task.current!;
  const entry: RunRecord = defined({
    run: c.run,
    node: c.node,
    nodeName: c.nodeName,
    type: c.type,
    round: c.round,
    startedAt: c.startedAt,
    endedAt: ctx.now(),
    agent: c.agent,
    model: c.model,
    effort: c.effort,
    permission: c.permission,
    session: c.session,
    sessionTokens: c.sessionTokens,
    costUsd: c.costUsd,
    sessionCostUsd: c.sessionCostUsd,
    status,
    result,
    files: details?.files,
    repeat: details?.repeat,
    error: status === 'failed' ? task.error : undefined,
  });
  if (repeatedReview(entry)) task.improvementAt = entry.endedAt;
  ctx
    .track(ctx.tasks.appendRun(task.id, entry))
    .catch((error: unknown) => ctx.log('Unable to record run ' + c.run + '.', error));
  recordFor(ctx, task, defined({ kind: 'node-end', status, error: entry.error }));
  return entry;
}

export function cancelCurrent(ctx: TaskContext, task: TaskRecord) {
  const c = task.current;
  if (!c || c.done || ctx.tasks.runs(task.id).some((r) => r.run === c.run)) return;
  append(ctx, task, isState(task, 'stopped', 'error') ? 'failed' : 'cancelled');
}

function begin(ctx: TaskContext, task: TaskRecord, plan: Plan, node: NodeDefinition, round?: Round) {
  const run = ctx.newId('run');
  const current: CurrentRun = defined({
    run,
    node: node.id,
    nodeName: node.name,
    type: node.type,
    round,
    startedAt: ctx.now(),
  });
  const session = node.type === 'agent' ? agentSession(node, plan.runs, plan.path, plan.graph.loops.at(node.id)) : {};
  if (node.type === 'agent')
    Object.assign(
      current,
      defined({
        agent: node.agent,
        model: node.model,
        effort: node.effort,
        permission: node.permission ?? ctx.agents.get(node.agent)?.nodeDefaultPermission,
        sessionFrom: session.sessionFrom,
      }),
    );
  if (node.type === 'plugin') current.use = node.use;
  task.current = current;
  task.progress = countProgress(plan.path, current, plan.graph);
  saveTask(ctx, task);
  const sessionMode = node.type === 'agent' ? (session.session ? 'continue' : 'new') : undefined;
  record(
    ctx,
    task.id,
    defined({
      kind: 'node-start',
      type: node.type,
      name: node.name,
      agent: current.agent,
      model: current.model,
      effort: current.effort,
      sessionMode,
    }),
    defined({ run, node: node.id, session: session.session }),
  );
  return { current, session };
}

// A field already rendered in the prompt needs no second copy in the automatic input.
// Keep the rest, including the full parent of nested references and literal keys containing dots.
function remainingInput(input: JsonValue | undefined, refs: readonly string[]) {
  if (refs.includes('input')) return;
  if (!input || typeof input !== 'object' || Array.isArray(input) || !refs.some((ref) => ref.startsWith('input.')))
    return input;
  const remaining = Object.entries(input).filter(([key]) => !refs.includes('input.' + key));
  return remaining.length ? Object.fromEntries(remaining) : undefined;
}

async function runAgent(
  ctx: TaskContext,
  task: TaskRecord,
  plan: Plan,
  node: AgentNode,
  session: ReturnType<typeof agentSession>,
) {
  if (session.problem) return fail(ctx, task, problems.sessionUnavailable(session.problem));
  const values = await inputs(ctx, task, plan, node);
  if (!values) return;
  const { lookup, refs, feedback, attachments } = values;
  const loop = plan.graph.loops.at(node.id);
  // A resumed entry knows its static task. Resolve templates again so round bindings stay current.
  const resumedEntry = session.session && feedback !== undefined && loop?.edge.to === node.id;
  let message: string;
  if (resumedEntry && typeof node.prompt === 'string') {
    message = prompts.nodeStart({ feedback });
  } else {
    const rendered = resolvePrompt(node.prompt, lookup);
    if (!rendered.ok) return fail(ctx, task, rendered.error);
    const previous = resumedEntry ? undefined : previousResult(plan.path, node.id);
    message = prompts.nodeStart({
      prompt: rendered.value,
      previous: previous && !refs.includes(previous.id) ? previous : undefined,
      input:
        resumedEntry || (refs.includes('$round.input') && feedback === undefined)
          ? undefined
          : remainingInput(task.input, refs),
      attachments: resumedEntry || refs.includes('$task.attachments') ? undefined : attachments,
      roundInput: refs.includes('$round.input') ? undefined : feedback,
    });
  }
  return launchAgent(ctx, task, {
    message,
    resume: session.session,
    compact: session.compact,
    definition: plan.graph.definition,
    recordPrompt: true,
    complete: completeNodeRun,
  });
}

export async function startNode(ctx: TaskContext, task: TaskRecord, id?: string) {
  const plan = openPlan(ctx, task);
  if (plan) await enter(ctx, task, plan, id ?? plan.graph.definition.start);
}

async function enter(ctx: TaskContext, task: TaskRecord, plan: Plan, id: string): Promise<void> {
  const { graph, runs } = plan;
  const node = graph.nodes.get(id);
  if (!node) return fail(ctx, task, problems.nodeMissing(id));
  const loop = graph.loops.at(id);
  const round = pass(runs, loop);
  const { current, session } = begin(ctx, task, plan, node, round);
  if (node.type === 'agent') return runAgent(ctx, task, plan, node, session);
  const lookup = (await inputs(ctx, task, plan, node))?.lookup;
  if (!lookup) return;
  if (task.status !== 'running') setStatus(ctx, task, { status: 'running' });
  switch (node.type) {
    case 'plugin':
      return startPluginNode(ctx, task, node, lookup, completeNodeRun);
    case 'switch': {
      const choice = selectBranch(node, lookup);
      if (!choice.ok) return fail(ctx, task, choice.error);
      recordFor(ctx, task, { kind: 'switch', ...choice.value });
      return completeNodeRun(ctx, task, undefined, { branch: choice.value.branch }, plan);
    }
    case 'review':
    case 'compose': {
      const label = resolvePrompt(node.question, lookup);
      if (!label.ok) return fail(ctx, task, label.error);
      if (!label.value.trim()) return fail(ctx, task, diagnostic('input-question', 'Enter a question.'));
      if (node.type === 'compose') {
        const schema = node.output ?? textAnswer;
        current.composition = defined({ question: label.value, schema, draft: defaultDraft(schema) });
      } else {
        if (!loop || loop.edge.from !== id)
          return fail(ctx, task, diagnostic('repeat-path', 'A review requires a repeat edge.'));
        current.review = { question: label.value, start: loop.edge.to };
      }
      recordFor(ctx, task, { kind: node.type, question: label.value });
      return setStatus(ctx, task, { status: 'action-required', reason: 'question' });
    }
    case 'end': {
      const memo =
        typeof node.memo === 'object'
          ? resolveTemplate(node.memo.template, lookup)
          : { ok: true as const, value: node.memo ?? '' };
      if (!memo.ok) return fail(ctx, task, memo.error);
      const answer = node.result === undefined ? undefined : resolveRef(node.result, lookup);
      if (answer && !answer.ok) return fail(ctx, task, answer.error);
      const files = node.result ? resultFiles(plan.path, node.result) : undefined;
      return completeNodeRun(
        ctx,
        task,
        answer?.value,
        { files, end: { outcome: node.outcome, memo: memo.value } },
        plan,
      );
    }
  }
}

export async function completeNodeRun(
  ctx: TaskContext,
  task: TaskRecord,
  result: JsonValue | undefined,
  details: Completion = {},
  plan = openPlan(ctx, task),
): Promise<void> {
  if (!plan) return;
  const c = task.current!;
  const finished = append(ctx, task, 'done', result, details);
  plan.runs = [...plan.runs, finished];
  c.done = true;
  delete c.composition;
  delete c.review;
  delete c.approval;
  if (details.repeat) {
    const loop = plan.graph.loops.at(c.node);
    if (!loop || loop.edge.from !== c.node) return fail(ctx, task, diagnostic('repeat-path', 'Invalid loop boundary.'));
    plan.path = activeRuns(plan.runs);
    return enter(ctx, task, plan, loop.edge.to);
  }
  plan.path.push(finished);
  if (details.end) {
    task.progress = countProgress(plan.path, c, plan.graph, { finished: true });
    return setStatus(ctx, task, { status: 'finished', reason: details.end.outcome }, undefined, details.end.memo);
  }
  const edge = plan.graph.route(c.node, details.branch);
  if (details.recovering && edge && !['review', 'compose'].includes(plan.graph.nodes.get(edge.to)?.type ?? '')) {
    task.progress = countProgress(plan.path, c, plan.graph);
    return setStatus(ctx, task, { status: 'action-required', reason: 'review' });
  }
  return advance(ctx, task, plan, details.branch);
}

export async function advance(
  ctx: TaskContext,
  task: TaskRecord,
  plan = openPlan(ctx, task),
  branch?: string,
): Promise<void> {
  if (!plan) return;
  const current = task.current!;
  const node = plan.graph.nodes.get(current.node);
  if (!node) return fail(ctx, task, problems.nextNodeMissing(current.nodeName));
  const next = plan.graph.route(node.id, branch);
  if (next) return enter(ctx, task, plan, next.to);
  if (node.type === 'switch')
    return fail(ctx, task, diagnostic('switch-edge', 'Select a valid case or the default branch.'));
  task.progress = countProgress(plan.path, current, plan.graph, { finished: true });
  return setStatus(ctx, task, { status: 'finished', reason: 'done' });
}
