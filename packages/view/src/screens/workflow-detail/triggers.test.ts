import { indexPlugins } from '../../plugins/model';
import type { TriggerDefinition } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { createT } from '../../i18n';
import {
  listTrigger,
  telegramPlugin,
  workflowDefinition,
} from '../../test/records';
import { triggerEntries, triggerName } from './triggers';
import { cliCommand } from '../../workflow';

const manual: TriggerDefinition = { id: 'manual', on: 'manual' };
const list: TriggerDefinition = {
  id: 'prs',
  on: 'list',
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

describe('trigger entries', () => {
  it('keeps one entry per saved trigger and never infers a picker from a scheduled source', () => {
    const triggers = [cron, manual, cli, list, cronList];
    const entries = triggerEntries(
      workflowDefinition({ triggers }),
      plugins,
      createT('ko'),
    );
    expect(entries.map((e) => e.trigger)).toEqual(triggers);
    expect(entries.map((e) => e.id)).toEqual(
      triggers.map((t) => '@trigger:' + t.id),
    );
  });
  it('distinguishes unnamed and identically named triggers within each mode', () => {
    const triggers = [
      manual,
      { ...manual, id: 'second' },
      list,
      { ...list, id: 'other' },
    ];
    expect(
      triggerEntries(
        workflowDefinition({ triggers }),
        plugins,
        createT('ko'),
      ).map((e) => e.title),
    ).toEqual([
      '직접 입력 1',
      '직접 입력 2',
      'My PRs 1 · 목록 선택',
      'My PRs 2 · 목록 선택',
    ]);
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

it('puts the configured name above the action and falls back to source title or kind', () => {
  const entries = triggerEntries(
    workflowDefinition({ triggers: [manual, list, plugin, cronList] }),
    plugins,
    createT('ko'),
  );
  expect(entries.map((e) => [e.label, e.description])).toEqual([
    ['직접 입력', undefined],
    ['My PRs', '목록 선택'],
    ['새 메시지', '목록 선택'],
    ['Cron', undefined],
  ]);
});

describe('cliCommand', () => {
  it('creates CLI command to create a task with workflow ID', () => {
    expect(cliCommand('pr-review')).toBe('yes-chef trigger pr-review');
    expect(cliCommand('pr-review', 'deploy')).toBe(
      'yes-chef trigger pr-review --trigger deploy',
    );
    expect(cliCommand('-pr', 'deploy')).toBe(
      'yes-chef trigger --trigger deploy -- -pr',
    );
  });
});
