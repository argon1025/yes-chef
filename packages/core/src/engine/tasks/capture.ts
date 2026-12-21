import { fileValues, joinPointer } from '@yes-chef/workflow';
import { diagnostic, type Diagnostic } from '../../errors.js';
import { isObject, type JsonValue, type JsonSchema } from '../../json.js';
import type { ResultFile, StoredFile } from '../../records.js';
import type { TaskContext } from './state.js';

type Capture = { ok: true; result: JsonValue; files?: ResultFile[] } | { ok: false; error: Diagnostic };

function replace(value: JsonValue, saved: Map<string, JsonValue>, path = ''): JsonValue {
  const mapped = saved.get(path);
  if (mapped !== undefined) return mapped;
  if (Array.isArray(value)) return value.map((entry, i) => replace(entry, saved, joinPointer(path, i)));
  if (isObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, replace(item as JsonValue, saved, joinPointer(path, key))]),
    );
  return value;
}

/** A producer returns paths. Each occurrence gets its own immutable file ID and pointer in the published value. */
export async function captureOutput(
  ctx: TaskContext,
  task: string,
  schema: JsonSchema,
  result: JsonValue,
): Promise<Capture> {
  const byPath = new Map<string, StoredFile>();
  const values = new Map<string, JsonValue>();
  const files: ResultFile[] = [];
  for (const { path: pointer, value } of fileValues(schema, result)) {
    try {
      if (!isObject(value) || typeof value.path !== 'string' || Object.hasOwn(value, 'id'))
        throw new Error('Invalid file');
      const source = value.path;
      const file = byPath.get(source) ?? (await ctx.tasks.saveFile(task, source));
      byPath.set(source, file);
      const id = ctx.newId('file');
      const name = typeof value.name === 'string' && value.name.trim() ? value.name : file.filename;
      files.push({ ...file, id, name, pointer });
      values.set(pointer, { id, name, path: ['.results', file.digest, file.filename].join('/') });
    } catch {
      const location = pointer + '/path';
      return {
        ok: false,
        error: diagnostic('OUTPUT_FILE', 'Provide a readable file inside the task workspace at ' + location + '.', {
          location,
        }),
      };
    }
  }
  return files.length ? { ok: true, result: replace(result, values), files } : { ok: true, result };
}
