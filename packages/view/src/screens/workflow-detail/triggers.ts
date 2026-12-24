import type { TriggerDefinition, WorkflowDefinition } from '@yes-chef/core/api';
import type { Translate } from '../../i18n';
import type { PluginIndex } from '../../plugins/model';
import { triggerNodes } from '../../workflow';

/** A user-supplied name takes precedence over the translated source title. */
export function triggerName({ name, from }: Pick<TriggerDefinition, 'name' | 'from'>, plugins?: PluginIndex) {
  return name?.trim() || (from && 'use' in from && plugins?.source(from.use)?.source.title) || null;
}

/** Use the same title on the graph, in the launch menu and in the dialog. Only number ambiguous names. */
export function triggerEntries(definition: WorkflowDefinition, plugins: PluginIndex, t: Translate) {
  const entries = triggerNodes(definition).map(({ id, trigger }) => {
    const kind = t(`triggerType.${trigger.on}`);
    const name = triggerName(trigger, plugins);
    return { id, trigger, kind, name };
  });
  return entries.map((entry) => {
    const { name, kind, trigger } = entry;
    const siblings = entries.filter((other) => other.trigger.on === trigger.on && other.name === name);
    const primary = name || kind;
    const label = siblings.length > 1 ? `${primary} ${siblings.indexOf(entry) + 1}` : primary;
    const description = name ? kind : undefined;
    const title = description ? `${label} · ${description}` : label;
    return { id: entry.id, trigger, label, description, title };
  });
}

export type TriggerEntry = ReturnType<typeof triggerEntries>[number];
