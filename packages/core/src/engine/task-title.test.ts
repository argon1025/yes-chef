import { describe, expect, it } from 'vitest';
import { localMinute } from './local-time.js';
import {
  cleanTitle,
  initialTitle,
  inputText,
  titleUpdate,
} from './task-title.js';

describe('localMinute', () => {
  it('formats local time to YYYY-MM-DD HH:mm', () => {
    // The date is generated in local time and produces the same text regardless of time zone.
    expect(localMinute(new Date(2026, 11, 13, 15, 52, 59))).toBe(
      '2026-12-13 15:52',
    );
  });

  it('pads single digit with zero', () => {
    expect(localMinute(new Date(2027, 0, 5, 9, 7))).toBe('2027-01-05 09:07');
  });
});

describe('initialTitle', () => {
  const at = new Date(2026, 11, 13, 15, 52);

  it('appends created timestamp to workflow name', () => {
    expect(initialTitle({ id: 'dev', name: 'Development' }, at)).toBe(
      'Development 2026-12-13 15:52',
    );
  });

  it('returns workflow ID if workflow name is empty', () => {
    expect(initialTitle({ id: 'dev', name: '' }, at)).toBe(
      'dev 2026-12-13 15:52',
    );
    expect(initialTitle({ id: 'dev', name: ' \n ' }, at)).toBe(
      'dev 2026-12-13 15:52',
    );
  });

  it('replaces newlines and consecutive spaces in name with a single space', () => {
    expect(initialTitle({ id: 'dev', name: ' PR\n  review ' }, at)).toBe(
      'PR review 2026-12-13 15:52',
    );
  });
});

describe('cleanTitle', () => {
  it('replaces newlines and consecutive spaces with a single space and trims leading and trailing spaces', () => {
    expect(cleanTitle('  PROJ-123\r\nPayment   bug\tfix  ')).toBe(
      'PROJ-123 Payment bug fix',
    );
  });

  it('truncates to 120 characters if longer', () => {
    expect(cleanTitle('가'.repeat(150))).toBe('가'.repeat(120));
    expect(cleanTitle('가'.repeat(120))).toBe('가'.repeat(120));
  });

  it('cuts title without splitting characters in half', () => {
    const title = cleanTitle('😀'.repeat(130));
    expect(Array.from(title)).toHaveLength(120);
    expect(title).toBe('😀'.repeat(120));
  });

  it('removes trailing spaces if cut occurs at a space', () => {
    expect(cleanTitle(`${'가'.repeat(119)} 나`)).toBe('가'.repeat(119));
  });
});

describe('titleUpdate', () => {
  it('returns the cleaned title', () => {
    expect(titleUpdate({ title: ' PROJ-1\ntask ' })).toBe('PROJ-1 task');
  });

  it('keeps original if title is missing or becomes empty after cleaning', () => {
    expect(titleUpdate({})).toBeNull();
    expect(titleUpdate({ title: undefined })).toBeNull();
    expect(titleUpdate({ title: '' })).toBeNull();
    expect(titleUpdate({ title: ' \n\t ' })).toBeNull();
  });

  it.each([
    ['non-object value', 'Title'],
    ['null', null],
    ['array', ['Title']],
  ])('throws without handling %s', (_name, value) => {
    expect(() => titleUpdate(value)).toThrow(/Pass task updates/);
  });

  it.each([
    ['number', 3],
    ['null', null],
    ['object', { text: 'Title' }],
  ])('throws if title is %s', (_name, title) => {
    expect(() => titleUpdate({ title })).toThrow('Task title must be a string');
  });
});

describe('inputText', () => {
  it('returns text unchanged when input schema is missing', () => {
    expect(inputText('PROJ-1\nDescription')).toBe('PROJ-1\nDescription');
  });

  it('converts non-text values to single-line JSON string', () => {
    expect(inputText({ pr: 'x', n: [1, 2] })).toBe('{"pr":"x","n":[1,2]}');
    expect(inputText(3)).toBe('3');
    expect(inputText(false)).toBe('false');
  });

  it('null or absent values are empty strings', () => {
    expect(inputText(null)).toBe('');
    expect(inputText(undefined)).toBe('');
  });
});
