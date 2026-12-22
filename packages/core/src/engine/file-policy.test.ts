/**
 * The agreed rules for files. A failure here means the policy changed, not only the implementation.
 *
 * chats/{chat}/workspace/attachments/            files sent to the assistant
 * workflows/{workflow}/shared/                   free-form, shared by tasks
 * workflows/{workflow}/tasks/{task}/workspace/   working directory of the agents
 *   attachments/                                 files sent with the task input or a message
 *   output/{run}-{round}/                        copies of the files a run returned
 */
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fileSchema,
  type JsonValue,
  type WorkflowDefinition,
} from '@yes-chef/workflow';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Upload } from '../records.js';
import { testPlugin } from '../test-support/fakes.js';
import {
  createTestEngine,
  type TestEngine,
  type TestEngineOptions,
} from '../test-support/test-engine.js';
import {
  agentNode,
  pluginNode,
  reviewNode,
  workflow,
} from '../test-support/workflows.js';

let t: TestEngine;
let id: string;
/** A folder that yes-chef does not own. */
let external: string;

beforeEach(async () => {
  external = await mkdtemp(join(tmpdir(), 'yes-chef-external-'));
});
afterEach(async () => {
  await t.cleanup();
  await rm(external, { recursive: true, force: true });
});

const upload = (name: string, text = name): Upload => ({
  name,
  data: new TextEncoder().encode(text),
});
/** Storing this one fails after the files before it were written. */
const broken = { name: 'broken.png', data: 1 } as unknown as Upload;
const output = {
  type: 'object',
  properties: { poster: fileSchema() },
  required: ['poster'],
};
const two = () => workflow([agentNode('make', { output }), agentNode('next')]);
const workspace = () => t.tasks.workspaceDir(id);
const inWorkspace = (path: string) => join(workspace(), path);
const shared = () => join(t.paths.workflows, 'w', 'shared');
const prompt = () => t.adapter.last.sent.at(-1)!;
const files = async (dir: string) =>
  existsSync(dir) ? (await readdir(dir)).sort() : [];
const streamed = async (
  open: Promise<{ open(): Promise<ReadableStream<Uint8Array>> }>,
) => new Response(await (await open).open()).text();

async function start(
  definition: WorkflowDefinition,
  uploads?: Upload[],
  options?: TestEngineOptions,
) {
  t = await createTestEngine({ workflows: { w: definition }, ...options });
  id = (
    await t.engine.createTask(
      'w',
      { trigger: 'manual', input: 'Make a poster' },
      uploads,
    )
  ).id;
  await t.engine.idle();
}

async function done(result: JsonValue) {
  const run = t.adapter.last;
  run.session(run.options.resumeSessionId ?? 'session-' + run.runId);
  await t.engine.declareDone(
    run.runId,
    typeof result === 'string' ? result : JSON.stringify(result),
  );
  run.tryStop();
  await t.engine.idle();
  return { record: t.tasks.runs(id).find((item) => item.run === run.runId) };
}

async function send(text: string, uploads: Upload[]) {
  await t.engine.sendMessage(
    id,
    t.task(id).current!.run,
    text,
    undefined,
    uploads,
  );
  await t.engine.idle();
}

async function rerun() {
  await t.engine.interrupt(id);
  await t.engine.idle();
  await t.engine.rerun(id);
  await t.engine.idle();
}

