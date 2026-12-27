import { jsonFile, writeFileAtomic, assertFolderName, entryNames } from '../files.js';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isObject, type Fields } from '../json.js';
import { SerialQueue } from '../serial.js';
import { appendJsonl, readJsonl } from './jsonl.js';
import { byCreation } from '../order.js';
import type { EventStamp, StoredFile, Upload } from '../records.js';
import { openWorkspaceFile, removeAttachments, saveAttachments } from './workspace-files.js';
import type { JournalStore } from './types.js';

interface Entry<R, Data> {
  record: R;
  dir: string;
  data: Data | undefined;
  dirty: boolean;
  torn: boolean;
  seq?: number;
}

/**
 * Snapshot of tasks and assistant conversations plus event logs. Immediately reflects changes in memory for the
 * same ID and writes them to disk in order.
 */
export abstract class Journal<
  R extends { id: string; createdAt: string },
  Input extends object,
  Data = void,
> implements JournalStore<R, Input> {
  protected readonly entries = new Map<string, Entry<R, Data>>();
  protected readonly writes = new SerialQueue();
  private readonly invalid: string[] = [];

  constructor(
    private readonly label: string,
    private readonly file: string,
    private now = () => new Date(),
  ) {}

  protected abstract dirOf(record: R): string;
  protected abstract readRecord(saved: Record<string, unknown>, id: string, owner?: string): R | undefined;
  protected readData?(dir: string, record: R): Promise<Data>;
  protected abstract folders(): Promise<{ dir: string; owner?: string }[]>;

  get skipped() {
    return [...this.invalid];
  }

  async load() {
    this.entries.clear();
    this.invalid.length = 0;
    for (const { dir: parent, owner } of await this.folders()) {
      for (const id of await entryNames(parent)) {
        const dir = join(parent, id);
        let record: R | undefined;
        try {
          const saved = JSON.parse(await readFile(join(dir, this.file), 'utf8'));
          if (typeof saved?.status === 'string') record = this.readRecord(saved, id, owner);
        } catch {
          // Reports incomplete folders as skipped instead of overwriting them.
        }
        if (!record || this.entries.has(id)) {
          this.invalid.push(owner ? `${owner}/${id}` : id);
          continue;
        }
        this.entries.set(id, { dir, record, data: await this.readData?.(dir, record), dirty: false, torn: false });
      }
    }
    // Guarantees creation order regardless of disk order. Subsequent creations are appended to the end of the Map.
    const ordered = Array.from(this.entries.values()).sort((a, b) => byCreation(a.record, b.record));
    this.entries.clear();
    for (const entry of ordered) this.entries.set(entry.record.id, entry);
  }

  protected require(id: string) {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`${this.label} not found: ${id}`);
    return entry;
  }

  list() {
    return Array.from(this.entries.values(), (e) => structuredClone(e.record));
  }
  get(id: string) {
    return structuredClone(this.entries.get(id)?.record);
  }
  workspaceDir(id: string) {
    return join(this.require(id).dir, 'workspace');
  }
  saveAttachments(id: string, uploads: readonly Upload[]) {
    return saveAttachments(this.workspaceDir(id), uploads);
  }
  removeAttachments(id: string, files: readonly StoredFile[]) {
    return removeAttachments(this.workspaceDir(id), files);
  }
  async openFile(id: string, path: string) {
    return openWorkspaceFile(this.workspaceDir(id), path);
  }

  private async write(entry: Entry<R, Data>) {
    if (!entry.dirty) return;
    entry.dirty = false;
    try {
      // The ID and ownership come from the path itself. Preserves the ID and workflow for nested properties.
      const saved = { ...entry.record, id: undefined, ...('workflow' in entry.record && { workflow: undefined }) };
      await writeFileAtomic(join(entry.dir, this.file), jsonFile(saved));
    } catch (error) {
      entry.dirty = true;
      throw error;
    }
  }

  async create(record: R) {
    return this.createEntry(record);
  }

  protected async createEntry(record: R, initialize?: (dir: string) => Promise<Data>) {
    const { id } = record;
    assertFolderName(`${this.label} ID`, id);
    if (this.entries.has(id)) throw new Error(`${this.label} already exists: ${id}`);
    const dir = this.dirOf(record);
    const entry: Entry<R, Data> = { dir, record: structuredClone(record), data: undefined, dirty: true, torn: false };
    this.entries.set(id, entry);
    try {
      await this.writes.run(id, async () => {
        await mkdir(dirname(dir), { recursive: true });
        await mkdir(dir); // Prevents mixing between existing folders and new records by failing on such overlap.
        try {
          await mkdir(join(dir, 'workspace'));
          entry.data = await initialize?.(dir);
          await this.write(entry);
        } catch (error) {
          // This call created the folder, so an incomplete one must not remain.
          await rm(dir, { recursive: true, force: true }).catch(() => undefined);
          throw error;
        }
      });
    } catch (error) {
      if (this.entries.get(id) === entry) this.entries.delete(id);
      throw error;
    }
  }

  async save(record: R) {
    const entry = this.require(record.id);
    entry.record = structuredClone(record);
    entry.dirty = true;
    return this.writes.run(record.id, () => this.write(entry));
  }

  async appendEvent(id: string, input: Input) {
    const entry = this.require(id);
    const body = structuredClone(input);
    const file = join(entry.dir, 'events.jsonl');
    return this.writes.run(id, async () => {
      // Only reads logs on first addition to recover the last line, assigning a number and writing it to the end.
      if (entry.seq === undefined) {
        const { records, torn } = await readJsonl<EventStamp>(file);
        entry.seq = records.reduce((max, { seq }) => (typeof seq === 'number' && seq > max ? seq : max), 0);
        entry.torn = torn;
      }
      const event = { ...body, seq: entry.seq + 1, at: this.now().toISOString() };
      await appendJsonl(file, entry, event);
      entry.seq = event.seq;
      return event;
    });
  }

  async events(id: string, after = 0) {
    const entry = this.entries.get(id);
    if (!entry) return [];
    await this.writes.wait(id);
    const { records } = await readJsonl<Input & EventStamp & Fields>(join(entry.dir, 'events.jsonl'));
    const events = records.filter((event) => event.seq > after);
    for (const event of events) {
      // Older logs split replies into parts. Display unknown objects verbatim and leave the log untouched.
      const row: Fields = event;
      if (row.kind !== 'text' || !Array.isArray(row.parts)) continue;
      row.text = row.parts
        .map((part: unknown) =>
          isObject(part) && part.type === 'text' && typeof part.text === 'string'
            ? part.text
            : '```json\n' + JSON.stringify(part) + '\n```',
        )
        .join('\n\n');
      delete row.parts;
    }
    return events;
  }

  protected async discard(ids: string[], dir: string) {
    for (const id of ids) this.entries.delete(id);
    await Promise.all(ids.map((id) => this.writes.wait(id)));
    await rm(dir, { recursive: true, force: true });
  }

  flush() {
    return this.writes.flush();
  }
}
