import { isObject } from '../json.js';
export function notifyContent(value: unknown): { title: string; body: string } {
  if (!isObject(value)) {
    throw new TypeError('Pass a notification as a { title, body } object.');
  }
  const { title, body } = value;
  if (typeof title !== 'string') {
    throw new TypeError('Notification title must be a string.');
  }
  if (body !== undefined && typeof body !== 'string') {
    throw new TypeError('Notification body must be a string.');
  }
  return { title, body: body ?? '' };
}
