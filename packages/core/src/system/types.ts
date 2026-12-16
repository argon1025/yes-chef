import type { Diagnostic } from '../errors.js';

export interface UpdateInfo {
  current: string;
  latest: string | null;
  available: boolean;
  url: string | null;
  checkedAt: string | null;
}

export interface CliLinkStatus {
  linked: boolean;
  target: string | null;
  manual?: string;
  error?: Diagnostic;
}

export interface SystemApi {
  /** The app version */
  readonly version: string;
  /** Compares the current version against the latest GitHub Release. Returns the last checked value. */
  update(): Promise<UpdateInfo>;
  /** Whether it's connected to allow running `yes-chef` in the terminal */
  cliLink(): Promise<CliLinkStatus>;
  /** Connects. If permissions are insufficient, returns the command that the user can run manually */
  linkCli(): Promise<CliLinkStatus>;
  /** Component catalog used when registering A2UI components in the UI */
  a2uiCatalog(): unknown;
}
