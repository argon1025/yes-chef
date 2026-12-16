/**
 * The built-in plugin uses the same format as user plugins. Use dependency-free ESM because the app does not build
 * plugins.
 */
import { randomUUID } from 'node:crypto';
import { link, lstat, open, readdir, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';

const secondsPerUnit = { seconds: 1, minutes: 60, hours: 3600, days: 86400 };

function deadline({ duration, unit = 'seconds', until }) {
  if (until === undefined) {
    const end = Date.now() + duration * secondsPerUnit[unit] * 1000;
    if (!Number.isFinite(new Date(end).getTime())) throw new Error('The wait duration is out of range.');
    return end;
  }
  // A missing offset uses local time, just like the workflow schedule. Date.parse rolls some invalid dates forward.
  const iso = /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)?$/;
  const end = Date.parse(until);
  const day = until.slice(0, 10);
  if (!iso.test(until) || !Number.isFinite(end) || new Date(day).toISOString().slice(0, 10) !== day) {
    throw new Error('Enter a valid ISO date and time, such as 2027-01-25T18:00+09:00.');
  }
  return end;
}

const fileFields = {
  name: { type: 'string', title: '%file.name%' },
  path: { type: 'string', title: '%file.path%' },
  size: { type: 'integer', title: '%file.size%' },
};

async function saveFile({ filename, content, shared, overwrite }, ctx) {
  ctx.signal.throwIfAborted();
  if (!filename.trim() || filename === '.' || filename === '..' || /[\\/:]/.test(filename) || filename.includes('\0')) {
    throw new Error('Enter a file name without a directory or drive.');
  }
  const folder = shared ? await ctx.prepareShared() : ctx.task.workspace;
  if (!(await lstat(folder)).isDirectory()) throw new Error('Select a regular directory as the save folder.');
  const path = join(folder, filename);
  const temporary = join(folder, '.yes-chef-' + randomUUID() + '.tmp');
  // Publish only a complete file. Linking fails atomically if a concurrent task already claimed the name.
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(content, { signal: ctx.signal });
    } finally {
      await handle.close();
    }
    ctx.signal.throwIfAborted();
    if (overwrite) {
      const target = await lstat(path).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (target && !target.isFile()) throw new Error('Only regular files can be replaced.');
      await rename(temporary, path);
    } else {
      await link(temporary, path);
    }
  } finally {
    await rm(temporary, { force: true });
  }
  return { name: filename, path, size: Buffer.byteLength(content) };
}

async function listFiles({ folder, extensions = [], recursive, trackChanges }, signal) {
  signal.throwIfAborted();
  if (folder.startsWith('~/')) folder = join(homedir(), folder.slice(2));
  if (!isAbsolute(folder)) throw new Error('Enter an absolute folder path or a path starting with ~/.');
  const root = resolve(folder);
  const suffixes = extensions.map((ext) => '.' + ext.trim().replace(/^\./, '').toLowerCase());
  const items = [];
  async function visit(dir) {
    signal.throwIfAborted();
    if (!(await lstat(dir)).isDirectory()) throw new Error('Select a directory without symbolic links.');
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      signal.throwIfAborted();
      const { name } = entry;
      if (name.startsWith('.')) continue;
      const path = join(dir, name);
      if (recursive && entry.isDirectory()) await visit(path);
      if (!entry.isFile() || (suffixes.length && !suffixes.some((suffix) => name.toLowerCase().endsWith(suffix))))
        continue;
      const info = await lstat(path);
      if (!info.isFile()) continue;
      const relativePath = relative(root, path);
      const data = { name, path, relativePath, size: info.size, modifiedAt: info.mtime.toISOString() };
      const id = trackChanges ? JSON.stringify([path, info.mtimeMs, info.size]) : path;
      items.push({ id, title: relativePath, data });
    }
  }
  await visit(root);
  return items.sort((a, b) => a.title.localeCompare(b.title));
}