describe('files sent to the assistant', () => {
  const chat = () => t.chats.workspaceDir('chat_1');

  it('are stored in the conversation and announced only with their own message', async () => {
    t = await createTestEngine();
    await t.engine.createChat(
      { agent: 'claude', model: 'sonnet', text: 'Look at this' },
      [upload('image.png')],
    );
    await t.engine.idle();

    const path = join(chat(), 'attachments/image.png');
    expect(await readFile(path, 'utf8')).toBe('image.png');
    expect(prompt()).toContain('Look at this');
    expect(prompt()).toContain(path);

    t.adapter.last.session('s1');
    t.adapter.last.turnEnd();
    await t.engine.idle();
    await t.engine.sendChatMessage('chat_1', { text: 'And this' }, [
      upload('second.png'),
    ]);
    await t.engine.idle();
    expect(prompt()).toContain(join(chat(), 'attachments/second.png'));
    expect(prompt()).not.toContain(path);

    const messages = (await t.chatEvents('chat_1')).filter(
      (event) => event.kind === 'user',
    );
    expect(messages.map((event) => [event.text, event.attachments])).toEqual([
      [
        'Look at this',
        [
          {
            path: 'attachments/image.png',
            filename: 'image.png',
            mediaType: 'image/png',
            size: 9,
          },
        ],
      ],
      [
        'And this',
        [
          {
            path: 'attachments/second.png',
            filename: 'second.png',
            mediaType: 'image/png',
            size: 10,
          },
        ],
      ],
    ]);
  });

  it('leave no conversation behind when one of them cannot be stored', async () => {
    t = await createTestEngine();
    await expect(
      t.engine.createChat({ agent: 'claude', model: 'sonnet', text: 'Hello' }, [
        upload('image.png'),
        broken,
      ]),
    ).rejects.toThrow();
    expect(t.engine.listChats()).toEqual([]);
    expect(await files(t.paths.chats)).toEqual([]);
    expect(t.adapter.runs).toEqual([]);
  });
});

describe('files sent to a working agent', () => {
  it('are stored in the task and given to the current session only', async () => {
    await start(two());
    await send('Use this photo', [upload('photo.png')]);
    const path = inWorkspace('attachments/photo.png');
    expect(prompt()).toContain('Use this photo');
    expect(prompt()).toContain(path);
    expect(await t.events(id)).toContainEqual(
      expect.objectContaining({
        kind: 'user',
        text: 'Use this photo',
        attachments: [
          expect.objectContaining({ path: 'attachments/photo.png' }),
        ],
      }),
    );

    // A rerun opens a new session. The file stays in the folder but is not announced again.
    await rerun();
    expect(t.adapter.runs).toHaveLength(2);
    expect(t.adapter.last.sent.join()).not.toContain('photo.png');
    expect(existsSync(path)).toBe(true);

    // The next node learns about files only through the returned result.
    await writeFile(inWorkspace('poster.png'), 'poster');
    await done({ poster: { path: 'poster.png' } });
    expect(t.task(id).current?.node).toBe('next');
    expect(prompt()).toContain('poster.png');
    expect(prompt()).not.toContain('photo.png');
  });

  it('reach the next node when the current node returns them', async () => {
    await start(two());
    await send('Use this photo', [upload('photo.png')]);
    const { record } = await done({
      poster: { path: 'attachments/photo.png' },
    });
    expect(prompt()).toContain(
      inWorkspace(`output/${record!.run}-1/photo.png`),
    );
  });

  it('resume a waiting session together with the message', async () => {
    await start(two());
    const run = t.adapter.last;
    run.session('S1');
    await t.engine.declareAsk(run.runId);
    run.tryStop();
    await t.engine.idle();
    await send('Here it is', [upload('photo.png')]);
    expect(t.adapter.last.options.resumeSessionId).toBe('S1');
    expect(prompt()).toContain(inWorkspace('attachments/photo.png'));
  });

  it('are discarded with the message when one of them cannot be stored', async () => {
    await start(two());
    const sent = [...t.adapter.last.sent];
    await expect(
      send('Two files', [upload('photo.png'), broken]),
    ).rejects.toThrow();
    expect(await files(inWorkspace('attachments'))).toEqual([]);
    expect(t.adapter.last.sent).toEqual(sent);
    expect(
      (await t.events(id)).filter((event) => event.kind === 'user'),
    ).toEqual([]);
  });

  it('are not stored when the node cannot receive a message', async () => {
    await start(two());
    await expect(
      t.engine.sendMessage(id, 'gone', 'Late', undefined, [
        upload('photo.png'),
      ]),
    ).rejects.toThrow();
    expect(await files(inWorkspace('attachments'))).toEqual([]);
  });
});

