import type * as Api from '@yes-chef/core/api';
type ApiRequestErrorCode = Api.ApiErrorCode | 'UNAVAILABLE';

export class ApiRequestError extends Error {
  readonly code: ApiRequestErrorCode;
  readonly status: number;
  readonly issues: Api.Issue[];

  constructor(init: { code: ApiRequestErrorCode; message: string; status: number; issues?: Api.Issue[] }) {
    super(init.message);
    this.name = 'ApiRequestError';
    this.code = init.code;
    this.status = init.status;
    this.issues = init.issues ?? [];
  }
}
