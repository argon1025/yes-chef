import { readOptional } from '../files.js';
import { appendFile } from 'node:fs/promises';

export interface JsonlTail {
  /** Whether it ended without a newline. If it crashes during addition, it leaves it like this. */
  torn: boolean;
}

export async function readJsonl<T>(file: string): Promise<{ records: T[] } & JsonlTail> {
  const text = (await readOptional(file)) ?? '';
  const records: T[] = [];
  for (const line of text.split('\n')) {
    try {
      const record: unknown = JSON.parse(line);
      if (typeof record === 'object' && record !== null) {
        records.push(record as T);
      }
    } catch {
      // Empty lines or lines cut off mid-write.
    }
  }
  return { records, torn: text !== '' && !text.endsWith('\n') };
}

export async function appendJsonl(file: string, tail: JsonlTail, record: unknown): Promise<void> {
  const lead = tail.torn ? '\n' : '';
  // On failure, we don't know how much was written, so we treat it as truncated until all writing is complete.
  tail.torn = true;
  await appendFile(file, `${lead}${JSON.stringify(record)}\n`);
  tail.torn = false;
}
