import { describe, expect, it } from 'vitest';
import { checkSchema, validateValue } from './json-schema.js';

const schema = {
  type: 'object',
  properties: { mine: { type: 'boolean' }, summary: { type: 'string' } },
  required: ['summary'],
};

describe('validateValue', () => {
  it('valid schema value returns empty array', () => {
    expect(validateValue(schema, { mine: true, summary: 'ok' })).toEqual([]);
  });

  it('returns position and reason for each error', () => {
    const errors = validateValue(schema, { mine: 'yes' });

    expect(errors).toHaveLength(2);
    expect(errors.join('\n')).toContain('/mine');
    expect(errors.join('\n')).toContain('summary');
  });

  it('invalid top-level value returns position as (root)', () => {
    expect(validateValue({ type: 'string' }, 3)).toEqual([
      '(root) must be string',
    ]);
  });

  it.each(['constructor', 'toString', '__proto__'])(
    'base property %s is not included in input',
    (key) => {
      expect(validateValue({ type: 'object', required: [key] }, {})).toEqual([
        expect.stringContaining(key),
      ]);
      expect(
        validateValue(
          { type: 'object', properties: { [key]: { type: 'string' } } },
          {},
        ),
      ).toEqual([]);
      expect(
        validateValue({ type: 'object', required: [key] }, { [key]: 'yes' }),
      ).toEqual([]);
    },
  );

  it('invalid schema returns schema issues instead of value', () => {
    const errors = validateValue({ type: 'strng' }, 'a');

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('schema');
  });
});

describe('checkSchema', () => {
  it('valid JSON Schema returns null', () => {
    expect(checkSchema(schema)).toBeNull();
  });

  it('returns reason if not an object', () => {
    expect(checkSchema('string')).toContain('object');
  });

  it('returns reason if invalid JSON Schema', () => {
    expect(checkSchema({ type: 'strng' })).not.toBeNull();
  });
});
