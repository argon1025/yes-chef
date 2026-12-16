export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface Diagnostic {
  /** Stable identifier for consumers. The diagnostic remains readable without a translation catalog. */
  code: string;
  message: string;
  params?: Record<string, string | number | (string | number)[] | Diagnostic | Diagnostic[]>;
}

export function diagnostic(code: string, message: string, params?: Diagnostic['params']): Diagnostic {
  return params ? { code, message, params } : { code, message };
}

export function messages(issues: readonly Diagnostic[]) {
  return issues.map((issue) => issue.message).join('; ');
}

export type CoreErrorCode = 'NOT_FOUND' | 'INVALID' | 'CONFLICT' | 'FORBIDDEN' | 'FAILED';

/** Expected failures carry a diagnostic all the way to the API or an execution record. */
export class CoreError extends Error {
  constructor(
    readonly code: CoreErrorCode,
    readonly diagnostic: Diagnostic,
    readonly issues?: Diagnostic[],
  ) {
    super([diagnostic.message, ...(issues ?? []).map((issue) => issue.message)].join('\n'));
    this.name = 'CoreError';
  }
}
