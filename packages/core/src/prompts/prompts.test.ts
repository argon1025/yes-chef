import { BUILTIN_REFS } from '../workflow/types.js';
import { describe, expect, it } from 'vitest';
import { LANGUAGES } from '../languages.js';
import { prompts } from './index.js';

const bundles = LANGUAGES.map((code) => [code, prompts(code)] as const);
const ko = prompts('ko');
const en = prompts('en');

describe('prompts', () => {
  it('returns different text based on language', () => {
    expect(ko.stopReminder()).not.toBe(en.stopReminder());
    expect(ko.stopReminder()).toMatch(/[가-힣]/);
    expect(en.stopReminder()).not.toMatch(/[가-힣]/);
    expect(ko.toolDenied()).toMatch(/[가-힣]/);
    expect(en.toolDenied()).not.toMatch(/[가-힣]/);
    expect(ko.listToolDenied()).toMatch(/[가-힣]/);
    expect(en.listToolDenied()).not.toMatch(/[가-힣]/);
  });

  it.each(bundles)('%s: declares both commands in the rule', (_name, p) => {
    const text = p.system({});

    expect(text).toContain('yes-chef done');
    expect(text).toContain('yes-chef ask');
    expect(text).toContain('yes-chef task');
  });

  it('A2UI instructions only append to system prompt when passed', () => {
    expect(ko.system({})).not.toContain('A2UI');
    expect(ko.system({ a2uiSnippet: '<<format instructions>>' })).toContain(
      'A2UI',
    );
    expect(ko.system({ a2uiSnippet: '<<format instructions>>' })).toContain(
      '<<format instructions>>',
    );
  });

  it.each(bundles)(
    '%s: declares both commands in the request phrase',
    (_name, p) => {
      expect(p.stopReminder()).toContain('yes-chef done');
      expect(p.stopReminder()).toContain('yes-chef ask');
    },
  );
});

