import { createHash, randomUUID } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { chmod, copyFile, link, lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { StoredFile } from '../records.js';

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

// Never accept a client path for reading an archived file. Only the run manifest supplies the digest.
async function directory(parent: string, name: string) {
  const dir = join(parent, name);
  await mkdir(dir, { recursive: true });
  if ((await realpath(dir)) !== dir) throw new Error('Linked output directories are not allowed.');
  return dir;
}

async function workspaceOf(dir: string) {
  const root = join(dir, 'workspace');
  if ((await realpath(root)) !== root) throw new Error('Linked workspaces are not allowed.');
  return root;
}

async function regular(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile()) throw new Error('Expected a regular file.');
  return stat;
}

async function publish(source: string, target: string) {
  try {
    await link(source, target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    await regular(target);
  }
}

/** Freeze the bytes once per task. Expose an independent, read-only working copy for agents and plugins. */
export async function saveOutputFile(taskDir: string, path: string): Promise<StoredFile> {
  const dir = await realpath(taskDir);
  const workspace = await workspaceOf(dir);
  if (!path.trim() || isAbsolute(path) || path.includes('\0') || path.split(/[\\/]/).includes('..'))
    throw new Error('Use a relative path inside the task workspace.');
  const file = await realpath(resolve(workspace, path));
  if (file !== resolve(workspace, path)) throw new Error('Linked output paths are not allowed.');
  const local = relative(workspace, file);
  if (isAbsolute(local) || local === '..' || local.startsWith('..' + sep))
    throw new Error('The file resolves outside the task workspace.');
  await regular(file);
  const name = basename(path);
  const outputs = await directory(dir, 'outputs');
  const temp = join(outputs, randomUUID() + '.tmp');
  const hash = createHash('sha256');
  try {
    const source = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stream = source.createReadStream();
      stream.on('data', (chunk) => hash.update(chunk));
      await pipeline(stream, createWriteStream(temp, { flags: 'wx', mode: 0o600 }));
    } finally {
      await source.close();
    }
    const digest = hash.digest('hex');
    const size = (await regular(temp)).size;
    await chmod(temp, 0o400);
    await publish(temp, join(outputs, digest));
    const mediaType = types.get(extname(name).slice(1).toLowerCase()) ?? 'application/octet-stream';
    const result = { digest, filename: name, mediaType, size };
    await materialize(workspace, outputs, result);
    return result;
  } finally {
    await rm(temp, { force: true });
  }
}

async function materialize(workspace: string, outputs: string, file: StoredFile) {
  const cache = await directory(workspace, '.results');
  const dir = await directory(cache, file.digest);
  const destination = join(dir, file.filename);
  const temp = join(dir, randomUUID() + '.tmp');
  try {
    await copyFile(join(outputs, file.digest), temp, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    await chmod(temp, 0o400);
    await rename(temp, destination);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function openOutputFile(taskDir: string, file: StoredFile, range?: { start: number; end: number }) {
  const dir = await realpath(taskDir);
  const outputs = join(dir, 'outputs');
  if (!/^[a-f0-9]{64}$/.test(file.digest) || (await realpath(outputs)) !== outputs) throw new Error('Invalid output.');
  const handle = await open(join(outputs, file.digest), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size !== file.size) throw new Error('Output unavailable.');
    return Readable.toWeb(handle.createReadStream(range)) as ReadableStream<Uint8Array>;
  } catch (error) {
    await handle.close();
    throw error;
  }
}
