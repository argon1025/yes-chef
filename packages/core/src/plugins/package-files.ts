import { CoreError, diagnostic } from '../errors.js';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isAbsent } from '../files.js';
import type { MarketPackage } from './types.js';

const originFile = '.yes-chef-market';
const backupName = '.yes-chef-previous';

export async function origin(dir: string) {
  const id = await readFile(join(dir, originFile), 'utf8').catch(() => '');
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) ? id : undefined;
}

async function info(file: string) {
  try {
    return await lstat(file);
  } catch (error) {
    if (!isAbsent(error)) throw error;
  }
}

// If the app exits immediately after the first rename during a version update, it rolls back to the previous
// version.
export async function recoverPackage(root: string) {
  const backup = join(root, backupName);
  if (!(await info(backup))?.isDirectory() || !(await origin(backup)) || (await lstat(root)).isSymbolicLink()) return;
  const code = join(root, 'package');
  if (!(await info(code))) await rename(backup, code);
  else if ((await origin(code)) === (await origin(backup))) await rm(backup, { recursive: true });
}

// The profile and store.json files are left untouched. They are only renamed after all validations are completed,
// within the same volume.
export async function changePackage<T>(
  root: string,
  owner: string | undefined,
  pack: MarketPackage | null,
  prepare: (dir: string) => Promise<T>,
) {
  await mkdir(root, { recursive: true });
  const code = join(root, 'package');
  const backup = join(root, backupName);
  const current = await info(code);
  if (
    (await lstat(root)).isSymbolicLink() ||
    (await info(backup)) ||
    (owner ? !current?.isDirectory() || (await origin(code)) !== owner : current || !pack)
  ) {
    throw new CoreError(
      'CONFLICT',
      diagnostic('PLUGIN_INSTALL_CHANGED', 'The plugin folder has changed. Reload plugins and check again.'),
    );
  }
  const temp = await mkdtemp(join(root, '.yes-chef-'));
  try {
    if (!pack) {
      await rename(code, join(temp, 'removed'));
      return null;
    }
    for (const [name, bytes] of pack.files) await writeFile(join(temp, name), bytes);
    await writeFile(join(temp, originFile), pack.market);
    const prepared = await prepare(temp);
    if (current) await rename(code, backup);
    try {
      await rename(temp, code);
    } catch (error) {
      if (current) await rename(backup, code);
      throw error;
    }
    if (current) await rm(backup, { recursive: true }).catch(() => undefined);
    return prepared;
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
  }
}
