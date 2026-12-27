// The only entry point for CLI and the UI. Path and request method are referenced in http/app.ts.
import type { CoreErrorCode, Issue, Diagnostic } from './engine/contracts.js';
export type * from './engine/contracts.js';

export type ApiErrorCode = CoreErrorCode | 'FORBIDDEN_ORIGIN' | 'INTERNAL';

// The category drives status handling. The reason identifies the original diagnostic.
export interface Failure<Code extends string = ApiErrorCode> extends Omit<Diagnostic, 'code'> {
  code: Code;
  reason: string;
  issues?: Issue[];
}

export interface ApiError {
  error: Failure;
}

export interface Health {
  port: number;
  ok: true;
  name: 'yes-chef';
  version: string;
}

export interface SaveWorkflowRequest {
  strict?: boolean;
  id?: string;
  definition: unknown;
}

export interface MessageRequest {
  run: string;
  text: string;
}

export type ApprovalRequest = { id: string; allow: boolean } | { id: string; answers: string[][] };

export interface DoneRequest {
  result: string;
}