describe('files sent with the task input', () => {
  it('are given to every agent node and again after a rerun', async () => {
    await start(two(), [upload('brief.pdf')]);
    const path = inWorkspace('attachments/brief.pdf');
    expect(t.task(id).attachments).toEqual([
      {
        path: 'attachments/brief.pdf',
        filename: 'brief.pdf',
        mediaType: 'application/pdf',
        size: 9,
      },
    ]);
    expect(prompt()).toContain(path);
    await rerun();
    expect(prompt()).toContain(path);
    await writeFile(inWorkspace('poster.png'), 'poster');
    await done({ poster: { path: 'poster.png' } });
    expect(t.task(id).current?.node).toBe('next');
    expect(prompt()).toContain(path);
  });

  it('survive a restart of the app', async () => {
    await start(two(), [upload('brief.pdf')]);
    t = await t.restart();
    expect(t.task(id).attachments).toEqual([
      expect.objectContaining({ path: 'attachments/brief.pdf' }),
    ]);
  });

  it('are available to plugins and prompts as the absolute paths in $task.attachments', async () => {
    const received: unknown[] = [];
    const plugin = testPlugin({
      nodes: {
        echo: {
          input: {
            type: 'object',
            properties: { text: { type: 'array', items: { type: 'string' } } },
          },
          execute({ input }) {
            received.push(input);
            return { text: 'Done' };
          },
        },
      },
    });
    await start(
      workflow([
        pluginNode('p', 'test/echo', {
          inputs: { text: '$task.attachments' },
        }),
        agentNode('a', {
          prompt: { template: 'Files: {{$task.attachments}}' },
        }),
      ]),
      [upload('a.png'), upload('b.png')],
      { plugins: [plugin] },
    );
    const paths = ['attachments/a.png', 'attachments/b.png'].map(inWorkspace);
    expect(received).toEqual([{ text: paths }]);
    // A prompt that places the variable does not repeat the list.
    expect(prompt().split(paths[0]!)).toHaveLength(2);
  });

  it('leave no task behind when one of them cannot be stored', async () => {
    t = await createTestEngine({ workflows: { w: two() } });
    const create = t.engine.createTask('w', { trigger: 'manual', input: 'x' }, [
      upload('a.png'),
      broken,
    ]);
    await expect(create).rejects.toThrow();
    expect(t.engine.listTasks()).toEqual([]);
    expect(await files(join(t.paths.workflows, 'w', 'tasks'))).toEqual([]);
  });

  it('are rejected for tasks created from a list', async () => {
    const list = {
      id: 'list',
      on: 'manual' as const,
      from: { values: ['web'] },
    };
    t = await createTestEngine({
      workflows: { w: workflow([agentNode('a')], { triggers: [list] }) },
    });
    const create = t.engine.createTask(
      'w',
      { trigger: 'list', items: ['web'] },
      [upload('a.png')],
    );
    await expect(create).rejects.toMatchObject({
      diagnostic: { code: 'ATTACHMENTS_NOT_SUPPORTED' },
    });
  });
});

describe('attachment names', () => {
  it('never overwrite an earlier file or leave the folder', async () => {
    await start(two(), [upload('image.png', '1'), upload('image.png', '2')]);
    await send('More', [
      upload('image.png', '3'),
      upload('../../escape.png'),
      upload('..\\..\\win.png'),
      upload('..'),
    ]);
    const dir = inWorkspace('attachments');
    expect(await files(dir)).toEqual([
      'escape.png',
      'file',
      'image-2.png',
      'image-3.png',
      'image.png',
      'win.png',
    ]);
    const read = (name: string) => readFile(join(dir, name), 'utf8');
    expect(
      await Promise.all(['image.png', 'image-2.png', 'image-3.png'].map(read)),
    ).toEqual(['1', '2', '3']);
  });

  it('are not written through a linked folder', async () => {
    await start(two());
    await symlink(external, inWorkspace('attachments'));
    await expect(send('Photo', [upload('photo.png')])).rejects.toThrow();
    expect(await files(external)).toEqual([]);
  });
});

