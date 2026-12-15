// The only entry point for CLI and the UI. Path and request method are referenced in http/app.ts.
import type { EngineErrorCode, Issue } from './engine/contracts.js';
export type * from './engine/contracts.js';

export type ApiErrorCode = EngineErrorCode | 'FORBIDDEN_ORIGIN' | 'INTERNAL';

export interface ApiError {
  error: { code: ApiErrorCode; message: string; issues?: Issue[] };
}

export interface Health {
  port: number;
  ok: true;
  name: 'yes-chef';
  version: string;
}

export interface SaveWorkflowRequest {
  id?: string;
  definition: unknown;
}

export interface MessageRequest {
  text: string;
  display?: string;
}

export type ApprovalRequest = { id: string; allow: boolean } | { id: string; answers: string[][] };

export interface DoneRequest {
  result: string;
}
