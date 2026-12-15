import { vi } from 'vitest';

/** jsdom doesn't have EventSource, so we replace it for testing purposes. */
export class FakeEventSource extends EventTarget {
  static instances: FakeEventSource[] = [];

  /** The most recently created connection. */
  static get last(): FakeEventSource {
    const last = FakeEventSource.instances.at(-1);
    if (!last) throw new Error('No EventSource has been opened.');
    return last;
  }

  readonly url: string;
  readyState = 0;

  constructor(url: string | URL) {
    super();
    this.url = String(url);
    FakeEventSource.instances.push(this);
  }

  close(): void {
    this.readyState = 2;
  }

  get closed(): boolean {
    return this.readyState === 2;
  }

  /** The server receives a connection. */
  open(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }

  /** The server sends a `data:` line. If the content is not a string, it sends it as JSON. */
  send(data: unknown): void {
    this.dispatchEvent(
      new MessageEvent('message', {
        data: typeof data === 'string' ? data : JSON.stringify(data),
      }),
    );
  }

  /** The connection is either closed or not opened. */
  fail(): void {
    this.dispatchEvent(new Event('error'));
  }
}

/** We mock the global EventSource. */
export function stubEventSource(): typeof FakeEventSource {
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  return FakeEventSource;
}