describe('files returned by a node', () => {
  it.each([
    [
      'the workspace by relative path',
      () => ({ path: 'art/poster.png', at: inWorkspace('art') }),
    ],
    [
      'the workspace by absolute path',
      () => ({ path: inWorkspace('art/poster.png'), at: inWorkspace('art') }),
    ],
    [
      'the shared folder',
      () => ({ path: join(shared(), 'poster.png'), at: shared() }),
    ],
    [
      'an external folder',
      () => ({ path: join(external, 'poster.png'), at: external }),
    ],
  ])(
    'can be saved in %s and are copied to output/{run}-{round}',
    async (_, place) => {
      await start(two());
      const { path, at } = place();
      await mkdir(at, { recursive: true });
      const original = join(at, 'poster.png');
      await writeFile(original, 'first');
      const { record } = await done({ poster: { path, name: 'Poster' } });

      // The record, the next node and the result value all use the copy.
      const copy = `output/${record!.run}-1/poster.png`;
      expect(record!.files).toEqual([
        expect.objectContaining({
          path: copy,
          name: 'Poster',
          pointer: '/poster',
        }),
      ]);
      expect(record!.result).toEqual({
        poster: {
          id: record!.files![0]!.id,
          name: 'Poster',
          path: inWorkspace(copy),
        },
      });
      expect(prompt()).toContain(inWorkspace(copy));
      expect((await stat(inWorkspace(copy))).mode & 0o222).toBe(0);

      // The original stays where the node saved it, and changing it does not change the result.
      await writeFile(original, 'changed');
      expect(await readFile(inWorkspace(copy), 'utf8')).toBe('first');
    },
  );

  it('stay separate for each round even when the agent overwrites its file', async () => {
    const def = workflow([
      agentNode('make', { output }),
      reviewNode('check'),
      { id: 'end', type: 'end', name: 'End', outcome: 'done', result: 'make' },
    ]);
    def.edges.push({ from: 'check', to: 'make', repeat: { session: 'new' } });
    await start(def, [upload('brief.pdf')]);
    await writeFile(inWorkspace('poster.png'), 'round 1');
    const first = (await done({ poster: { path: 'poster.png' } })).record!;
    await t.engine.submitReview(id, t.task(id).current!.run, {
      action: 'repeat',
      input: { targets: [], instruction: 'Bigger' },
    });
    await t.engine.idle();
    expect(prompt()).toContain(inWorkspace('attachments/brief.pdf'));
    await writeFile(inWorkspace('poster.png'), 'round 2');
    const second = (await done({ poster: { path: 'poster.png' } })).record!;

    expect(first.files![0]!.path).toBe(`output/${first.run}-1/poster.png`);
    expect(second.files![0]!.path).toBe(`output/${second.run}-2/poster.png`);
    expect(
      await streamed(t.engine.getTaskFile(id, first.files![0]!.path)),
    ).toBe('round 1');
    expect(
      await streamed(t.engine.getTaskFile(id, second.files![0]!.path)),
    ).toBe('round 2');
  });

  it('go to a new folder after a rerun', async () => {
    await start(two());
    await writeFile(inWorkspace('poster.png'), 'before');
    const before = t.adapter.last.runId;
    await t.engine.declareDone(
      before,
      JSON.stringify({ poster: { path: 'poster.png' } }),
    );
    await rerun();
    await writeFile(inWorkspace('poster.png'), 'after');
    const { record } = await done({ poster: { path: 'poster.png' } });
    expect(record!.run).not.toBe(before);
    expect(
      await readFile(inWorkspace(`output/${before}-1/poster.png`), 'utf8'),
    ).toBe('before');
    expect(await readFile(inWorkspace(record!.files![0]!.path), 'utf8')).toBe(
      'after',
    );
  });

  it('keep both files when their names match', async () => {
    const pair = {
      type: 'object',
      properties: { all: { type: 'array', items: fileSchema() } },
    };
    await start(workflow([agentNode('make', { output: pair })]));
    for (const dir of ['a', 'b']) {
      await mkdir(inWorkspace(dir));
      await writeFile(inWorkspace(dir + '/poster.png'), dir);
    }
    const { record } = await done({
      all: [{ path: 'a/poster.png' }, { path: 'b/poster.png' }],
    });
    const folder = `output/${record!.run}-1`;
    expect(record!.files!.map((file) => file.path)).toEqual([
      folder + '/poster.png',
      folder + '/poster-2.png',
    ]);
    expect(await readFile(inWorkspace(folder + '/poster-2.png'), 'utf8')).toBe(
      'b',
    );
  });

  it('are rejected when missing, so the agent can correct the path', async () => {
    await start(two());
    const { runId } = t.adapter.last;
    await expect(
      t.engine.declareDone(
        runId,
        JSON.stringify({ poster: { path: 'missing.png' } }),
      ),
    ).rejects.toMatchObject({
      diagnostic: { code: 'OUTPUT_FILE', params: { location: '/poster/path' } },
    });
    expect(t.task(id).current).toMatchObject({ node: 'make', run: runId });
    expect(await files(inWorkspace('output'))).toEqual([]);

    await writeFile(inWorkspace('poster.png'), 'poster');
    const { record } = await done({ poster: { path: 'poster.png' } });
    expect(record).toMatchObject({ run: runId, status: 'done' });
  });
});

