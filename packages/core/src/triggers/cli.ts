import type { TriggerKind } from './types.js';

/**
 * CLI call: `yes-chef trigger` passes on the input it reads from standard input. Only workflows with a CLI trigger
 * can be started this way, and a CLI trigger has no list. Integrations such as Telegram do not use this path. They
 * provide a data source that Cron checks.
 */
export const cliKind: TriggerKind = {
  on: 'cli',
  accepts: (_trigger, caller) => caller === 'cli',
  resolveInput: (_trigger, input) => input,
};
