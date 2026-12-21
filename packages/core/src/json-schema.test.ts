import { describe, expect, it } from 'vitest';
import { fileSchema, hasFiles, producerSchema } from '@yes-chef/workflow';
import {
  checkOutputSchema,
  checkSchema,
  validateValue,
} from './json-schema.js';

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
    expect(errors).toEqual([
      {
        code: 'value-required',
        message: "(root) must have required property 'summary'",
        params: { path: ['summary'] },
      },
      {
        code: 'value-type',
        message: '/mine must be boolean',
        params: { path: ['mine'], types: ['boolean'] },
      },
    ]);
  });

  it('invalid top-level value returns position as (root)', () => {
    expect(validateValue({ type: 'string' }, 3)).toEqual([
      {
        code: 'value-type',
        message: '(root) must be string',
        params: { path: [], types: ['string'] },
      },
    ]);
  });

  it.each(['constructor', 'toString', '__proto__'])(
    'base property %s is not included in input',
    (key) => {
      expect(validateValue({ type: 'object', required: [key] }, {})).toEqual([
        expect.objectContaining({
          code: 'value-required',
          params: { path: [key] },
        }),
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

  it.each([
    [{ minLength: 3 }, 'x', 'value-min-length', { limit: 3 }],
    [{ maxLength: 1 }, 'aa', 'value-max-length', { limit: 1 }],
    [{ minItems: 1 }, [], 'value-min-items', { limit: 1 }],
    [{ maxItems: 1 }, [1, 2], 'value-max-items', { limit: 1 }],
    [{ minProperties: 1 }, {}, 'value-min-properties', { limit: 1 }],
    [{ maxProperties: 0 }, { a: true }, 'value-max-properties', { limit: 0 }],
    [{ additionalProperties: false }, { a: true }, 'value-properties', {}],
    [{ exclusiveMinimum: 3 }, 3, 'value-range', { limit: 3, comparison: '>' }],
    [{ maximum: 3 }, 4, 'value-range', { limit: 3, comparison: '<=' }],
    [{ multipleOf: 3 }, 4, 'value-multiple', { multiple: 3 }],
    [{ pattern: '^a' }, 'b', 'value-pattern', { pattern: '^a' }],
    [{ uniqueItems: true }, [1, 1], 'value-unique', {}],
    [{ enum: ['ok'] }, 'bad', 'value-choice', {}],
    [{ not: { type: 'string' } }, 'abc', 'value-rule', { rule: 'not' }],
  ] as const)(
    'reports %j as a constraint without serializing values',
    (rule, value, code, params) => {
      const errors = validateValue(
        { properties: { quantity: rule } },
        { quantity: value },
      );
      expect(errors).toEqual([
        {
          code,
          message: expect.stringContaining('/quantity'),
          params: { path: ['quantity'], ...params },
        },
      ]);
    },
  );

  it('preserves object keys, array indices and accepted types without parsing English errors', () => {
    const schema = {
      properties: {
        'a.b/c~': {
          type: 'array',
          items: { properties: { '0': { type: ['boolean', 'null'] } } },
        },
      },
    };
    const value = { 'a.b/c~': [{ '0': 'yes' }] };
    expect(validateValue(schema, value)).toMatchObject([
      {
        code: 'value-type',
        params: { path: ['a.b/c~', 0, '0'], types: ['boolean', 'null'] },
      },
    ]);
  });

  it('invalid schema returns schema issues instead of value', () => {
    const errors = validateValue({ type: 'strng' }, 'a');

    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      code: 'schema-invalid',
      message: expect.stringContaining('schema'),
    });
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

describe('file leaves in result schemas', () => {
  it('recognizes marked values in arbitrary object properties and homogeneous arrays', () => {
    const file = fileSchema();
    const shape = {
      type: 'array',
      items: { type: 'object', properties: { attachment: file } },
    };
    expect(hasFiles(shape)).toBe(true);
    expect(checkOutputSchema(shape)).toBeNull();
    const source = [{ attachment: { path: 'one.md' } }];
    expect(validateValue(producerSchema(shape), source)).toEqual([]);
    expect(validateValue(shape, source).length).toBeGreaterThan(0);
    const output = [{ attachment: { id: 'abc', path: 'one.md' } }];
    expect(validateValue(shape, output)).toEqual([]);
    expect(validateValue(producerSchema(shape), output).length).toBeGreaterThan(
      0,
    );
    expect(hasFiles({ type: 'object', properties: file.properties })).toBe(
      false,
    );
  });
  it('does not accept accidental, malformed or ambiguous metadata', () => {
    expect(checkOutputSchema({ examples: [fileSchema()] })).toBeNull();
    for (const bad of [
      { ...fileSchema(), required: [] },
      { type: 'array', 'x-yes-chef-type': 'file-list' },
      { oneOf: [fileSchema()] },
      { type: 'array', maxItems: 1, minItems: 2 },
    ]) {
      expect(checkOutputSchema(bad)).not.toBeNull();
    }
  });
});