describe('reading a file', () => {
  it('opens anything in the workspace by relative path and nothing outside it', async () => {
    await start(two(), [upload('brief.pdf')]);
    await writeFile(inWorkspace('notes.md'), 'notes');
    await writeFile(join(external, 'secret.txt'), 'secret');
    await symlink(join(external, 'secret.txt'), inWorkspace('link.txt'));
    await symlink(external, inWorkspace('linked'));

    expect(
      await streamed(t.engine.getTaskFile(id, 'attachments/brief.pdf')),
    ).toBe('brief.pdf');
    expect(await streamed(t.engine.getTaskFile(id, 'notes.md'))).toBe('notes');
    for (const path of [
      '',
      '.',
      'attachments',
      'missing.md',
      '../task.json',
      'attachments/../../task.json',
      inWorkspace('notes.md'),
      join(external, 'secret.txt'),
      'link.txt',
      'linked/secret.txt',
    ])
      await expect(t.engine.getTaskFile(id, path), path).rejects.toMatchObject({
        code: 'NOT_FOUND',
        diagnostic: { code: 'FILE_UNAVAILABLE' },
      });
  });
});

describe('deleting', () => {
  async function finished() {
    await start(workflow([agentNode('make', { output })]), [
      upload('brief.pdf'),
    ]);
    await writeFile(join(external, 'poster.png'), 'external');
    await mkdir(shared(), { recursive: true });
    await writeFile(join(shared(), 'guide.md'), 'shared');
    await done({ poster: { path: join(external, 'poster.png') } });
    expect(t.task(id).status).toBe('finished');
  }

  it('a task removes its attachments and output but keeps shared and external files', async () => {
    await finished();
    const dir = t.taskDir(id);
    await t.engine.deleteTaskHistory('w', [id]);
    expect(existsSync(dir)).toBe(false);
    expect(await files(shared())).toEqual(['guide.md']);
    expect(await files(external)).toEqual(['poster.png']);
  });

  it('a conversation removes its attachments', async () => {
    t = await createTestEngine();
    await t.engine.createChat(
      { agent: 'claude', model: 'sonnet', text: 'Hi' },
      [upload('image.png')],
    );
    await t.engine.idle();
    t.adapter.last.session('s1');
    t.adapter.last.turnEnd();
    await t.engine.idle();
    await t.engine.deleteChat('chat_1');
    expect(await files(t.paths.chats)).toEqual([]);
  });
});
