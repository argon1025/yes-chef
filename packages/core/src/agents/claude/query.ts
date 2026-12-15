import type { Options, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => Query;

// Consumers use a single SDK. Messages arriving after read cessation or session closure are not received.
export class InputQueue<T> implements AsyncIterable<T> {
  private writer?: ReadableStreamDefaultController<T>;
  private readonly stream = new ReadableStream<T>({
    start: (writer) => {
      this.writer = writer;
    },
    cancel: () => {
      this.writer = undefined;
    },
  });

  push(item: T) {
    this.writer?.enqueue(item);
  }
  close() {
    this.writer?.close();
    this.writer = undefined;
  }
  [Symbol.asyncIterator]() {
    return this.stream[Symbol.asyncIterator]();
  }
}
