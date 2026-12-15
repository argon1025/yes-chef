/**
 * Match the constants in `packages/core/src/config/types.ts`. The CLI can only import types from Core.
 */

/** Environment variable that overrides the default data directory (.yes-chef under the home directory). */
export const HOME_ENV = 'YES_CHEF_HOME';
/** The engine passes the node run ID to the child process. */
export const RUN_ID_ENV = 'YES_CHEF_RUN_ID';
/** The engine passes the API URL to the child process. */
export const API_URL_ENV = 'YES_CHEF_API_URL';
/** The engine passes the assistant conversation ID to the CLI. Send it in `CHAT_HEADER` on every request. */
export const CHAT_ID_ENV = 'YES_CHEF_CHAT_ID';
/** Identifies the assistant conversation that invoked the CLI. The engine logs saved workflows and profiles in it. */
export const CHAT_HEADER = 'X-Yes-Chef-Chat';
