import type * as Api from '@yes-chef/core/api';

type ApiRequestErrorCode = Api.ApiErrorCode | 'UNAVAILABLE';
type Failure = Api.Failure<ApiRequestErrorCode> & { status: number };

export class ApiRequestError extends Error {
  readonly code: ApiRequestErrorCode;
  readonly status: number;
  readonly diagnostic: Api.Diagnostic;
  readonly issues: Api.Issue[];

  constructor({ code, reason, message, params, status, issues = [] }: Failure) {
    super(message);
    this.name = 'ApiRequestError';
    this.code = code;
    this.status = status;
    this.diagnostic = { code: reason, message, params };
    this.issues = issues;
  }
}
