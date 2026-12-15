import { errorMessage } from '../errors.js';
import { defined, isObject, type JsonObject, type JsonValue } from '../json.js';
import { resolveInputs, type ValueLookup } from '../nodes/bindings.js';
import { notifyContent } from '../nodes/notify.js';
import { pluginInput, pluginOutput } from '../nodes/plugin.js';
import {
  DEFAULT_POLL_INTERVAL_SECONDS,
  MIN_POLL_INTERVAL_SECONDS,
  type PluginContext,
  type PluginNodeDef,
} from '../plugins/types.js';
import type { CurrentRun, TaskRecord } from '../records.js';
import type { PluginNode } from '../workflow/types.js';
import { fail, recordFor, saveTask, setStatus, type CompleteRun, type TaskContext, type Live } from './task-state.js';
import { titleUpdate } from './task-title.js';

export function startPluginNode(
  ctx: TaskContext,
  task: TaskRecord,
  node: PluginNode,
  lookup: ValueLookup,
  complete: CompleteRun,
) {
  const { use } = node;
  const reasons = ctx.text().reason;
  const found = ctx.pluginNode(use);
  if (!found) return fail(ctx, task, reasons.pluginNodeMissing(use));
  const { def } = found;
  let input: JsonObject = {};
  if (def.input) {
    const resolved = resolveInputs(node.inputs, lookup);
    if (!resolved.ok) return fail(ctx, task, resolved.error);
    const checked = pluginInput(def.input, resolved.value);
    if (!checked.ok) return fail(ctx, task, reasons.pluginInput(use, checked.errors));
    input = checked.value;
  }
  const profile = found.profile(node.profile);
  if (!profile.ok) return fail(ctx, task, profile.error);
  if (ctx.signal.aborted) return;
  const profileId = def.profile === undefined ? undefined : node.profile;
  recordFor(ctx, task, defined({ kind: 'plugin-start', use, input, profile: profileId }));
  const run = pluginRun(ctx, task, complete);
  const args = defined({ input: structuredClone(input), profile: profile.profile });
  run.invoke(
    use,
    () => def.execute(args, run.context(found.store())),
    (latest, value) => {
      if (!def.poll) return run.succeed(latest, use, def, value);
      const state = pluginOutput({}, value);
      if (!state.ok) return run.failed(latest, ctx.text().reason.pluginState(use, state.errors));
      Object.assign(latest.current!, defined({ use, profile: profileId, state: state.value }));
      const intervalSeconds = interval(def);
      recordFor(ctx, latest, { kind: 'plugin-wait', state: state.value, intervalSeconds });
      setStatus(ctx, latest, { status: 'waiting' });
      run.schedule(intervalSeconds);
    },
  );
}

export function canResumeWaiting(current?: CurrentRun | null) {
  return current?.type === 'plugin' && !current.done && current.use !== undefined && current.state !== undefined;
}

export function resumePolling(ctx: TaskContext, task: TaskRecord, complete: CompleteRun) {
  pluginRun(ctx, task, complete).schedule(0);
}

function interval({ pollIntervalSeconds: s }: PluginNodeDef) {
  return s !== undefined && Number.isFinite(s) ? Math.max(s, MIN_POLL_INTERVAL_SECONDS) : DEFAULT_POLL_INTERVAL_SECONDS;
}

// Does not hold onto the task queue during external calls. Only rechecks the execution object and latest state
// from the queue when reflecting results.
function pluginRun(ctx: TaskContext, { id, workflow }: TaskRecord, complete: CompleteRun) {
  const abort = new AbortController();
  const live: Live = { kind: 'plugin', abort };
  ctx.live.set(id, live);
  const current = () => (!ctx.signal.aborted && ctx.live.get(id) === live ? ctx.tasks.get(id) : undefined);

  function context(store: PluginContext['store']): PluginContext {
    return {
      signal: abort.signal,
      task: { id, workflow, workspace: ctx.tasks.workspaceDir(id) },
      store,
      async notify(notification) {
        const content = notifyContent(notification);
        const task = current();
        if (!task) return;
        ctx.notify({ kind: 'node', ...content, taskId: id, workflow });
        recordFor(ctx, task, { kind: 'notify', ...content });
      },
      async updateTask(patch) {
        const title = titleUpdate(patch);
        if (!title) return;
        return ctx.lock(id, () => {
          const task = current();
          if (!task || task.title === title) return;
          const previous = task.title;
          task.title = title;
          recordFor(ctx, task, { kind: 'title', title, previous });
          saveTask(ctx, task);
        });
      },
    };
  }

  function failed(task: TaskRecord, error: string) {
    ctx.live.delete(id);
    recordFor(ctx, task, { kind: 'plugin-end', ok: false, error });
    fail(ctx, task, error);
  }

  function succeed(task: TaskRecord, use: string, def: PluginNodeDef, value: unknown) {
    let result: JsonValue | undefined;
    if (def.output) {
      const checked = pluginOutput(def.output, value);
      if (!checked.ok) return failed(task, ctx.text().reason.pluginOutput(use, checked.errors));
      result = checked.value;
    }
    ctx.live.delete(id);
    recordFor(ctx, task, { kind: 'plugin-end', ok: true });
    return complete(ctx, task, result);
  }

  function commit(change: (task: TaskRecord) => unknown) {
    ctx.background(id, () => {
      const task = current();
      if (task) return change(task);
    });
  }

  function invoke(use: string, call: () => unknown, settle: (task: TaskRecord, value: unknown) => unknown) {
    void Promise.resolve()
      .then(call)
      .then(
        (value) => commit((task) => settle(task, value)),
        (error) => commit((task) => failed(task, errorMessage(error) || ctx.text().reason.pluginFailed(use))),
      );
  }

  function schedule(seconds: number) {
    if (abort.signal.aborted || ctx.signal.aborted) return;
    const timer = setTimeout(() => {
      abort.signal.removeEventListener('abort', cancel);
      poll();
    }, seconds * 1000);
    const cancel = () => clearTimeout(timer);
    abort.signal.addEventListener('abort', cancel, { once: true });
  }

  function poll() {
    const snapshot = current()?.current;
    if (!snapshot || snapshot.use === undefined) return;
    const { use, state } = snapshot;
    const reasons = ctx.text().reason;
    const reject = (error: string) => commit((task) => failed(task, error));
    // Reads plugins and profiles again on each poll. When pausing and resuming, only continues from the saved
    // state.
    const found = ctx.pluginNode(use);
    if (!found) return reject(reasons.pluginNodeMissing(use));
    const { def } = found;
    if (!def.poll) return reject(reasons.pluginPollMissing(use));
    const profile = found.profile(snapshot.profile);
    if (!profile.ok) return reject(profile.error);
    const args = defined({ state: state ?? null, profile: profile.profile });
    invoke(
      use,
      () => def.poll!(args, context(found.store())),
      (task, reply) => {
        if (!isObject(reply) || typeof reply.done !== 'boolean') return failed(task, reasons.pluginPollReply(use));
        if (!reply.done) return schedule(interval(def));
        return succeed(task, use, def, reply.result);
      },
    );
  }
  return { context, invoke, failed, succeed, schedule };
}
