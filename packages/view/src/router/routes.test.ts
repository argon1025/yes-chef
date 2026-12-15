import { describe, expect, it } from 'vitest';
import { formatRoute, parseRoute, type Route } from './routes';

describe('parseRoute', () => {
  it.each(['', '#', '#/'])('empty address %j returns all', (hash) => {
    expect(parseRoute(hash)).toEqual({ name: 'home' });
  });

  it('the task for the dashboard address opens a task conversation on the dashboard', () => {
    expect(parseRoute('#/?task=t1')).toEqual({ name: 'home', task: 't1' });
    expect(parseRoute('#/?task=t%2F1')).toEqual({ name: 'home', task: 't/1' });
  });

  it('keeps from opening a task conversation if the dashboard task is empty', () => {
    expect(parseRoute('#/?task=')).toEqual({ name: 'home' });
    expect(parseRoute('#/?other=1')).toEqual({ name: 'home' });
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

  it('the task for the detail address opens a task conversation', () => {
    expect(parseRoute('#/workflows/pr-review?task=t1')).toEqual({
      name: 'workflow',
      id: 'pr-review',
      task: 't1',
    });
  });

  it('keeps from opening a task conversation if the task is empty', () => {
    expect(parseRoute('#/workflows/pr-review?task=')).toEqual({
      name: 'workflow',
      id: 'pr-review',
    });
  });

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
    expect(parseRoute('#/workflows/a%20b?task=t%2F1')).toEqual({
      name: 'workflow',
      id: 'a b',
      task: 't/1',
    });
  });

  it.each([
    '#/nope',
    '#/workflows',
    '#/workflows/a/b',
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
    expect(formatRoute({ name: 'home', task: 't1' })).toBe('#/?task=t1');
    expect(formatRoute({ name: 'workflow-new' })).toBe('#/new');
    expect(formatRoute({ name: 'workflow', id: 'pr-review' })).toBe(
      '#/workflows/pr-review',
    );
    expect(formatRoute({ name: 'workflow', id: 'pr-review', task: 't1' })).toBe(
      '#/workflows/pr-review?task=t1',
    );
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
    expect(formatRoute({ name: 'workflow', id: 'a b', task: 't/1' })).toBe(
      '#/workflows/a%20b?task=t%2F1',
    );
    expect(formatRoute({ name: 'plugin', id: 'a/b' })).toBe('#/plugins/a%2Fb');
    expect(formatRoute({ name: 'home', task: 't/1' })).toBe('#/?task=t%2F1');
  });

  it.each<Route>([
    { name: 'home' },
    { name: 'home', task: 'y' },
    { name: 'workflow-new' },
    { name: 'workflow', id: 'x' },
    { name: 'workflow', id: 'x', task: 'y' },
    { name: 'workflow-edit', id: 'x' },
    { name: 'settings' },
    { name: 'settings', section: 'plugins' },
    { name: 'plugins' },
    { name: 'plugin', id: 'telegram' },
    { name: 'plugin', id: 'a/b c' },
    { name: 'chats' },
    { name: 'chat', id: 'c-1' },
    { name: 'chat', id: 'a/b c' },
  ])('opposite of parseRoute: %j', (route) => {
    expect(parseRoute(formatRoute(route))).toEqual(route);
  });
});
