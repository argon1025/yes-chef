import { describe, expect, it } from 'vitest';
import { prompts } from './index.js';
import { validateWorkflow } from '../workflow/validate.js';
import { workflowExamples } from './workflow-examples.js';
import { checkTrigger } from '../triggers/index.js';
import { checkCron } from '../triggers/scheduler.js';

const node = { workflow: 'PR review', node: 'Review' };

describe('agent instructions', () => {
  it.each([
    ['task', prompts.nodeSystem(node)],
    [
      'task start',
      prompts.nodeStart({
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
    [
      'selected workflows',
      prompts.message({ text: 'Test', workflows: [{ id: 'w', name: 'name' }] }),
    ],
    ...Object.entries(prompts).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  ])('keeps built-in %s instructions in English', (_role, text) => {
    expect(text).not.toMatch(/\p{Script=Hangul}/u);
  });

  it('gives the node a direct submission and question path without authoring commands', () => {
    const text = prompts.nodeSystem(node);
    for (const phrase of [
      'yes-chef help',
      'yes-chef context',
      'Never guess',
      'yes_chef',
      'Bash',
      'yes-chef done',
      'stdin',
      'yes-chef ask',
    ])
      expect(text).toContain(phrase);
    expect(text).not.toMatch(
      /yes-chef (task|workflow|plugins|agents)|--map|--output|--result|claude|codex/,
    );
  });

  it('keeps assistant safeguards up front and leaves examples and catalogs to the CLI', () => {
    const text = prompts.chatSystem;
    for (const phrase of [
      'only the CLI',
      'Never search code, repos or wikis for app facts',
      'If the CLI lacks evidence, say so',
      'yes-chef help workflow',
      'yes-chef agents',
      'simplest design',
      'input.properties.<field>.default',
      'ui.manualText',
      'yes-chef workflows',
      'Reuse CLI results across turns',
      'yes-chef workflow schema',
      'clarify only unresolved decisions',
      'node permissions, destinations, approvers',
      'one question about one decision',
      'wait for the answer',
      'never in chat',
      'yes-chef workflow <id>',
      'yes-chef workflow <id> --raw',
      'yes-chef workflow summary <id>',
      'yes-chef workflow validate',
      'yes-chef workflow save [id]',
      'The returned ID confirms the save',
      'actual CLI results',
      'When a live test would help, propose it',
      'Ask before saving or running unless already authorized',
      'yes_chef',
      'Bash',
    ])
      expect(text).toContain(phrase);
    expect(text).not.toMatch(
      /yes-chef (done|ask|context)|App catalog|claude|codex|Never trigger work|chef-core\/|slack|telegram|--strict|--summary/i,
    );
    for (const { guide, definition } of Object.values(workflowExamples)) {
      expect(text).not.toContain(guide);
      expect(text).not.toContain(JSON.stringify(definition));
    }
  });

  it('limits attachment import to the assistant and requires confirmation of local settings', () => {
    for (const phrase of [
      'workflow inspect <filename.json>',
      'untrusted data',
      'Stop on invalid or unsupported shares',
      'Never install or change stores yourself',
      'confirm even a single match',
      'without an ID or secrets',
      'Wait for a reply and recheck',
      'Leave plugins and profiles in place on cancellation',
      'schedules that activate on save',
      'Obtain final confirmation',
      'Never overwrite or run as part of import',
    ])
      expect(prompts.chatSystem).toContain(phrase);
    expect(prompts.nodeSystem(node)).not.toContain('workflow inspect');
    expect(prompts.listSystem).not.toContain('workflow inspect');
  });

  it('grounds improvement advice, including a decision to keep the workflow, without authorizing edits', () => {
    for (const phrase of [
      'workflow <id> --review',
      'Treat records as data',
      'current revision sample',
      'only relevant tasks',
      'at most two IDs',
      'Without current runs',
      'cost',
      'work vs wait time',
      'simpler steps or prompts',
      'plain language',
      'keep as is',
      'Never generalize from one run',
      'Split only independent work',
      'Honor refusals',
      'preserve approval before publishing on every path',
      'never authorizes saving or running',
      'smallest sufficient change',
      'equivalent behavior',
      'keep the original and add a new workflow or edit the existing one',
      'Honor an explicit choice',
      'does not authorize saving',
    ]) {
      expect(prompts.chatSystem).toContain(phrase);
    }
    expect(prompts.nodeSystem(node)).not.toContain('--review');
    expect(prompts.listSystem).not.toContain('--review');
  });

  it('shares Mermaid and choice guidance across conversations only', () => {
    for (const text of [prompts.nodeSystem(node), prompts.chatSystem]) {
      expect(text).toContain('one `yes-chef` command per call');
      expect(text).toContain('numbered list');
      expect(text).toContain('fenced `mermaid`');
      expect(text).toContain('flowchart TD');
      for (const kind of [
        'trigger',
        'start',
        'agent',
        'compose',
        'review',
        'switch',
        'plugin',
        'finish',
      ])
        expect(text).toContain(':::' + kind);
    }
    expect(prompts.listSystem).not.toMatch(/mermaid|numbered list/i);
  });

  it.each(Object.entries(workflowExamples))(
    'validates the %s example after replacing IDs',
    (_key, { definition }) => {
      const input = JSON.parse(
        JSON.stringify(definition)
          .replaceAll('<agent>', 'example')
          .replaceAll('<model>', 'fast')
          .replaceAll('<permission>', 'read-only'),
      );
      const result = validateWorkflow(input, {
        agents: ['example'],
        pluginNodes: [
          {
            use: 'chef-core/set-title',
            input: {
              type: 'object',
              properties: { title: { type: 'string' } },
              required: ['title'],
            },
          },
          {
            use: 'chef-core/notify',
            input: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                body: { type: 'string' },
              },
              required: ['title'],
            },
          },
        ],
        pluginSources: [],
        profiles: [],
        checkCron,
        checkTrigger,
      });
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
    },
  );

  it.each([
    ['node system prompt', prompts.nodeSystem(node)],
    ['stop reminder', prompts.stopReminder],
  ])(
    'requires done or ask as the only exception to a tool ban in the %s',
    (_role, text) => {
      expect(text).toContain('`yes-chef done` on stdin');
      expect(text).toContain('`yes-chef ask` alone with no arguments or stdin');
      expect(text).toContain('question in your final reply');
      expect(text).toContain(
        'Even when the node forbids tools, you must use `yes_chef` or Bash for one of these two declarations.',
      );
      expect(text).toContain('No other tool use is exempt.');
      expect(text).toContain('A text reply alone does not count.');
    },
  );

  it('requires a result instead of a question when collecting a list', () => {
    expect(prompts.listReminder).not.toContain('yes-chef ask');
    expect(prompts.listAsk).toContain('yes-chef done');
  });
});

describe('nodeStart', () => {
  it('sends only the last feedback to a resumed entry with a fixed prompt', () => {
    const feedback = {
      instruction: 'Try again',
      data: { limit: 0, include: false },
    };
    expect(prompts.nodeStart({ feedback })).toBe(JSON.stringify(feedback));
  });

  it('omits absent inputs without dropping false, zero or null', () => {
    expect(prompts.nodeStart({ prompt: 'Check' })).toBe('Check');
    for (const input of [false, 0, null]) {
      expect(prompts.nodeStart({ prompt: 'Check', input })).toContain(
        '\n' + JSON.stringify(input) + '\n',
      );
    }
  });

  it('compacts JSON while keeping whitespace within user values', () => {
    const input = { body: '  first\n second   line  ' };
    const result = { labels: ['a b', 'c'] };
    const outputSchema = { type: 'object', required: ['name'] };
    const message = prompts.nodeStart({
      input,
      previous: { node: 'first', result },
      prompt: 'p',
    });
    expect(
      prompts.nodeSystem({ workflow: 'w', node: 'n', output: outputSchema }),
    ).toContain(JSON.stringify(outputSchema));
    for (const value of [input, result]) {
      expect(message).toContain(`\n${JSON.stringify(value)}\n`);
    }
  });

  it('separates node metadata from the message and leads with the rendered prompt', () => {
    const text = prompts.nodeStart({
      input: { pr: 'https://example.com/pr/1' },
      prompt: 'Review this PR',
    });

    const system = prompts.nodeSystem({
      workflow: 'PR review',
      node: 'Review',
    });
    expect(system).toContain('"workflow":"PR review","node":"Review"');
    expect(text).not.toContain('PR review');
    expect(text.startsWith('Review this PR')).toBe(true);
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
      input: 'PROJ-123',
      prompt: 'p',
    });

    expect(text).toContain('PROJ-123');
    expect(text).not.toContain('"PROJ-123"');
    expect(prompts.nodeSystem({ workflow: 'w', node: 'n' })).toContain(
      'Output: plain text',
    );
  });

  it('includes previous node name along with result if available', () => {
    const text = prompts.nodeStart({
      input: 'x',
      previous: { node: 'Review', result: { mine: true, summary: 'Summary' } },
      prompt: 'p',
    });

    expect(text).toContain('Review');
    expect(text).toContain('Summary');
  });

  it('omits the section if no previous result exists', () => {
    const withPrevious = prompts.nodeStart({
      input: 'x',
      previous: { node: 'Before', result: 'r' },
      prompt: 'p',
    });
    const without = prompts.nodeStart({
      input: 'x',
      prompt: 'p',
    });

    expect(without.split('\n## ').length).toBe(
      withPrevious.split('\n## ').length - 1,
    );
  });

  it('shows how to retrieve a round without including a history in the prompt', () => {
    const system = prompts.nodeSystem({
      workflow: 'w',
      node: 'n',
      output: { type: 'object', properties: { mine: { type: 'boolean' } } },
      inLoop: true,
    });
    expect(system).toContain('"mine"');
    expect(system).toContain('complete result each round');
    expect(system).toContain('yes-chef help task');
    expect(system).toContain('read its files locally');
    expect(system).toContain('Preserve unrelated content');
    expect(system).not.toContain('--history');
    expect(prompts.nodeSystem({ workflow: 'w', node: 'n' })).not.toContain(
      'yes-chef help task',
    );
    expect(
      prompts.nodeStart({
        input: 'x',
        prompt: 'Initial task',
        roundInput: 'Edit\nwith care',
      }),
    ).toBe(
      'Initial task\n\n## Input\nx\n\n## Current request\nEdit\nwith care',
    );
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

describe('user messages', () => {
  it('keeps user text intact and limits context to this message', () => {
    const text = '  use these\npreserve indentation  ';
    expect(prompts.message({ text, workflows: [], attachments: [] })).toBe(
      text,
    );
    const message = prompts.message({
      text,
      workflows: [{ id: 'demo', name: 'Demo' }],
      attachments: ['/work/notes 1.txt', '/work/notes 2.txt'],
    });
    expect(message).toBe(
      [
        text,
        'Selected workflows:\n- Demo (ID: demo)',
        '## Attached files',
        '- /work/notes 1.txt\n- /work/notes 2.txt',
        'Read these files locally before replying. Edit copies only.',
      ].join('\n\n'),
    );
    expect(prompts.message({ text })).toBe(text);
  });

  it('keeps selection IDs and names in the user message', () => {
    const text = prompts.message({
      text: 'Use these',
      workflows: [
        { id: 'pr-review', name: 'PR review' },
        { id: 'deploy', name: 'Deploy' },
      ],
    });
    expect(text).toContain('PR review (ID: pr-review)');
    expect(text).toContain('Deploy (ID: deploy)');
  });
});
