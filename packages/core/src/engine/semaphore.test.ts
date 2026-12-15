import { describe, expect, it } from 'vitest';
import { Semaphore } from './semaphore.js';

describe('Semaphore', () => {
  it('grants slots immediately up to the limit', () => {
    const slots = new Semaphore(() => 2);
    expect(slots.tryAcquire()).toBe(true);
    expect(slots.tryAcquire()).toBe(true);
    expect(slots.tryAcquire()).toBe(false);
    expect(slots.used).toBe(2);
  });

  it('grants released slots in FIFO order', () => {
    const slots = new Semaphore(() => 1);
    const granted: string[] = [];
    slots.tryAcquire();
    slots.wait(() => granted.push('a'));
    slots.wait(() => granted.push('b'));

    slots.release();
    expect(granted).toEqual(['a']);
    slots.release();
    expect(granted).toEqual(['a', 'b']);
    expect(slots.used).toBe(1);
  });

  it('prevents new arrivals from jumping the queue', () => {
    let limit = 1;
    const slots = new Semaphore(() => limit);
    slots.tryAcquire();
    const granted: string[] = [];
    slots.wait(() => granted.push('a'));
    limit = 3;
    // Queued requests retain priority even before wake() runs after a limit increase.
    expect(slots.tryAcquire()).toBe(false);
    slots.wake();
    expect(granted).toEqual(['a']);
    expect(slots.tryAcquire()).toBe(true);
  });

  it('reads the current limit on every check', () => {
    let limit = 1;
    const slots = new Semaphore(() => limit);
    const granted: string[] = [];
    slots.tryAcquire();
    slots.wait(() => granted.push('a'));
    slots.wait(() => granted.push('b'));
    slots.wait(() => granted.push('c'));

    limit = 3;
    slots.wake();
    expect(granted).toEqual(['a', 'b']);
    expect(slots.used).toBe(3);
  });

  it('lets active runs finish when the limit drops and reduces capacity as slots are released', () => {
    let limit = 2;
    const slots = new Semaphore(() => limit);
    const granted: string[] = [];
    slots.tryAcquire();
    slots.tryAcquire();
    slots.wait(() => granted.push('a'));
    limit = 1;
    slots.release();
    expect(granted).toEqual([]);
    slots.release();
    expect(granted).toEqual(['a']);
  });

  it('does not grant slots to cancelled waiters', () => {
    const slots = new Semaphore(() => 1);
    const granted: string[] = [];
    slots.tryAcquire();
    const leave = slots.wait(() => granted.push('a'));
    slots.wait(() => granted.push('b'));
    leave();
    slots.release();
    expect(granted).toEqual(['b']);
  });
});
