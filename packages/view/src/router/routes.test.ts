import { describe, expect, it } from 'vitest';
import { formatRoute, parseRoute, type Route } from './routes';

describe('parseRoute', () => {
  it.each(['', '#', '#/'])(
    'empty address %j opens the workflow creation screen',
    (hash) => {
      expect(parseRoute(hash)).toEqual({ name: 'home' });
    },
  );

  it('ignores query parameters outside task lists', () => {
    expect(parseRoute('#/?task=t1')).toEqual({ name: 'home' });
    expect(parseRoute('#/workflows/w?task=t1')).toEqual({
      name: 'workflow',
      id: 'w',
    });
  });

  it('returns to open a new editor when adding a workflow', () => {
    expect(parseRoute('#/new')).toEqual({ name: 'workflow-new' });
  });

  it('opens in detail mode for a workflow with ID new', () => {
    expect(parseRoute('#/workflows/new')).toEqual({
      name: 'workflow',
      id: 'new',
    });
  });

  it('returns the detail of a workflow with just the workflow ID', () => {
    expect(parseRoute('#/workflows/pr-review')).toEqual({
      name: 'workflow',
      id: 'pr-review',
    });
  });

  it.each(['tasks', 'history'] as const)(
    'opens a %s list and its task page',
    (list) => {
      expect(parseRoute('#/workflows/review/' + list)).toEqual({
        name: 'workflow-tasks',
        id: 'review',
        list,
      });
      expect(parseRoute('#/workflows/review/' + list + '/t1')).toEqual({
        name: 'task',
        id: 'review',
        task: 't1',
        list,
      });
    },
  );

  it('returns edit as editor for workflow', () => {
    expect(parseRoute('#/workflows/pr-review/edit')).toEqual({
      name: 'workflow-edit',
      id: 'pr-review',
    });
  });

  it('opens settings screen', () => {
    expect(parseRoute('#/settings')).toEqual({ name: 'settings' });
  });

  it('opens plugin list', () => {
    expect(parseRoute('#/plugins')).toEqual({ name: 'plugins' });
    expect(parseRoute('#/plugins/')).toEqual({ name: 'plugins' });
  });

  it('round-trips a store filter and de-duplicates plugin IDs', () => {
    const route: Route = {
      name: 'plugins',
      store: {
        market: 'official',
        ids: ['slack', 'telegram'],
        search: 'bot & 알림',
      },
    };
    expect(parseRoute(formatRoute(route) + '&plugin=slack&plugin=')).toEqual(
      route,
    );
    expect(parseRoute('#/plugins?plugin=telegram')).toEqual({
      name: 'plugins',
    });
    expect(parseRoute('#/plugins?store=')).toEqual({
      name: 'plugins',
      store: { ids: [] },
    });
  });

  it('shows plugin details when plugin ID is entered', () => {
    expect(parseRoute('#/plugins/telegram')).toEqual({
      name: 'plugin',
      id: 'telegram',
    });
  });

  it('decodes encoded plugin ID and returns it', () => {
    expect(parseRoute('#/plugins/my%20plugin')).toEqual({
      name: 'plugin',
      id: 'my plugin',
    });
  });

  it('workflow assistant opens new conversation and one conversation', () => {
    expect(parseRoute('#/chats')).toEqual({ name: 'chats' });
    expect(parseRoute('#/chats/')).toEqual({ name: 'chats' });
    expect(parseRoute('#/chats?repair=')).toEqual({ name: 'chats' });
    expect(parseRoute('#/chats/c-1?repair=dev')).toEqual({
      name: 'chat',
      id: 'c-1',
    });
    expect(parseRoute('#/chats/c-1')).toEqual({ name: 'chat', id: 'c-1' });
    expect(parseRoute('#/chats/c%2F1')).toEqual({ name: 'chat', id: 'c/1' });
  });

  it('ignores trailing slash', () => {
    expect(parseRoute('#/settings/')).toEqual({ name: 'settings' });
    expect(parseRoute('#/workflows/a/edit/')).toEqual({
      name: 'workflow-edit',
      id: 'a',
    });
  });

  it('decodes encoded ID and returns it', () => {
    expect(parseRoute('#/workflows/a%20b/tasks/t%2F1')).toEqual({
      name: 'task',
      list: 'tasks',
      id: 'a b',
      task: 't/1',
    });
  });

  it.each([
    '#/nope',
    '#/workflows',
    '#/workflows/a/b',
    '#/workflows/a/tasks/t/extra',
    '#/workflows/a/edit/more',
    '#/settings/more',
    '#/plugins/telegram/more',
    '#/plugins/%E0%A4%A',
    '#/chats/c-1/more',
    '#settings',
    '#/workflows/%E0%A4%A',
    '#/nope?task=t1',
  ])('treats unknown address %j as full path', (hash) => {
    expect(parseRoute(hash)).toEqual({ name: 'home' });
  });
});

describe('formatRoute', () => {
  it('creates address per screen', () => {
    expect(formatRoute({ name: 'home' })).toBe('#/');
    expect(formatRoute({ name: 'workflow-new' })).toBe('#/new');
    expect(formatRoute({ name: 'workflow', id: 'pr-review' })).toBe(
      '#/workflows/pr-review',
    );
    expect(
      formatRoute({ name: 'task', list: 'tasks', id: 'pr-review', task: 't1' }),
    ).toBe('#/workflows/pr-review/tasks/t1');
    expect(formatRoute({ name: 'workflow-edit', id: 'pr-review' })).toBe(
      '#/workflows/pr-review/edit',
    );
    expect(formatRoute({ name: 'settings' })).toBe('#/settings');
    expect(formatRoute({ name: 'plugins' })).toBe('#/plugins');
    expect(formatRoute({ name: 'plugin', id: 'telegram' })).toBe(
      '#/plugins/telegram',
    );
    expect(formatRoute({ name: 'chats' })).toBe('#/chats');
    expect(formatRoute({ name: 'chat', id: 'c-1' })).toBe('#/chats/c-1');
  });

  it('encodes special characters in ID', () => {
    expect(
      formatRoute({ name: 'task', list: 'tasks', id: 'a b', task: 't/1' }),
    ).toBe('#/workflows/a%20b/tasks/t%2F1');
    expect(formatRoute({ name: 'plugin', id: 'a/b' })).toBe('#/plugins/a%2Fb');
  });

  it.each<Route>([
    { name: 'home' },
    { name: 'workflow-new' },
    { name: 'workflow', id: 'x' },
    { name: 'task', list: 'tasks', id: 'x', task: 'y' },
    { name: 'workflow-tasks', id: 'x', list: 'tasks', node: '@a?b&c/d e' },
    { name: 'workflow-tasks', id: 'x', list: 'history' },
    { name: 'task', id: 'x', list: 'history', task: 't/?+&1' },
    { name: 'workflow-edit', id: 'x' },
    { name: 'settings' },
    { name: 'settings', section: 'plugins' },
    { name: 'plugins' },
    { name: 'plugin', id: 'telegram' },
    { name: 'plugin', id: 'a/b c' },
    { name: 'chats' },
    { name: 'chats', draft: { mode: 'repair', workflow: 'a/b c' } },
    { name: 'chats', draft: { mode: 'recover', workflow: 'broken' } },
    { name: 'chats', draft: { mode: 'improve', workflow: 'demo 1' } },
    { name: 'chat', id: 'c-1' },
    { name: 'chat', id: 'a/b c' },
  ])('opposite of parseRoute: %j', (route) => {
    expect(parseRoute(formatRoute(route))).toEqual(route);
  });
});
