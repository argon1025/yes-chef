import { describe, expect, it } from 'vitest';
import { schemaRows } from './schema-rows';

describe('schemaRows', () => {
  it('creates a single line for each property with name, display name, type, and required status in order', () => {
    expect(
      schemaRows({
        type: 'object',
        properties: {
          chatId: { type: 'string', title: '채팅방 ID' },
          count: { type: 'integer' },
        },
        required: ['chatId'],
      }),
    ).toEqual([
      { name: 'chatId', title: '채팅방 ID', type: 'string', required: true },
      { name: 'count', type: 'integer', required: false },
    ]);
  });

  it.each([
    ['missing type', undefined],
    ['missing properties', { type: 'object' }],
    ['non-object property', { type: 'object', properties: ['a'] }],
    ['null property', { type: 'object', properties: null }],
  ])('%s is an empty list', (_name, schema) => {
    expect(schemaRows(schema)).toEqual([]);
  });

  it('reads the property without specifying type at the top level', () => {
    expect(schemaRows({ properties: { a: { type: 'string' } } })).toEqual([
      { name: 'a', type: 'string', required: false },
    ]);
  });

  it('if the property type is not an object, shows only name and required status, and does not show type', () => {
    expect(
      schemaRows({
        type: 'object',
        properties: { any: true, odd: 'string', none: null, list: [] },
        required: ['any'],
      }),
    ).toEqual([
      { name: 'any', type: null, required: true },
      { name: 'odd', type: null, required: false },
      { name: 'none', type: null, required: false },
      { name: 'list', type: null, required: false },
    ]);
  });

  it('a property without a type has unknown type', () => {
    expect(schemaRows({ properties: { a: { title: 'A' } } })).toEqual([
      { name: 'a', title: 'A', type: null, required: false },
    ]);
  });

  it('when type has multiple values, they are joined with |', () => {
    expect(
      schemaRows({ properties: { a: { type: ['string', 'null'] } } }),
    ).toEqual([{ name: 'a', type: 'string | null', required: false }]);
  });

  it('discards non-string values from type array, and if nothing remains, the type is unknown', () => {
    expect(
      schemaRows({
        properties: { a: { type: ['number', 3] }, b: { type: [1] } },
      }),
    ).toEqual([
      { name: 'a', type: 'number', required: false },
      { name: 'b', type: null, required: false },
    ]);
  });

  it('when enum is specified, lists available values as JSON joined with |', () => {
    expect(
      schemaRows({
        properties: {
          level: { type: 'string', enum: ['low', 'high'] },
          size: { enum: [1, 2, null] },
        },
      }),
    ).toEqual([
      { name: 'level', type: '"low" | "high"', required: false },
      { name: 'size', type: '1 | 2 | null', required: false },
    ]);
  });

  it('an empty enum follows the type', () => {
    expect(
      schemaRows({ properties: { a: { type: 'string', enum: [] } } }),
    ).toEqual([{ name: 'a', type: 'string', required: false }]);
  });

  it('an empty display name is treated as absent', () => {
    expect(
      schemaRows({ properties: { a: { type: 'string', title: '  ' } } }),
    ).toEqual([{ name: 'a', type: 'string', required: false }]);
  });

  it('ignores values that are not an array or text', () => {
    expect(
      schemaRows({
        properties: { a: { type: 'string' }, b: { type: 'string' } },
        required: 'a',
      }),
    ).toEqual([
      { name: 'a', type: 'string', required: false },
      { name: 'b', type: 'string', required: false },
    ]);
    expect(
      schemaRows({ properties: { b: { type: 'string' } }, required: [1, 'b'] }),
    ).toEqual([{ name: 'b', type: 'string', required: true }]);
  });
});
