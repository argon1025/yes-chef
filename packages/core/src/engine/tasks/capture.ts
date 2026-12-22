import { join } from 'node:path';
import { fileValues, joinPointer } from '@yes-chef/workflow';
import { diagnostic, type Diagnostic } from '../../errors.js';
import { isObject, type JsonValue, type JsonSchema } from '../../json.js';
import type { CurrentRun, ResultFile, StoredFile } from '../../records.js';
import type { OutputStage } from '../../store/types.js';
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

/**
 * A producer can save a file anywhere: the workspace, the shared folder or an external path. The original stays there.
 * The result refers to a copy in `output/{run ID}-{round}/`, which every reader uses.
 */
export async function captureOutput(
  ctx: TaskContext,
  task: string,
  { run, round }: Pick<CurrentRun, 'run' | 'round'>,
  schema: JsonSchema,
  result: JsonValue,
): Promise<Capture> {
  const found = [...fileValues(schema, result)];
  if (!found.length) return { ok: true, result };
  const byPath = new Map<string, StoredFile>();
  const values = new Map<string, JsonValue>();
  const files: ResultFile[] = [];
  let location = '';
  let stage: OutputStage | undefined;
  try {
    location = found[0]!.path + '/path';
    stage = await ctx.tasks.stageOutput(task, `${run}-${round?.number ?? 1}`);
    for (const { path: pointer, value } of found) {
      location = pointer + '/path';
      if (!isObject(value) || typeof value.path !== 'string' || Object.hasOwn(value, 'id'))
        throw new Error('Invalid file');
      const source = value.path;
      const file = byPath.get(source) ?? (await stage.add(source));
      byPath.set(source, file);
      const id = ctx.newId('file');
      const name = typeof value.name === 'string' && value.name.trim() ? value.name : file.filename;
      files.push({ ...file, id, name, pointer });
      values.set(pointer, { id, name, path: join(ctx.tasks.workspaceDir(task), file.path) });
    }
    await stage.commit();
  } catch {
    await stage?.discard();
    return {
      ok: false,
      error: diagnostic('OUTPUT_FILE', 'Provide the path of a readable file at ' + location + '.', { location }),
    };
  }
  return { ok: true, result: replace(result, values), files };
}
