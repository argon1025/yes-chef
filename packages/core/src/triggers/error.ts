import type { TriggerErrorCode } from './types.js';

/**
 * Throws an error when the trigger type refuses to be called. The workflow engine converts it to a `EngineError`
 * and returns it to the caller.
 */
export class TriggerError extends Error {
  constructor(
    readonly code: TriggerErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'TriggerError';
  }
}
