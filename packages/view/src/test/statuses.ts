import type { TaskReason, TaskStatus } from '@yes-chef/core/api';
import { STATUS_TONE, REASON_TONE } from '../status';

export const TASK_STATUSES = Object.keys(STATUS_TONE) as TaskStatus[];
export const TASK_REASONS = Object.keys(REASON_TONE) as TaskReason[];
