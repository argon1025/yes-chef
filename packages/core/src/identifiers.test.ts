import { describe, expect, it } from 'vitest';
import { splitUse, useOf, USE_PATTERN } from '@yes-chef/workflow';

describe('splitUse', () => {
  it('splits by plugin ID and name', () => {
    expect(splitUse('telegram/send-message')).toEqual({
      plugin: 'telegram',
      name: 'send-message',
    });
  });

  it.each([
    ['missing slash', 'telegram'],
    ['two slashes', 'telegram/send/message'],
    ['empty plugin ID', '/send-message'],
    ['empty name', 'telegram/'],
    ['invalid ID character', 'tele gram/send-message'],
    ['parent directory', '../send-message'],
    ['empty string', ''],
  ])('is null if %s', (_, use) => {
    expect(splitUse(use)).toBeNull();
  });
});

describe('useOf', () => {
  it('joins plugin ID and name with a slash', () => {
    expect(useOf('chef-core', 'notify')).toBe('chef-core/notify');
  });

  it('can be reverted with splitUse', () => {
    expect(splitUse(useOf('jira', 'my-issues'))).toEqual({
      plugin: 'jira',
      name: 'my-issues',
    });
  });
});

describe('splitUse', () => {
  it('splits {plugin ID}/{name}', () => {
    expect(splitUse('telegram/send-message')).toEqual({
      plugin: 'telegram',
      name: 'send-message',
    });
  });

  it.each(['telegram', 'telegram/', '/send', 'a/b/c', '../send', 'a b/c'])(
    'malformed %j returns null',
    (use) => {
      expect(splitUse(use)).toBeNull();
      expect(USE_PATTERN.test(use)).toBe(false);
    },
  );
});
