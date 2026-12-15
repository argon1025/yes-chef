import { expect, it } from 'vitest';
import { SerialQueue } from './serial.js';

it('waits for the next handler of the same key without delay even if the prior task fails', async () => {
  const queue = new SerialQueue();
  const gate = Promise.withResolvers<void>();
  const order: string[] = [];
  const first = queue.run('a', () => gate.promise);
  const second = queue.run('a', () => order.push('a'));
  await queue.run('b', () => order.push('b'));
  expect(order).toEqual(['b']);
  gate.reject(new Error('Failed'));
  await expect(first).rejects.toThrow('Failed');
  await expect(second).resolves.toBe(2);
  expect(order).toEqual(['b', 'a']);
});

it('waits for completion of added tasks and subsequent tasks during flush', async () => {
  const queue = new SerialQueue();
  const order: string[] = [];
  void queue.run('a', () => {
    order.push('first');
    void queue.run('a', () => order.push('next'));
    void queue.run('b', () => order.push('other'));
  });
  await queue.flush();
  expect(order).toEqual(['first', 'other', 'next']);
});
