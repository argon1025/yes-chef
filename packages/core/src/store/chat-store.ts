import { join } from 'node:path';
import { Journal } from './journal.js';
import type { ChatEventInput, ChatRecord } from '../records.js';
import type { ChatStore } from './types.js';

class Chats extends Journal<ChatRecord, ChatEventInput> implements ChatStore {
  constructor(
    private root: string,
    now?: () => Date,
  ) {
    super('Conversation', 'chat.json', now);
  }
  protected dirOf({ id }: ChatRecord) {
    return join(this.root, id);
  }
  protected async folders() {
    return [{ dir: this.root }];
  }
  protected readRecord(saved: Record<string, unknown>, id: string) {
    if (typeof saved.agent === 'string') return { ...saved, id } as ChatRecord;
  }
  async remove(id: string) {
    const entry = this.entries.get(id);
    if (entry) await this.discard([id], entry.dir);
  }
}

export function createChatStore({ dir, now }: { dir: string; now?: () => Date }) {
  return new Chats(dir, now);
}
