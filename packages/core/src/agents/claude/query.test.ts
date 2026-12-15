import { expect, it } from 'vitest';
import { InputQueue } from './query.js';

it('reads inputs in order before session closure and ignores inputs after closure', async () => {
  const q = new InputQueue<number>();
  q.push(1);
  const reader = q[Symbol.asyncIterator]();
  expect((await reader.next()).value).toBe(1);
  const pending = reader.next();
  q.push(2);
  q.push(3);
  q.close();
  q.close();
  q.push(4);
  expect((await pending).value).toBe(2);
  expect((await reader.next()).value).toBe(3);
  expect((await reader.next()).done).toBe(true);
});
it('completes subscription termination without exceptions for input or end events', async () => {
  const q = new InputQueue<number>();
  q.push(1);
  for await (const n of q) {
    expect(n).toBe(1);
    break;
  }
  q.push(2);
  q.close();
});