export default {
  nodes: {
    notify: {
      // Use "%key%" for UI text. Define each key in package.nls.json (English) and package.nls.ko.json (Korean).
      name: '%node.notify.name%',
      description: '%node.notify.description%',
      input: {
        type: 'object',
        properties: {
          title: { type: 'string', title: '%node.notify.input.title.title%' },
          body: { type: 'string', title: '%node.notify.input.body.title%' },
        },
        required: ['title'],
      },
      // The engine ignores the return value of a node without an output schema.
      async execute({ input }, ctx) {
        await ctx.notify({ title: input.title, body: input.body });
      },
    },
    'set-title': {
      name: '%node.set-title.name%',
      description: '%node.set-title.description%',
      input: {
        type: 'object',
        properties: { title: { type: 'string', title: '%node.set-title.input.title.title%' } },
        required: ['title'],
      },
      // This node produces no result, so the next agent still receives the previous agent's result.
      async execute({ input }, ctx) {
        await ctx.updateTask({ title: input.title });
      },
    },
    wait: {
      name: '%node.wait.name%',
      description: '%node.wait.description%',
      input: {
        type: 'object',
        properties: {
          duration: { type: 'integer', minimum: 1, title: '%node.wait.duration%' },
          unit: {
            type: 'string',
            enum: Object.keys(secondsPerUnit),
            title: '%node.wait.unit%',
            description: '%node.wait.unitHint%',
          },
          until: { type: 'string', title: '%node.wait.until%', description: '%node.wait.untilHint%' },
        },
        oneOf: [{ required: ['duration'] }, { required: ['until'] }],
        dependencies: { unit: ['duration'] },
      },
      pollIntervalSeconds: 1,
      execute({ input }) {
        return { until: new Date(deadline(input)).toISOString() };
      },
      poll({ state }) {
        return { done: Date.now() >= Date.parse(state.until) };
      },
    },
    'write-file': {
      name: '%node.write-file.name%',
      description: '%node.write-file.description%',
      input: {
        type: 'object',
        properties: {
          filename: {
            type: 'string',
            title: '%file.name%',
            description: '%node.write-file.filenameHint%',
            minLength: 1,
          },
          content: { type: 'string', title: '%node.write-file.content%', 'x-multiline': true },
          shared: { type: 'boolean', title: '%node.write-file.shared%' },
          overwrite: { type: 'boolean', title: '%node.write-file.overwrite%' },
        },
        required: ['filename', 'content'],
      },
      output: { type: 'object', properties: fileFields, required: ['name', 'path', 'size'] },
      execute({ input }, ctx) {
        return saveFile(input, ctx);
      },
    },
  },
  sources: {
    files: {
      name: '%source.files.name%',
      description: '%source.files.description%',
      params: {
        type: 'object',
        properties: {
          folder: {
            type: 'string',
            title: '%source.files.folder%',
            description: '%source.files.folderHint%',
            minLength: 1,
          },
          extensions: {
            type: 'array',
            title: '%source.files.extensions%',
            description: '%source.files.extensionsHint%',
            items: { type: 'string', pattern: /^\.?[^.\s/\\*]+(?:\.[^.\s/\\*]+)*$/.source },
          },
          recursive: { type: 'boolean', title: '%source.files.recursive%' },
          trackChanges: {
            type: 'boolean',
            title: '%source.files.trackChanges%',
            description: '%source.files.trackChangesHint%',
          },
        },
        required: ['folder'],
      },
      output: {
        type: 'object',
        properties: {
          ...fileFields,
          relativePath: { type: 'string', title: '%source.files.relativePath%' },
          modifiedAt: { type: 'string', title: '%source.files.modifiedAt%' },
        },
        required: ['name', 'path', 'relativePath', 'size', 'modifiedAt'],
      },
      items({ params }, ctx) {
        return listFiles(params, ctx.signal);
      },
    },
  },
};
