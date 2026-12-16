import { nodeCli } from './build-config.generated.js';

export const { RUN_ID_ENV, RUN_KIND_ENV, CHAT_ID_ENV, API_URL_ENV } = nodeCli.scope;

/** Environment variable that overrides the default data directory (.yes-chef under the home directory). */
export const HOME_ENV = 'YES_CHEF_HOME';
/** Identifies the assistant conversation that invoked the CLI. The engine logs saved workflows and profiles in it. */
export const CHAT_HEADER = 'X-Yes-Chef-Chat';