describe('nodeStart', () => {
  it('holds workflow, node, input, and prompt', () => {
    const text = ko.nodeStart({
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

  it('keeps user prompt unchanged regardless of language', () => {
    const info = {
      workflow: 'w',
      node: 'n',
      input: 'input',
      prompt: 'Review this PR',
    };

    expect(en.nodeStart(info)).toContain('Review this PR');
  });

  it('keeps text input without quotes as is', () => {
    const text = ko.nodeStart({
      workflow: 'w',
      node: 'n',
      input: 'PROJ-123',
      prompt: 'p',
    });

    expect(text).toContain('PROJ-123');
    expect(text).not.toContain('"PROJ-123"');
  });

  it('includes previous node name along with result if available', () => {
    const text = ko.nodeStart({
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
    const withPrevious = ko.nodeStart({
      workflow: 'w',
      node: 'n',
      input: 'x',
      previous: { node: 'Before', result: 'r' },
      prompt: 'p',
    });
    const without = ko.nodeStart({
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
    const text = ko.nodeStart({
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
    expect(text).toContain('yes-chef done');
  });
});

describe('list', () => {
  it.each(bundles)('%s: item is defined as id, title, data', (_name, p) => {
    const text = p.listSystem();

    expect(text).toContain('yes-chef done');
    expect(text).toContain('"title"');
    expect(text).toContain('"data"');
    expect(text).not.toContain('"input"');
  });

  it('informs workflow input schema if no connection exists', () => {
    const text = ko.listStart({
      workflow: 'PR review',
      inputSchema: { type: 'object', properties: { pr: { type: 'string' } } },
      prompt: 'Find PRs waiting for review',
    });

    expect(text).toContain('data');
    expect(text).toContain('"pr"');
    expect(text).toContain('Find PRs waiting for review');
  });

  it.each(bundles)(
    '%s: if trigger has connection with data input, returns connection and input schema',
    (_name, p) => {
      const text = p.listStart({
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
    },
  );
});

describe('reason', () => {
  it.each(bundles)(
    '%s: includes rationale and details from plugin and plugin profile',
    (_name, p) => {
      const { reason } = p;
      const use = 'telegram/send';
      for (const text of [
        reason.pluginNodeMissing(use),
        reason.pluginSourceMissing(use),
        reason.pluginFailed(use),
        reason.profileNotChosen(use),
      ]) {
        expect(text).toContain(use);
      }
      for (const text of [
        reason.pluginInput(use, ['/text must be string']),
        reason.pluginOutput(use, ['/text must be string']),
        reason.pluginParams(use, ['/text must be string']),
        reason.pluginItems(use, '/text must be string'),
      ]) {
        expect(text).toContain(use);
        expect(text).toContain('/text must be string');
      }
      expect(reason.profileMissing('profile_1')).toContain('profile_1');
      expect(reason.profileMismatch('profile_1', use)).toContain('profile_1');
      expect(reason.profileMismatch('profile_1', use)).toContain(use);
      expect(reason.profileUnreadable('profile_1')).toContain('profile_1');
    },
  );

  it('returns different text per language', () => {
    expect(ko.reason.pluginNodeMissing('a/b')).toMatch(/[가-힣]/);
    expect(en.reason.pluginNodeMissing('a/b')).not.toMatch(/[가-힣]/);
    expect(en.reason.profileUnreadable('profile_1')).not.toMatch(/[가-힣]/);
  });
});

describe('notification', () => {
  it('creates title and content for each task', () => {
    const base = { workflow: 'PR review', node: 'Review', task: 'PR-12' };
    const kinds = [
      'question',
      'approval',
      'review',
      'error',
      'undeclared',
    ] as const;

    const bodies = kinds.map((kind) => {
      const { title, body } = ko.notification(kind, base);
      expect(title).toContain('PR-12');
      expect(body).toContain('Review');
      return body;
    });

    expect(new Set(bodies).size).toBe(kinds.length);
  });

  it.each(bundles)('%s: title is [workflow name] task title', (_name, p) => {
    const { title } = p.notification('question', {
      workflow: 'Development',
      node: 'Implementation',
      task: 'PAY-12 task',
    });

    expect(title).toBe('[Development] PAY-12 task');
  });

  it.each(bundles)(
    '%s: if task title starts with workflow name, uses only task title to avoid overlap',
    (_name, p) => {
      const title = (task: string) =>
        p.notification('review', {
          workflow: 'Development',
          node: 'Implementation',
          task,
        }).title;

      expect(title('Development 2026-12-13 15:52')).toBe(
        'Development 2026-12-13 15:52',
      );
      expect(title('Development')).toBe('Development');
      // Titles that start with the same character are appended as-is, prefixed with the title
      expect(title('DevelopmentOps meeting')).toBe(
        '[Development] DevelopmentOps meeting',
      );
    },
  );

  it('inserts text left in the task into error notification', () => {
    const { body } = ko.notification('error', {
      workflow: 'w',
      node: 'n',
      task: 't',
      message: 'Usage limit',
    });

    expect(body).toContain('Usage limit');
  });
});

describe('rejection', () => {
  it.each(bundles)('%s: adds details for rejected reason', (_name, p) => {
    expect(p.rejection.notJson('Unexpected token')).toContain(
      'Unexpected token',
    );
    const itemInput = p.rejection.itemInput('PR-7', ['/pr must be string']);
    expect(itemInput).toContain('PR-7');
    expect(itemInput).toContain('/pr must be string');
    expect(p.rejection.listAsk()).toContain('yes-chef done');
  });

  it('returns different text based on language', () => {
    expect(ko.rejection.listAsk()).toMatch(/[가-힣]/);
    expect(en.rejection.listAsk()).not.toMatch(/[가-힣]/);
    expect(en.rejection.notJson('x')).not.toMatch(/[가-힣]/);
  });

  it.each(bundles)(
    '%s: if item is incorrect, prompts to fix data',
    (_name, p) => {
      expect(p.rejection.itemInput('PR-7', ['x'])).toContain('data');
    },
  );
});

describe('workflow assistant', () => {
  it.each(bundles)(
    '%s: includes query and save commands, available agents, omits node declaration rules',
    (_name, p) => {
      const text = p.chatSystem({ agents: ['claude', 'codex'] });

      for (const command of [
        'yes-chef workflow schema',
        'yes-chef plugins',
        'yes-chef workflows',
        'yes-chef workflow <',
        'yes-chef workflow validate',
        'yes-chef workflow save',
        'yes-chef profiles',
        'yes-chef profile save',
        'yes-chef tasks --workflow',
        '--events',
        '--after',
        '--limit',
        'yes-chef trigger',
        'chef-core/set-title',
        ...BUILTIN_REFS,
        'pauseAfter',
        '"format": "password"',
        "<<'EOF'",
      ]) {
        expect(text).toContain(command);
      }
      expect(text).toContain('`claude`, `codex`');
      expect(text).not.toContain('yes-chef done');
      expect(text).not.toContain('yes-chef ask');
      expect(text).not.toContain('A2UI');
    },
  );

  it('returns different text based on language', () => {
    expect(ko.chatSystem({ agents: [] })).toMatch(/[가-힣]/);
    expect(en.chatSystem({ agents: [] })).not.toMatch(/[가-힣]/);
  });

  it.each(bundles)(
    '%s: sets ID and name in target workflow text',
    (_name, p) => {
      const text = p.chatTargets([
        { id: 'pr-review', name: 'PR review' },
        { id: 'deploy', name: 'Deploy' },
      ]);

      expect(text).toContain('pr-review');
      expect(text).toContain('PR review');
      expect(text).toContain('deploy');
    },
  );

  it.each(bundles)(
    '%s: alert title uses conversation title and includes details for errors and approval',
    (_name, p) => {
      const done = p.chatNotification('done', { chat: 'Create review' });
      const error = p.chatNotification('error', {
        chat: 'Create review',
        message: 'Usage limit',
      });
      const approval = p.chatNotification('approval', {
        chat: 'Create review',
        tool: 'Bash',
      });

      expect([done.title, error.title, approval.title]).toEqual([
        'Create review',
        'Create review',
        'Create review',
      ]);
      expect(error.body).toContain('Usage limit');
      expect(approval.body).toContain('Bash');
      expect(new Set([done.body, error.body, approval.body]).size).toBe(3);
    },
  );

  it.each(bundles)(
    '%s: adds details to empty secret and closed process reason',
    (_name, p) => {
      const missing = p.reason.profileSecretMissing('profile_1', ['token']);
      expect(missing).toContain('profile_1');
      expect(missing).toContain('token');
      expect(p.reason.chatClosed('signal 9')).toContain('signal 9');
      expect(p.reason.chatClosed(null)).not.toBe('');
    },
  );
});
