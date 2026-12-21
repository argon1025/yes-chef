import { describe, expect, it } from 'vitest';
import type {
  TriggerDefinition,
  TriggerOn,
  WorkflowDefinition,
} from '@yes-chef/workflow';
import type { ValidateContext } from '../workflow/types.js';
import { checkTrigger, kindOf, TRIGGER_KINDS } from './index.js';
import type { TriggerCaller } from './types.js';

const manual: TriggerDefinition = { id: 'm', on: 'manual' };
const cli: TriggerDefinition = { id: 'c', on: 'cli' };
const cron: TriggerDefinition = { id: 'daily', on: 'cron', cron: '0 9 * * *' };
const from = { use: 'jira/my-issues' };

const CALLERS: TriggerCaller[] = ['ui', 'cli', 'schedule'];
const callersOf = (trigger: TriggerDefinition) =>
  CALLERS.filter((caller) => kindOf(trigger).accepts(trigger, caller));

describe('TRIGGER_KINDS', () => {
  it('keeps one module per start mode', () => {
    const ons: TriggerOn[] = ['manual', 'cron', 'cli'];

    expect(Object.keys(TRIGGER_KINDS).toSorted()).toEqual(ons.toSorted());
    for (const on of ons) expect(TRIGGER_KINDS[on].on).toBe(on);
  });

  it('returns the start mode module for kindOf', () => {
    expect(kindOf(cron)).toBe(TRIGGER_KINDS.cron);
    expect(kindOf({ ...manual, from })).toBe(TRIGGER_KINDS.manual);
  });

  it('can be called only by periodic start modes', () => {
    for (const trigger of [
      manual,
      cli,
      cron,
      { ...manual, from },
      { ...cron, from },
    ]) {
      expect(kindOf(trigger).accepts(trigger, 'schedule')).toBe(
        kindOf(trigger).schedule !== undefined,
      );
    }
  });
});

describe('can be called', () => {
  it('directly triggered tasks only show the screen regardless of list presence', () => {
    expect(callersOf(manual)).toEqual(['ui']);
    expect(callersOf({ ...manual, from })).toEqual(['ui']);
  });

  it('CLI calls only access CLI', () => {
    expect(callersOf(cli)).toEqual(['cli']);
  });

  it('Cron is called by app and can select from list in screen if available', () => {
    expect(callersOf(cron)).toEqual(['schedule']);
    expect(callersOf({ ...cron, from })).toEqual(['ui', 'schedule']);
  });
});

describe('input for trigger without list', () => {
  it('directly triggered and CLI calls pass request value unchanged', () => {
    for (const trigger of [manual, cli]) {
      expect(kindOf(trigger).resolveInput(trigger, { pr: 'x' })).toEqual({
        pr: 'x',
      });
    }
  });

  it('Cron passes fixed inputs as defined', () => {
    const fixed = { ...cron, input: { value: { pr: 'https://pr/1' } } };
    expect(TRIGGER_KINDS.cron.resolveInput(fixed, 'Value')).toEqual({
      pr: 'https://pr/1',
    });
    expect(TRIGGER_KINDS.cron.resolveInput(cron)).toBeUndefined();
  });

  it('Cron returns a cron expression definition', () => {
    expect(TRIGGER_KINDS.cron.schedule?.(cron)).toBe('0 9 * * *');
    expect(TRIGGER_KINDS.manual.schedule).toBeUndefined();
    expect(TRIGGER_KINDS.cli.schedule).toBeUndefined();
  });
});

describe('checkTrigger', () => {
  const definition: WorkflowDefinition = {
    version: 1,
    name: 'PR review',
    input: { type: 'object', required: ['pr'] },
    triggers: [],
    start: 'n1',
    nodes: [],
    edges: [],
  };
  const context: ValidateContext = {
    agents: ['claude'],
    pluginNodes: [],
    pluginSources: [],
    profiles: [],
    checkCron: (expression) =>
      expression === 'invalid expression' ? 'Unreadable' : null,
    checkTrigger: () => [],
  };

  it('Direct trigger and CLI calls keep showing nothing when list is empty', () => {
    expect(checkTrigger(manual, definition, context)).toEqual([]);
    expect(checkTrigger(cli, definition, context)).toEqual([]);
  });

  it('Starts checking start method and common checks together', () => {
    expect(
      checkTrigger(
        {
          ...cron,
          cron: 'invalid expression',
          each: 'new',
          from: { use: 'jira/my-issues' },
        },
        definition,
        context,
      ).map((issue) => [issue.level, issue.code]),
    ).toEqual([
      ['error', 'cron'],
      ['warning', 'unknown-plugin'],
    ]);
  });
});
