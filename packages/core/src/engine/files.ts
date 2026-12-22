import { CoreError, diagnostic } from '../errors.js';
import type { WorkspaceFile } from '../records.js';

/** Reading a file never reveals why a path was rejected. */
export async function readable(file: Promise<WorkspaceFile>): Promise<WorkspaceFile> {
  const unavailable = () => new CoreError('NOT_FOUND', diagnostic('FILE_UNAVAILABLE', 'This file is unavailable.'));
  const found = await file.catch(() => {
    throw unavailable();
  });
  return {
    file: found.file,
    open: (range) =>
      found.open(range).catch(() => {
        throw unavailable();
      }),
  };
}
