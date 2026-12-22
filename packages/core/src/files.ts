import { chmod, readFile, readdir, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

let counter = 0;

export async function writeFileAtomic(file: string, text: string, mode?: number): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  // Even when writing to the same file simultaneously, it uses different names to avoid interfering with each
  // other's temporary files.
  const temporary = `${file}.${process.pid}-${counter++}.tmp`;
  try {
    await writeFile(temporary, text, { mode });
    // Profiles are restricted to 0600 from the moment of creation, and only restore permissions excluding those
    // set by umask.
    if (mode !== undefined) await chmod(temporary, mode).catch(() => undefined);
    await rename(temporary, file);
  } catch (error) {
    // Even if temporary files cannot be deleted, it still notifies of the initial error.
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

// IDs double as folder names, so they must not point to another directory.
function isFolderName(id: string): boolean {
  return id !== '' && id !== '.' && id !== '..' && !/[\\/]/.test(id);
}

export function assertFolderName(what: string, id: string): void {
  if (!isFolderName(id)) {
    throw new Error(`Invalid ${what}: ${JSON.stringify(id)}`);
  }
}

// Runs when a workflow is saved, and again when a node uses `$workflow.shared` in case the folder is missing.
export async function prepareWorkflowShared(workflowsDir: string, workflow: string) {
  assertFolderName('workflow ID', workflow);
  const dir = join(workflowsDir, workflow, 'shared');
  await mkdir(dir, { recursive: true });
  return dir;
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code;

export const isErrorCode = (error: unknown, code: string) => codeOf(error) === code;

export function isAbsent(error: unknown) {
  return codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR';
}

// When iterating through a folder, files that have been deleted are skipped. Additionally, errors to be ignored
// are determined at the reading location.
export async function readOptional(file: string, ...ignore: string[]) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    const code = codeOf(error);
    if (code === 'ENOENT' || (code && ignore.includes(code))) return;
    throw error;
  }
}

// First, secure the name. The original file stored at the same millisecond is not overwritten.
export async function archiveBroken(file: string, now: Date) {
  const base = `${file}.broken-${now.toISOString().replace(/[:.]/g, '-')}`;
  for (let i = 0; ; i++) {
    const target = i ? `${base}-${i}` : base;
    try {
      await writeFile(target, '', { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (codeOf(error) === 'EEXIST') continue;
      throw error;
    }
    try {
      await rename(file, target);
      return target;
    } catch (error) {
      await rm(target, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}

export const jsonFile = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

export async function entryNames(dir: string): Promise<string[]> {
  try {
    const names = await readdir(dir);
    return names.filter((name) => !name.startsWith('.') && isFolderName(name)).sort();
  } catch (error) {
    if (isAbsent(error)) return [];
    throw error;
  }
}
