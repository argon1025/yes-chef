import { describe, expect, it } from 'vitest';
import { notifyContent } from './notify.js';

describe('notifyContent', () => {
  it('returns the title and content passed by the plugin', () => {
    expect(
      notifyContent({ title: 'Review complete', body: 'Two fixes' }),
    ).toEqual({
      title: 'Review complete',
      body: 'Two fixes',
    });
  });

  it('returns an empty string if no content is passed', () => {
    expect(notifyContent({ title: 'Done' })).toEqual({
      title: 'Done',
      body: '',
    });
    expect(notifyContent({ title: 'Done', body: undefined })).toEqual({
      title: 'Done',
      body: '',
    });
  });

  it.each([
    ['non-object value', 'Done'],
    ['null', null],
    ['missing title', { body: 'Body' }],
    ['non-string title', { title: 3 }],
    ['non-string body', { title: 'Done', body: { a: 1 } }],
  ])('throws without receiving %s', (_name, value) => {
    expect(() => notifyContent(value)).toThrow(/[Nn]otification/);
  });
});
