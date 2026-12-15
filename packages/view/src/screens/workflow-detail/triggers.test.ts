import { indexPlugins } from '../../plugins/model';
import type { TriggerDefinition } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { createT } from '../../i18n';
import { listTrigger, telegramPlugin } from '../../test/records';
import {
  cliCommand,
  invocation,
  splitTriggers,
  triggerName,
  triggerTitle,
} from './triggers';

const manual: TriggerDefinition = { id: 'manual', on: 'manual' };
const list: TriggerDefinition = {
  id: 'prs',
  on: 'manual',
  name: 'My PRs',
  from: { agent: { agent: 'claude', model: 'sonnet', prompt: 'Find PRs' } },
};
const cli: TriggerDefinition = { id: 'cli', on: 'cli' };
const cron: TriggerDefinition = {
  id: 'nightly',
  on: 'cron',
  cron: '0 3 * * *',
};
const cronList: TriggerDefinition = {
  id: 'reviews',
  on: 'cron',
  cron: '*/5 * * * *',
  from: { values: ['PR-1', 'PR-2'] },
};
/** Trigger using Telegram's new message data source (`telegram/new-messages`) without a display name. */
const plugin = listTrigger({ name: undefined });

const plugins = indexPlugins([telegramPlugin()]);

describe('invocation', () => {
  it('shows input field for direct triggers with no list, otherwise shows direct or cron triggers to select from', () => {
    expect(invocation(manual)).toBe('manual');
    expect(invocation(list)).toBe('list');
    expect(invocation(cronList)).toBe('list');
  });

  it('cannot trigger cron or CLI calls without a list from the screen', () => {
    expect(invocation(cron)).toBeNull();
    expect(invocation(cli)).toBeNull();
  });
});

describe('splitTriggers', () => {
  it('allows triggering direct triggers or cron with a list from screen, and informs of triggering methods for cron and CLI calls', () => {
    expect(splitTriggers([cron, manual, cli, list, cronList])).toEqual({
      invocable: [manual, list, cronList],
      info: [cron, cli, cronList],
    });
  });
});

describe('triggerName', () => {
  it('uses the display name and returns null without one, never the ID', () => {
    expect(triggerName(list)).toBe('My PRs');
    expect(triggerName(manual)).toBeNull();
    expect(triggerName({ ...manual, name: '  ' })).toBeNull();
  });

  it('returns the data source name as source if display name is missing, and unknown data source as no name', () => {
    expect(triggerName(plugin, plugins)).toBe('새 메시지');
    expect(triggerName(plugin)).toBeNull();
    expect(
      triggerName({ ...plugin, from: { use: 'jira/my-issues' } }, plugins),
    ).toBeNull();
    expect(triggerName({ ...plugin, name: '내 메시지' }, plugins)).toBe(
      '내 메시지',
    );
  });
});

describe('triggerTitle', () => {
  it('keeps the app language for how to call and name, and only the method if no name', () => {
    expect(triggerTitle(createT('ko'), list)).toBe('목록 선택 · My PRs');
    expect(triggerTitle(createT('en'), manual)).toBe('Manual input');
    expect(triggerTitle(createT('ko'), cronList)).toBe('목록 선택');
    expect(triggerTitle(createT('ko'), plugin, plugins)).toBe(
      '목록 선택 · 새 메시지',
    );
  });
});

describe('cliCommand', () => {
  it('creates CLI command to create a task with workflow ID', () => {
    expect(cliCommand('pr-review')).toBe('yes-chef trigger pr-review');
  });
});
