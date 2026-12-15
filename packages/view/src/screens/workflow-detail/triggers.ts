import type { PluginIndex } from '../../plugins/model';
/** How the workflow details name and invoke triggers. */
import type { TriggerDefinition } from '@yes-chef/core/api';
import type { Translate } from '../../i18n';

/**
 * How to invoke from screen: Direct triggers without a list use an input field (`manual`). Triggers with a list allow
 * selection for execution. Cron triggers with a list can also be selected. Cron triggers without a list and CLI calls
 * are null.
 */
export function invocation(trigger: TriggerDefinition): 'manual' | 'list' | null {
  if (trigger.on === 'cli') return null;
  if (trigger.from !== undefined) return 'list';
  return trigger.on === 'manual' ? 'manual' : null;
}

/**
 * Displays the trigger invoked from the screen, and the trigger that can be invoked (Cron, CLI call), maintaining
 * the definition order. Cron triggers with a list appear on both sides: they provide periodic information and can
 * also be selected.
 */
export function splitTriggers(triggers: readonly TriggerDefinition[]): {
  invocable: TriggerDefinition[];
  info: TriggerDefinition[];
} {
  return {
    invocable: triggers.filter((trigger) => invocation(trigger) !== null),
    info: triggers.filter((trigger) => trigger.on !== 'manual'),
  };
}

type NamedTrigger = Pick<TriggerDefinition, 'name' | 'from'>;

/** Only when a display name is missing, use the icon and translated name from the list source. */
export function triggerSource({ name, from }: NamedTrigger, plugins?: PluginIndex) {
  return !name?.trim() && from && 'use' in from ? plugins?.source(from.use) : null;
}

export function triggerName(trigger: NamedTrigger, plugins?: PluginIndex) {
  return trigger.name?.trim() || triggerSource(trigger, plugins)?.source.title || null;
}

export function triggerTitle(t: Translate, trigger: TriggerDefinition, plugins?: PluginIndex): string {
  const kind = t(`triggerType.${invocation(trigger) ?? trigger.on}`);
  const name = triggerName(trigger, plugins);
  return name ? `${kind} · ${name}` : kind;
}

/** The command that starts a task through a CLI trigger. Workflow IDs contain no characters that need quoting. */
export function cliCommand(workflowId: string): string {
  return `yes-chef trigger ${workflowId}`;
}
