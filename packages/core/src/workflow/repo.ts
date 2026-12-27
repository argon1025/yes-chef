import { ID_PATTERN } from '@yes-chef/workflow';
import { errorMessage } from '../errors.js';
import { isAbsent, readOptional, entryNames, writeFileAtomic, jsonFile, prepareWorkflowShared } from '../files.js';
import { parseJson } from '../json.js';
import { lstat, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { parseStoredDefinition } from './schema.js';
import type { StoredWorkflow, WorkflowRepo } from './types.js';

const DEFINITION_FILE = 'workflow.json';

function assertId(id: string): void {
  if (!ID_PATTERN.test(id)) {
    throw new Error(
      `Workflow IDs may contain only ASCII letters, digits, underscores and hyphens: ${JSON.stringify(id)}`,
    );
  }
}

function parseStored(id: string, file: string, text: string): StoredWorkflow {
  const parsed = parseJson(text.replace(/^\uFEFF/, ''));
  if ('error' in parsed)
    return { id, definition: null, error: `Invalid JSON in ${DEFINITION_FILE}: ${parsed.error}`, file };
  const { definition, errors } = parseStoredDefinition(parsed.value, 'inspect');
  if (definition) return { id, definition };
  const reasons = errors.map((issue) => issue.message).join(' ');
  return { id, definition: null, error: `Invalid ${DEFINITION_FILE} format. ${reasons}`, file };
}

async function read(dir: string, id: string): Promise<StoredWorkflow | null> {
  const file = path.join(dir, id, DEFINITION_FILE);
  try {
    const text = await readOptional(file, 'ENOTDIR');
    return text === undefined ? null : parseStored(id, file, text);
  } catch (error) {
    return { id, definition: null, error: `Could not read ${DEFINITION_FILE}: ${errorMessage(error)}`, file };
  }
}

// Only new tasks read the editable definition. Running tasks use their own saved plan.
export function createWorkflowRepo(dir: string): WorkflowRepo {
  return {
    async list() {
      const ids = (await entryNames(dir)).filter((name) => ID_PATTERN.test(name));
      const stored = await Promise.all(ids.map((id) => read(dir, id)));
      return stored.filter((workflow) => workflow !== null);
    },

    async get(id) {
      if (!ID_PATTERN.test(id)) return null;
      return read(dir, id);
    },

    async getSource(id) {
      if (!ID_PATTERN.test(id)) return null;
      const folder = path.join(dir, id);
      const file = path.join(folder, DEFINITION_FILE);
      try {
        // Never follow a linked directory or file when returning unvalidated content.
        if (!(await lstat(folder)).isDirectory() || !(await lstat(file)).isFile()) return null;
        return await readFile(file, 'utf8');
      } catch (error) {
        if (isAbsent(error)) return null;
        throw error;
      }
    },

    async revision(id) {
      assertId(id);
      return (await stat(path.join(dir, id, DEFINITION_FILE))).mtimeMs;
    },

    async save(id, definition) {
      assertId(id);
      await prepareWorkflowShared(dir, id);
      await writeFileAtomic(path.join(dir, id, DEFINITION_FILE), jsonFile(definition));
    },

    async remove(id) {
      assertId(id);
      await rm(path.join(dir, id), { recursive: true, force: true });
    },
  };
}
