import { problems } from './problems.js';
import { prompts } from '../prompts/index.js';
import type { ScheduledSelection } from '../triggers/types.js';
import type { CommandAck, ListState } from './contracts.js';
import { CoreError, errorMessage, diagnostic, type Diagnostic } from '../errors.js';
import { defined, parseJson } from '../json.js';
import { notifyContent } from '../nodes/notify.js';
import { pluginOutput } from '../nodes/plugin.js';
import { kindOf } from '../triggers/index.js';
import { inputProblems } from '../triggers/input.js';
import { fixedItems, itemInput, newItems, parseItems, sourceKey } from '../triggers/items.js';
import { validateValue } from '../json-schema.js';
import type * as W from '../workflow/types.js';
import { triggerKey, workflowLock, type WorkflowExecution } from './runtime.js';
import { AgentTurn, reminders, type DeclareCommand } from './turn.js';
import { runNotFound } from './types.js';
import type { EngineDeps, InstalledPlugins } from './ports.js';

interface Load {
  status: 'fetching';
  key: string;
  workflow: string;
  trigger: string;
  from: W.ItemSource;
  scheduled: boolean;
  source: string;
  cancel?: () => void;
}

interface ListProc {
  load: Load;
  turn: AgentTurn;
  items?: W.ListItem[];
}

type Outcome = { items: W.ListItem[] } | { error: Diagnostic };

type ListServices = WorkflowExecution &
  Pick<InstalledPlugins, 'pluginSource'> & {
    lists: Pick<EngineDeps['lists'], 'get' | 'set' | 'prepareWorkspace'>;
    listTasks: EngineDeps['tasks']['list'];
  };
type Schedule = (workflow: string, trigger: string, selection: ScheduledSelection) => Promise<unknown>;

