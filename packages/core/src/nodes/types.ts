import type { Diagnostic } from '../errors.js';

export type ChatNotice = 'done' | 'error' | 'approval' | 'question';
export type StatusNotice = 'question' | 'approval' | 'review' | 'error' | 'undeclared';

/** Only plugin notices supply display text. System notices describe what happened and where. */
export type Notification =
  | { kind: 'update'; version: string; workflow?: never; taskId?: never; chatId?: never }
  | { kind: 'node'; title: string; body: string; workflow: string; taskId?: string; chatId?: never }
  | {
      kind: ChatNotice;
      chatId: string;
      chat: string;
      tool?: string;
      error?: Diagnostic;
      workflow?: never;
      taskId?: never;
    }
  | {
      kind: StatusNotice;
      taskId: string;
      workflow: string;
      workflowName: string;
      task: string;
      node: string;
      tool?: string;
      error?: Diagnostic;
      chatId?: never;
    };

export type OsNotify = (notification: Notification) => void;
