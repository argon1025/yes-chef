import { describe, expect, it } from 'vitest';
import { displayValue, jsonText, parseJsonText } from './json';

describe('parseJsonText', () => {
  it('reads text as value', () => {
    expect(parseJsonText('{"a": [1, true]}')).toEqual({
      ok: true,
      value: { a: [1, true] },
    });
    expect(parseJsonText(' "text" ')).toEqual({ ok: true, value: 'text' });
  });

  it('keeps null if empty, requires value otherwise', () => {
    expect(parseJsonText('  ')).toEqual({ ok: true, value: undefined });
    expect(parseJsonText('', { required: true })).toEqual({
      ok: false,
      problem: 'empty',
    });
  });

  it('returns error and reason if not JSON', () => {
    const parsed = parseJsonText('{a: 1}');

    expect(parsed).toMatchObject({ ok: false, problem: 'syntax' });
    expect(parsed.ok ? '' : parsed.detail).not.toBe('');
  });

  it('returns error if not an object', () => {
    expect(parseJsonText('[1]', { object: true })).toEqual({
      ok: false,
      problem: 'object',
    });
    expect(parseJsonText('{}', { object: true })).toEqual({
      ok: true,
      value: {},
    });
  });
});

describe('jsonText', () => {
  it('formats value nicely, returns empty string if absent', () => {
    expect(jsonText({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(jsonText(undefined)).toBe('');
    expect(jsonText(null)).toBe('null');
  });
});

it('distinguishes quotes between original and displayed JSON', () => {
  expect(jsonText('string')).toBe('"string"');
  expect(displayValue('string')).toBe('string');
});
describe('displayValue', () => {
  it('keeps text as is, formats other values as indented JSON', () => {
    expect(displayValue('literal')).toBe('literal');
    expect(displayValue({ a: [1] })).toBe('{\n  "a": [\n    1\n  ]\n}');
    expect(displayValue(null)).toBe('null');
  });
});