export function createLists(ctx: ListServices, schedule: Schedule) {
  const states = new Map<string, Load | { status: 'error'; error: Diagnostic; source: string }>();
  const procs = new Map<string, ListProc>();
  const current = (load: Load) => !ctx.signal.aborted && states.get(load.key) === load;
  const store = ctx.lists;

  function taken(workflow: string, trigger: string) {
    const ids = new Set<string>();
    for (const task of ctx.listTasks()) {
      if (task.workflow !== workflow || task.trigger.id !== trigger) continue;
      for (const id of task.trigger.selection?.ids ?? []) ids.add(id);
    }
    return ids;
  }

  async function stateOf(workflow: string, trigger: string, from: W.ItemSource): Promise<ListState> {
    const stored = await store.get(workflow, trigger);
    const pending = states.get(triggerKey(workflow, trigger));
    const state = pending?.source === sourceKey(from) ? pending : undefined;
    return {
      status: state?.status ?? 'idle',
      items: 'values' in from ? fixedItems(from.values) : (stored?.items ?? []),
      fetchedAt: stored?.fetchedAt ?? null,
      ...(state?.status === 'error' && { error: state.error }),
      taken: [...taken(workflow, trigger)],
    };
  }

  async function publish({ workflow, trigger }: Load, from: W.ItemSource) {
    const list = await stateOf(workflow, trigger, from);
    ctx.emit({ type: 'list', workflow, trigger, list });
  }

  function itemError(items: W.ListItem[], input: W.WorkflowDefinition['input'], trigger: W.TriggerDefinition) {
    const failures = items.flatMap((item) => {
      try {
        const errors = inputProblems(input, itemInput(trigger, item));
        return errors.length ? [problems.itemInput(item.id, errors)] : [];
      } catch (error) {
        if (!(error instanceof CoreError)) throw error;
        return [error.diagnostic];
      }
    });
    if (failures.length <= 1) return failures[0];
    const detail = failures.map(({ message }) => message).join('\n');
    return diagnostic('ITEMS_INPUT', detail, { failures });
  }

  async function save(load: Load, items: W.ListItem[], trigger: W.TriggerDefinition, definition: W.WorkflowDefinition) {
    const { workflow } = load;
    const previous = await store.get(workflow, trigger.id);
    const scheduled = load.scheduled && kindOf(trigger).accepts(trigger, 'schedule');
    const { source } = load;
    const seen = previous?.seenSource === source ? previous.seen : undefined;
    const selected = !scheduled
      ? []
      : trigger.each === 'all'
        ? items
        : newItems(items, seen, taken(workflow, trigger.id));
    // A single invalid item blocks the batch. Keep the baseline so the next fetch can retry.
    if (definition.taskMode === 'batch' && selected.length) {
      const error = itemError(selected, definition.input, trigger);
      if (error) throw new CoreError('INVALID', error);
    }
    // Only scheduled fetches update `seen`. A manual refresh must not change the baseline Cron uses to find new
    // items.
    await store.set(workflow, trigger.id, {
      ...previous,
      items,
      fetchedAt: ctx.now(),
      ...(scheduled && { seen: items.map((item) => item.id), seenSource: source }),
    });
    return selected;
  }

  // Declaration and delivery must check the same live source, input schema and item bindings.
  async function latestTrigger({ workflow, trigger: id, source }: Load) {
    const read = await ctx.readDefinition(workflow);
    if (!read.ok) return { ok: false as const, error: read.error, from: undefined };
    const trigger = read.definition.triggers.find((t) => t.id === id);
    if (!trigger?.from || sourceKey(trigger.from) !== source) {
      return { ok: false as const, error: problems.listChanged(workflow, id), from: trigger?.from };
    }
    return { ok: true as const, definition: read.definition, trigger, from: trigger.from };
  }

  async function finish(load: Load, outcome: Outcome) {
    const { workflow, trigger, key, source } = load;
    // Discard the response if the source changed or the workflow was deleted while the request was pending.
    const opening = await ctx.lock(workflowLock(workflow), async () => {
      if (!current(load)) return;
      const latest = await latestTrigger(load);
      if (!current(load)) return;
      let items: W.ListItem[] = [];
      let failure: Diagnostic | undefined;
      if (latest.ok) {
        try {
          if ('items' in outcome) items = await save(load, outcome.items, latest.trigger, latest.definition);
          else failure = outcome.error;
        } catch (error) {
          failure = error instanceof CoreError ? error.diagnostic : diagnostic('LIST_FAILED', errorMessage(error));
        }
      }
      if (failure === undefined) states.delete(key);
      else states.set(key, { status: 'error', error: failure, source });
      if (latest.from && !ctx.signal.aborted) await publish(load, latest.from);
      return { items, batch: latest.ok && latest.definition.taskMode === 'batch' };
    });
    // Task creation also uses workflowLock, so it starts after the list is saved.
    if (!opening?.items.length) return;
    const { items, batch } = opening;
    // Keep the same snapshot for all tasks even if another fetch completes in the meantime.
    for (const group of batch ? [items] : items.map((item) => [item])) {
      if (ctx.signal.aborted) return;
      try {
        await schedule(workflow, trigger, { items: group, batch, source });
      } catch (error) {
        const target = batch ? 'the batch' : 'item ' + group[0]!.id;
        ctx.log(`Cron job ${key} could not create a task for ${target}.`, error);
      }
    }
    // If the source changes during task creation, do not overwrite the new screen with the previous list.
    await ctx.lock(workflowLock(workflow), async () => {
      const latest = await latestTrigger(load);
      if (latest.ok && !ctx.signal.aborted) await publish(load, latest.from);
    });
  }

  async function fromPlugin(load: Load, from: W.PluginSource): Promise<Outcome> {
    const found = ctx.pluginSource(from.use);
    if (!found) return { error: problems.pluginSourceMissing(from.use) };
    const params = from.params ?? {};
    const errors = found.def.params ? validateValue(found.def.params, params) : [];
    if (errors.length) return { error: problems.pluginParams(from.use, errors) };
    const profile = found.profile(from.profile);
    if (!profile.ok) return { error: profile.error };
    const controller = new AbortController();
    load.cancel = () => controller.abort();
    const value = await found.def.items(defined({ params: structuredClone(params), profile: profile.profile }), {
      signal: controller.signal,
      async notify(notification) {
        const content = notifyContent(notification);
        if (current(load)) ctx.notify({ kind: 'node', ...content, workflow: load.workflow });
      },
      updateTask: () => Promise.reject(new Error('A data source has no associated task to update.')),
      store: found.store(),
    });
    const json = pluginOutput({}, value);
    if (!json.ok) return { error: problems.pluginItems(from.use, json.errors) };
    const parsed = parseItems(json.value);
    return parsed.ok ? { items: parsed.items } : { error: problems.pluginItems(from.use, parsed.error) };
  }

  async function fromAgent(
    load: Load,
    definition: W.WorkflowDefinition,
    trigger: W.TriggerDefinition,
    source: W.AgentSource['agent'],
  ) {
    const adapter = ctx.agents.get(source.agent);
    if (!adapter) return finish(load, { error: problems.unknownAgent(source.agent) });
    const cwd = await store.prepareWorkspace(load.workflow, load.trigger);
    if (!current(load)) return;
    const run = ctx.newId('run');
    const remind = reminders(prompts.listReminder);
    const turn = new AgentTurn(ctx, `list:${load.key}`, {
      dispose: () => procs.delete(run),
      stop: () => (proc.items ? null : remind()),
      finish(event) {
        if (event.type === 'turn-end' && !event.ok) return finish(load, { error: event.error });
        return finish(
          load,
          proc.items
            ? { items: proc.items }
            : { error: event.type === 'closed' ? problems.processClosed(event.message) : problems.noDeclaration() },
        );
      },
    });
    const proc: ListProc = { turn, load };
    procs.set(run, proc);
    load.cancel = () => turn.close(true);
    const error = turn.start(adapter, () => ({
      run,
      runKind: 'list',
      cwd,
      systemPrompt: prompts.listSystem,
      denyMessage: prompts.listToolDenied,
      model: source.model,
      permissionMode: source.permission,
    }));
    if (error !== undefined) return finish(load, { error });
    const { input, inputs } = trigger;
    turn.send(
      prompts.listStart({
        workflow: definition.name,
        inputSchema: definition.input,
        prompt: source.prompt,
        ...((input !== undefined || inputs !== undefined) && { links: defined({ input, inputs }) }),
      }),
    );
  }

  // The caller aggregates duplicate requests within workflowLock, and the returned function executes after
  // releasing the lock.
  function prepare(workflow: string, definition: W.WorkflowDefinition, trigger: W.TriggerDefinition, scheduled = true) {
    if (!trigger.from || ctx.signal.aborted) return;
    const key = triggerKey(workflow, trigger.id);
    const source = sourceKey(trigger.from);
    const prev = states.get(key);
    if (prev?.status === 'fetching') {
      if (prev.source === source) {
        prev.scheduled ||= scheduled;
        return;
      }
      prev.cancel?.();
    }
    const load: Load = {
      status: 'fetching',
      key,
      source,
      workflow,
      trigger: trigger.id,
      from: trigger.from,
      scheduled,
    };
    states.set(key, load);
    return () => begin(load, definition, trigger);
  }

  async function begin(load: Load, definition: W.WorkflowDefinition, trigger: W.TriggerDefinition) {
    if (!current(load)) return;
    const { from, key } = load;
    const lock = `list:${key}`;
    if ('values' in from) return ctx.lock(lock, () => finish(load, { items: fixedItems(from.values) }));
    await publish(load, from);
    ctx.background(lock, async () => {
      if (!current(load)) return;
      if ('use' in from) {
        // Queue only result processing so waiting for the plugin does not block idle().
        const end = (outcome: Outcome) => ctx.background(lock, () => finish(load, outcome));
        void fromPlugin(load, from).then(end, (error: unknown) =>
          end({ error: problems.pluginFailed(from.use, errorMessage(error)) }),
        );
        return;
      }
      try {
        await fromAgent(load, definition, trigger, from.agent);
      } catch (error) {
        await finish(load, { error: diagnostic('LIST_FAILED', errorMessage(error)) });
      }
    });
  }

  async function list(workflow: string, id: string, refresh = false) {
    const read = async () => {
      const definition = await ctx.requireDefinition(workflow);
      const trigger = definition.triggers.find((t) => t.id === id);
      if (!trigger?.from)
        throw new CoreError(
          'NOT_FOUND',
          diagnostic('LIST_NOT_FOUND', `No list trigger found at ${workflow}/${id}.`, { workflow, trigger: id }),
        );
      return { from: trigger.from, start: refresh ? prepare(workflow, definition, trigger, false) : undefined };
    };
    const { from, start } = await (refresh ? ctx.lock(workflowLock(workflow), read) : read());
    await start?.();
    return stateOf(workflow, id, from);
  }

  return {
    get: list,
    refresh: (workflow: string, id: string) => list(workflow, id, true),
    prepare,
    owns: (run: string) => procs.has(run),

    async declare(run: string, command: DeclareCommand): Promise<CommandAck> {
      const proc = procs.get(run);
      if (!proc?.turn.active) throw runNotFound(run);
      if (command.state === 'ask') throw new CoreError('INVALID', diagnostic('LIST_ASK', prompts.listAsk));
      const json = parseJson(command.raw);
      if ('error' in json) throw new CoreError('INVALID', problems.notJson(json.error));
      const parsed = parseItems(json.value);
      if (!parsed.ok) throw new CoreError('INVALID', parsed.error);
      const latest = await latestTrigger(proc.load);
      if (!proc.turn.active || !current(proc.load)) throw runNotFound(run);
      if (!latest.ok) throw new CoreError('INVALID', latest.error);
      const error = itemError(parsed.items, latest.definition.input, latest.trigger);
      if (error) throw new CoreError('INVALID', error);
      proc.items = parsed.items;
      return { ok: true };
    },

    fetchingPlugin(id: string) {
      return [...states.values()].some(
        (s) => s.status === 'fetching' && 'use' in s.from && s.from.use.startsWith(id + '/'),
      );
    },
    fetchingByAgent(workflow: string) {
      return [...states.values()].some((s) => s.status === 'fetching' && s.workflow === workflow && 'agent' in s.from);
    },

    forget(workflow: string) {
      for (const [key, state] of states) {
        if (!key.startsWith(`${workflow}/`)) continue;
        states.delete(key);
        if (state.status === 'fetching') state.cancel?.();
      }
    },

    stop() {
      for (const state of states.values()) if (state.status === 'fetching') state.cancel?.();
    },
  };
}
