import { describe, expect, it } from 'vitest';
import { prompts } from './index.js';

describe('agent instructions', () => {
  it.each([
    ['task', prompts.system({ a2uiSnippet: 'test' })],
    [
      'task start',
      prompts.nodeStart({
        workflow: 'w',
        node: 'n',
        input: 'i',
        prompt: 'p',
        previous: { node: 'a', result: 'r' },
      }),
    ],
    [
      'list start',
      prompts.listStart({
        workflow: 'w',
        prompt: 'p',
        links: { input: 'item' },
      }),
    ],
    ['selected workflows', prompts.chatTargets([{ id: 'w', name: 'name' }])],
    ['A2UI correction', prompts.a2uiFix('invalid')],
    ...Object.entries(prompts).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  ])('keeps built-in %s instructions in English', (_role, text) => {
    expect(text).not.toMatch(/\p{Script=Hangul}/u);
  });

  it.each([
    ['task', prompts.system({})],
    ['assistant', prompts.chatSystem],
  ])(
    '%s uses a single CLI entry point without embedding the command catalog',
    (_role, text) => {
      expect(text).toContain('yes-chef help');
      expect(text).toContain('yes_chef');
      expect(text).toContain('Bash');
      expect(text).not.toMatch(
        /yes-chef (done|ask|task|context|workflow schema|plugins|agents)|--map|--output|--result|claude|codex/,
      );
    },
  );

  it('keeps the A2UI instructions optional and out of the workflow assistant', () => {
    const base = prompts.system({});
    expect(base).not.toContain('A2UI');
    expect(prompts.chatSystem).not.toContain('A2UI');
    const full = prompts.system({ a2uiSnippet: '<catalog>' });
    expect(full.startsWith(base)).toBe(true);
    expect(full).toContain('A2UI');
    expect(full).toContain('<catalog>');
  });

  it('gives a correction only to agents missing a declaration', () => {
    expect(prompts.stopReminder).toContain('yes-chef done');
    expect(prompts.stopReminder).toContain('yes-chef ask');
    expect(prompts.listReminder).not.toContain('yes-chef ask');
    expect(prompts.listAsk).toContain('yes-chef done');
  });
});

describe('nodeStart', () => {
  it('compacts JSON while keeping whitespace within user values', () => {
    const input = { body: '  first\n second   line  ' };
    const result = { labels: ['a b', 'c'] };
    const outputSchema = { type: 'object', required: ['name'] };
    const message = prompts.nodeStart({
      workflow: 'w',
      node: 'n',
      input,
      previous: { node: 'first', result },
      outputSchema,
      prompt: 'p',
    });
    for (const value of [input, result, outputSchema]) {
      expect(message).toContain(`\n${JSON.stringify(value)}\n`);
    }
  });

  it('holds workflow, node, input, and prompt', () => {
    const text = prompts.nodeStart({
      workflow: 'PR review',
      node: 'Review',
      input: { pr: 'https://example.com/pr/1' },
      prompt: 'Review this PR',
    });

    expect(text).toContain('PR review');
    expect(text).toContain('Review');
    expect(text).toContain('https://example.com/pr/1');
    expect(text).toContain('Review this PR');
  });

  it('preserves user content in its original language', () => {
    const info = {
      workflow: 'w',
      node: 'n',
      input: 'input',
      prompt: 'PR을 검토해 주세요.',
    };

    expect(prompts.nodeStart(info)).toContain(info.prompt);
  });

  it('keeps text input without quotes as is', () => {
    const text = prompts.nodeStart({
      workflow: 'w',
      node: 'n',
      input: 'PROJ-123',
      prompt: 'p',
    });

    expect(text).toContain('PROJ-123');
    expect(text).not.toContain('"PROJ-123"');
    expect(text).toContain('Output: plain text');
  });

  it('includes previous node name along with result if available', () => {
    const text = prompts.nodeStart({
      workflow: 'w',
      node: 'Fix',
      input: 'x',
      previous: { node: 'Review', result: { mine: true, summary: 'Summary' } },
      prompt: 'p',
    });

    expect(text).toContain('Review');
    expect(text).toContain('Summary');
  });

  it('omits the section if no previous result exists', () => {
    const withPrevious = prompts.nodeStart({
      workflow: 'w',
      node: 'n',
      input: 'x',
      previous: { node: 'Before', result: 'r' },
      prompt: 'p',
    });
    const without = prompts.nodeStart({
      workflow: 'w',
      node: 'n',
      input: 'x',
      prompt: 'p',
    });

    expect(without.split('\n## ').length).toBe(
      withPrevious.split('\n## ').length - 1,
    );
  });

  it('returns JSON if output schema is present', () => {
    const text = prompts.nodeStart({
      workflow: 'w',
      node: 'n',
      input: 'x',
      outputSchema: {
        type: 'object',
        properties: { mine: { type: 'boolean' } },
      },
      prompt: 'p',
    });

    expect(text).toContain('"mine"');
    expect(text).not.toContain('yes-chef done');
  });
});

describe('list', () => {
  it('defines items as id, title and data', () => {
    const text = prompts.listSystem;

    expect(text).toContain('yes-chef done');
    expect(text).toContain('{id, title, data}');
    expect(text).toContain('[]');
    expect(text).toContain('stable IDs');
  });

  it('informs workflow input schema if no connection exists', () => {
    const text = prompts.listStart({
      workflow: 'PR review',
      inputSchema: { type: 'object', properties: { pr: { type: 'string' } } },
      prompt: 'Find PRs waiting for review',
    });

    expect(text).toContain('data');
    expect(text).toContain('"pr"');
    expect(text).toContain('Find PRs waiting for review');
  });

  it('includes both the trigger mapping and input schema', () => {
    const text = prompts.listStart({
      workflow: 'PR review',
      inputSchema: {
        type: 'object',
        properties: { pr: { type: 'string' } },
      },
      links: { inputs: { pr: 'item.url' } },
      prompt: 'Find PRs waiting for review',
    });

    expect(text).toContain('"item.url"');
    expect(text).toContain('"pr"');
  });
});

describe('workflow assistant', () => {
  it('keeps selection IDs and names in the user message', () => {
    const text = prompts.chatTargets([
      { id: 'pr-review', name: 'PR review' },
      { id: 'deploy', name: 'Deploy' },
    ]);
    expect(text).toContain('PR review (ID: pr-review)');
    expect(text).toContain('Deploy (ID: deploy)');
  });
});
