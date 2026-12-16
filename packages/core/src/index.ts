/**
 * Used by the workflow engine starter (desktop, development `main.ts`). The UI and CLI only use types from
 * `./api`.
 */
export { startCore, createBuiltinAdapters, type CoreOptions, type RunningCore } from './core.js';
export type { Notification, OsNotify } from './nodes/types.js';
export { plainSecretBox } from './profiles/secret-box.js';
export type { SecretBox } from './profiles/types.js';
export { needsQuitConfirmation } from './records.js';

export type * from './agents/adapter.js';
export { AgentUnavailableError } from './agents/adapter.js';
