import { describe, expect, it } from 'vitest';
import {
  fieldText,
  readFieldText,
  schemaDefaults,
  schemaFields,
} from './schema';

describe('schemaFields', () => {
  it('reads property name, description, and required status for each', () => {
    const fields = schemaFields({
      type: 'object',
      properties: {
        chatId: { type: 'string', title: '채팅방 ID', description: '숫자' },
        text: { type: 'string' },
        note: { type: 'string', title: '  ' },
      },
      required: ['chatId'],
    });

    expect(fields).toEqual([
      {
        name: 'chatId',
        label: '채팅방 ID',
        hint: '숫자',
        required: true,
        kind: 'string',
      },
      { name: 'text', label: 'text', required: false, kind: 'string' },
      { name: 'note', label: 'note', required: false, kind: 'string' },
    ]);
  });

  it('selects input field type based on property type', () => {
    const kinds = schemaFields({
      type: 'object',
      properties: {
        token: { type: 'string', format: 'password' },
        url: { type: 'string', format: 'uri' },
        count: { type: 'number' },
        limit: { type: 'integer' },
        draft: { type: 'boolean' },
        mode: { enum: ['fast', 'slow', 3, null] },
        tags: { type: 'array', items: { type: 'string' } },
        extra: { type: 'object' },
        any: {},
        either: { type: ['string', 'null'] },
        shapes: { enum: [{ a: 1 }] },
        none: { enum: [] },
      },
    }).map((field) => [field.name, field.kind]);

    expect(Object.fromEntries(kinds)).toEqual({
      token: 'password',
      url: 'string',
      count: 'number',
      limit: 'integer',
      draft: 'boolean',
      mode: 'enum',
      tags: 'json',
      extra: 'json',
      any: 'json',
      either: 'json',
      shapes: 'json',
      none: 'json',
    });
  });

  it('keeps values exactly as in enum', () => {
    const [field] = schemaFields({
      type: 'object',
      properties: { mode: { type: 'string', enum: ['fast', 'slow'] } },
    });

    expect(field).toMatchObject({ kind: 'enum', options: ['fast', 'slow'] });
  });

  it.each([
    ['missing type', undefined],
    ['non-object root', { type: 'string' }],
    ['missing properties', { type: 'object' }],
  ])('omits the %s input', (_case, schema) => {
    expect(schemaFields(schema)).toEqual([]);
  });

  it('if property definition is not an object it is written as JSON', () => {
    expect(
      schemaFields({ type: 'object', properties: { flag: true } }),
    ).toEqual([{ name: 'flag', label: 'flag', required: false, kind: 'json' }]);
  });
});

describe('schemaDefaults', () => {
  it('keeps default values for non-secret properties', () => {
    expect(
      schemaDefaults({
        type: 'object',
        properties: {
          botToken: { type: 'string', format: 'password', default: 'x' },
          apiUrl: { type: 'string', default: 'https://api.telegram.org' },
          silent: { type: 'boolean', default: false },
          tags: { type: 'array', default: ['a'] },
          chatId: { type: 'string' },
        },
      }),
    ).toEqual({
      apiUrl: 'https://api.telegram.org',
      silent: false,
      tags: ['a'],
    });
  });

  it('if no format is specified it is an empty object', () => {
    expect(schemaDefaults(undefined)).toEqual({});
  });
});

describe('readFieldText', () => {
  it.each<[string, 'number' | 'integer', string, number | undefined]>([
    ['empty string has no value', 'number', '  ', undefined],
    ['parses numbers', 'number', ' 1.5 ', 1.5],
    ['parses integers', 'integer', '42', 42],
  ])('number field: %s', (_case, kind, text, value) => {
    expect(readFieldText(kind, text)).toEqual({ ok: true, value });
  });

  it('if not a number it is a number issue', () => {
    expect(readFieldText('number', 'ten')).toEqual({
      ok: false,
      problem: { code: 'number' },
    });
    expect(readFieldText('number', 'Infinity')).toMatchObject({ ok: false });
  });

  it('if a decimal is entered in integer field it is an integer issue', () => {
    expect(readFieldText('integer', '1.5')).toEqual({
      ok: false,
      problem: { code: 'integer' },
    });
  });

  it('JSON field is read as JSON and empty string means no value', () => {
    expect(readFieldText('json', '{"a": [1, true]}')).toEqual({
      ok: true,
      value: { a: [1, true] },
    });
    expect(readFieldText('json', '')).toEqual({ ok: true, value: undefined });
  });

  it('if not JSON it is a JSON issue with reason', () => {
    const read = readFieldText('json', '{');

    expect(read).toMatchObject({ ok: false, problem: { code: 'json' } });
    expect(
      !read.ok && read.problem.code === 'json' && read.problem.detail,
    ).toBeTruthy();
  });
});

describe('fieldText', () => {
  it('sets value to input field text', () => {
    expect(fieldText('number', 3)).toBe('3');
    expect(fieldText('integer', undefined)).toBe('');
    expect(fieldText('json', { a: 1 })).toBe('{\n  "a": 1\n}');
    expect(fieldText('json', 'text')).toBe('"text"');
    expect(fieldText('json', undefined)).toBe('');
  });
});

it('never sets a default for secrets regardless of enum or format', () => {
  const schema = {
    type: 'object',
    properties: {
      token: {
        type: 'string',
        format: 'password',
        enum: ['a', 'b'],
        default: 'a',
      },
      secret: { format: 'password', default: 'b' },
      nested: { format: 'password', type: 'object', default: { n: 1 } },
      host: { type: 'string', default: 'local' },
    },
  };
  expect(schemaDefaults(schema)).toEqual({ host: 'local' });
  expect(
    schemaFields(schema)
      .slice(0, 2)
      .map((f) => f.kind),
  ).toEqual(['password', 'password']);
});
