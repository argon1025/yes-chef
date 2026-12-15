/**
 * Only serializes requests with the same key. Returns failure to the caller and continues processing the next
 * request.
 */
export class SerialQueue {
  private readonly tails = new Map<string, Promise<void>>();

  run<T>(key: string, work: () => T | Promise<T>): Promise<T> {
    const result = this.wait(key).then(work);
    const finish = () => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    };
    const tail = result.then(finish, finish);
    this.tails.set(key, tail);
    return result;
  }

  wait(key: string) {
    return this.tails.get(key) ?? Promise.resolve();
  }

  async flush() {
    while (this.tails.size) await Promise.all(this.tails.values());
  }
}
