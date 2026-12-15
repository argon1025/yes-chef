export interface Notification {
  kind: 'question' | 'approval' | 'review' | 'error' | 'undeclared' | 'node' | 'done';
  title: string;
  body: string;
  taskId?: string;
  workflow?: string;
  chatId?: string;
}

export type OsNotify = (notification: Notification) => void;

export interface ConditionErrors {
  conditionMissing(side: 'left' | 'right'): string;
  conditionContains(op: 'contains' | 'not-contains', value: string): string;
  conditionNumber(side: 'left' | 'right', value: string): string;
}
