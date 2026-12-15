import { isAbsent } from '../files.js';
import { errorMessage } from '../errors.js';
/**
 * The plugin's entry point (icon) is placed inside a file within the plugin's code folder. The user's plugin is
 * located at `{data folder}/plugins/{plugin ID}/package/`. Since icons are served via HTTP, the plugin must not read
 * files outside the code folder, including the plugin's settings profile within the same plugin folder. Path
 * components like `..` and absolute paths are blocked by character escaping, and symbolic links are prevented by
 * resolving to the actual path (realpath).
 */
import type { PluginIcon } from './types.js';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

/** Icon formats the UI can show in an `<img>`. */
const iconTypes = new Map<string, PluginIcon['type']>([
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
]);
const iconType = (file: string) => iconTypes.get(path.extname(file).toLowerCase());

type Resolved = { file: string } | { error: string };

/**
 * Check if `file` exists inside `dir`. On Windows, if the drives differ, `path.relative` returns an absolute
 * path. Names starting with `..foo` indicate the file is inside the directory.
 */
function isInside(dir: string, file: string): boolean {
  const relative = path.relative(dir, file);
  return relative !== '' && relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative);
}

/**
 * Returns an absolute path if the file is within the code folder. otherwise, returns a relative path. Returns
 * paths without resolving links.
 */
export async function resolveInside(dir: string, relative: unknown): Promise<Resolved> {
  if (typeof relative !== 'string' || relative === '') {
    return { error: `Expected a nonempty path string, received ${JSON.stringify(relative)}.` };
  }
  const outside = { error: `Path points outside the code directory: ${relative}` };
  const file = path.resolve(dir, relative);
  if (path.isAbsolute(relative) || !isInside(path.resolve(dir), file)) {
    return outside;
  }
  let real: string;
  try {
    real = await realpath(file);
  } catch (error) {
    if (isAbsent(error)) return { error: `File not found: ${relative}` };
    return { error: `Could not read ${relative} (${errorMessage(error)})` };
  }
  try {
    if (!isInside(await realpath(dir), real)) return outside;
    if (!(await stat(real)).isFile()) {
      return { error: `Not a file: ${relative}` };
    }
  } catch (error) {
    return { error: `Could not read ${relative} (${errorMessage(error)})` };
  }
  return { file };
}

/**
 * Returns an absolute path if the file is an SVG or PNG within the code folder. otherwise, returns a relative
 * path.
 */
export async function resolveIcon(dir: string, relative: unknown): Promise<Resolved> {
  if (typeof relative === 'string' && relative !== '' && !iconType(relative)) {
    return { error: `Icons must be .svg or .png files: ${relative}` };
  }
  return resolveInside(dir, relative);
}

// Does not send an icon if the file is deleted after loading or if it points to a link outside the code folder.
export async function readIcon(dir: string, file: string | null): Promise<PluginIcon | null> {
  if (!file) return null;
  const type = iconType(file);
  if (!type) return null;
  try {
    const [root, real] = await Promise.all([realpath(dir), realpath(file)]);
    if (!isInside(root, real)) return null;
    return { type, bytes: new Uint8Array(await readFile(real)) };
  } catch {
    return null;
  }
}
