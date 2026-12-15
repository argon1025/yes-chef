import type { TriggerKind } from './types.js';

/**
 * The UI invokes manual triggers.
 * - Without a list, use the form values from the workflow input schema.
 * - With a list, use the entries selected from the last fetch.
 */
export const manualKind: TriggerKind = {
  on: 'manual',
  accepts: (_trigger, caller) => caller === 'ui',
  resolveInput: (_trigger, input) => input,
};
