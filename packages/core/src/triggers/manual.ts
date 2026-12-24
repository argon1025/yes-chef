import type { TriggerKind } from './types.js';

/** Direct input uses the workflow form. List selection resolves IDs from this trigger's latest fetch. */
export const manualKind: TriggerKind = { on: 'manual', caller: 'ui', resolveInput: (_trigger, input) => input };

export const listKind: TriggerKind = { on: 'list', caller: 'ui', resolveInput: () => undefined };
