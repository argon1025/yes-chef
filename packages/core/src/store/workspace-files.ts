import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, open, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { isErrorCode } from '../files.js';
import type { StoredFile, Upload, WorkspaceFile } from '../records.js';
import type { OutputStage } from './types.js';

/**
 * Files that belong to a task or a conversation live in its workspace, so deleting the owner deletes them.
 * - `attachments/` holds files the user sent.
 * - `output/{run ID}-{round}/` holds a copy of each file a run returned.
 * Records store paths relative to the workspace. Agents and plugins receive absolute paths.
 */
const ATTACHMENTS = 'attachments';
const OUTPUT = 'output';
const MAX_NAME = 80;

const types = new Map(
  Object.entries({
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    ogg: 'audio/ogg',
    wav: 'audio/wav',
    flac: 'audio/flac',
    pdf: 'application/pdf',
    md: 'text/markdown',
    markdown: 'text/markdown',
    csv: 'text/csv',
    ...Object.fromEntries(
      'txt ts tsx js jsx mjs cjs py rs go java kt swift rb php sh sql css html yaml yml toml'
        .split(' ')
        .map((ext) => [ext, 'text/plain']),
    ),
    json: 'application/json',
  }),
);

const mediaTypeOf = (name: string) => types.get(extname(name).slice(1).toLowerCase()) ?? 'application/octet-stream';

async function workspaceRoot(workspace: string) {
  const root = join(await realpath(dirname(workspace)), basename(workspace));
  if ((await realpath(root)) !== root) throw new Error('Linked workspaces are not allowed.');
  return root;
}

// An agent could replace a folder with a link. Never write outside the workspace through it.
async function directory(parent: string, name: string) {
  const dir = join(parent, name);
  await mkdir(dir, { recursive: true });
  if ((await realpath(dir)) !== dir) throw new Error('Linked folders are not allowed.');
  return dir;
}

/** Names come from browsers and agents. Keep them readable, but never let them select another folder. */
function safeName(name: string) {
  const clean = basename(name.replaceAll('\\', '/'))
    .normalize('NFC')
    .replace(/\p{Cc}/gu, '')
    .trim();
  if (!clean || clean === '.' || clean === '..') return 'file';
  const chars = Array.from(clean);
  if (chars.length <= MAX_NAME) return clean;
  const ext = Array.from(extname(clean)).slice(0, 16);
  return [...chars.slice(0, MAX_NAME - ext.length), ...ext].join('');
}

/** Files sharing a name become `image.png`, `image-2.png` and so on. Nothing is overwritten. */
async function place(dir: string, name: string, create: (target: string) => Promise<void>) {
  const safe = safeName(name);
  const ext = extname(safe);
  const stem = safe.slice(0, safe.length - ext.length);
  for (let i = 1; ; i++) {
    const filename = i === 1 ? safe : `${stem}-${i}${ext}`;
    const target = join(dir, filename);
    try {
      await create(target);
    } catch (error) {
      if (isErrorCode(error, 'EEXIST')) continue;
      throw error;
    }
    await chmod(target, 0o400);
    return { filename, mediaType: mediaTypeOf(filename), size: (await stat(target)).size };
  }
}

export async function saveAttachments(workspace: string, uploads: readonly Upload[]): Promise<StoredFile[]> {
  const root = await workspaceRoot(workspace);
  const dir = await directory(root, ATTACHMENTS);
  const saved: StoredFile[] = [];
  try {
    for (const { name, data } of uploads) {
      const file = await place(dir, name, (target) => writeFile(target, data, { flag: 'wx', mode: 0o600 }));
      saved.push({ path: `${ATTACHMENTS}/${file.filename}`, ...file });
    }
    return saved;
  } catch (error) {
    // A message is sent with all of its files or not at all.
    await removeAttachments(workspace, saved);
    throw error;
  }
}

export async function removeAttachments(workspace: string, files: readonly StoredFile[]) {
  await Promise.all(files.map((file) => rm(join(workspace, file.path), { force: true })));
}

/** Keep each run's files apart so a later round or rerun never changes an earlier result. */
export async function stageOutput(workspace: string, folder: string): Promise<OutputStage> {
  const root = await workspaceRoot(workspace);
  const output = await directory(root, OUTPUT);
  const temp = join(output, '.' + randomUUID());
  await mkdir(temp);
  return {
    async add(source) {
      if (!source.trim()) throw new Error('Expected a file path.');
      const origin = await realpath(resolve(root, source));
      if (!(await stat(origin)).isFile()) throw new Error('Expected a regular file.');
      const file = await place(temp, basename(source), (target) =>
        copyFile(origin, target, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL),
      );
      return { path: [OUTPUT, folder, file.filename].join('/'), ...file };
    },
    async commit() {
      const target = join(output, folder);
      await rm(target, { recursive: true, force: true });
      await rename(temp, target);
    },
    discard: () => rm(temp, { recursive: true, force: true }),
  };
}

/** Open a regular file by its path relative to the workspace. Links and paths that leave it are rejected. */
export async function openWorkspaceFile(workspace: string, path: string): Promise<WorkspaceFile> {
  if (!path.trim() || isAbsolute(path) || path.includes('\0') || path.split(/[\\/]/).includes('..'))
    throw new Error('Use a relative path inside the workspace.');
  const target = resolve(await workspaceRoot(workspace), path);
  if ((await realpath(target)) !== target) throw new Error('Linked files are not allowed.');
  const info = await lstat(target);
  if (!info.isFile()) throw new Error('Expected a regular file.');
  const filename = basename(target);
  return {
    file: { filename, mediaType: mediaTypeOf(filename), size: info.size },
    async open(range) {
      const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        // The response already promised this length.
        if ((await handle.stat()).size !== info.size) throw new Error('The file changed while opening.');
        return Readable.toWeb(handle.createReadStream(range)) as ReadableStream<Uint8Array>;
      } catch (error) {
        await handle.close();
        throw error;
      }
    },
  };
}
