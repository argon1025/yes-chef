/**
 * The concurrency limit for agent nodes. When the limit is reached, the system does not reject requests but queues
 * them, processing them in order once a slot becomes available. The limit can be changed in settings, so it is
 * rechecked each time a decision is made.
 */
export class Semaphore {
  #used = 0;
  readonly #waiters = new Set<() => void>();
  constructor(private readonly limit: () => number) {}

  get used(): number {
    return this.#used;
  }

  tryAcquire(): boolean {
    if (this.#waiters.size > 0 || this.#used >= this.limit()) return false;
    this.#used += 1;
    return true;
  }

  wait(grant: () => void): () => void {
    const next = () => grant();
    this.#waiters.add(next);
    return () => this.#waiters.delete(next);
  }

  release(): void {
    this.#used = Math.max(0, this.#used - 1);
    this.wake();
  }

  wake(): void {
    for (const grant of this.#waiters) {
      if (this.#used >= this.limit()) break;
      this.#waiters.delete(grant);
      this.#used++;
      grant();
    }
  }
}
