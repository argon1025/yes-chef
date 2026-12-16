import { describe, expect, it } from 'vitest';
import { pluginInput, pluginOutput } from './plugin.js';

const schema = {
  type: 'object',
  properties: {
    text: { type: 'string' },
    count: { type: 'number' },
    flag: { type: ['string', 'null'] },
  },
  required: ['text'],
};

describe('pluginInput', () => {
  it('returns the input unchanged', () => {
    expect(pluginInput(schema, { text: 'Hello', count: 2 })).toEqual({
      ok: true,
      value: { text: 'Hello', count: 2 },
    });
  });

  it.each([
    [3, '3'],
    [true, 'true'],
    [null, 'null'],
    [{ summary: 'Summary' }, '{"summary":"Summary"}'],
    [['a', 'b'], '["a","b"]'],
  ])(
    'converts non-text value %j to text %j in text property',
    (value, text) => {
      expect(pluginInput(schema, { text: value })).toEqual({
        ok: true,
        value: { text },
      });
    },
  );

  it('does not modify properties that accept only text or not in the schema', () => {
    expect(
      pluginInput(
        { type: 'object', properties: { text: { type: 'string' } } },
        { text: 'a', other: 3 },
      ),
    ).toEqual({ ok: true, value: { text: 'a', other: 3 } });
    expect(pluginInput(schema, { text: 'a', flag: 3 })).toMatchObject({
      ok: false,
    });
  });

  it('returns an error if the value still does not match the schema', () => {
    const result = pluginInput(schema, { count: 'many' });

    expect(result.ok).toBe(false);
    expect(result).toHaveProperty(
      'errors',
      expect.arrayContaining([
        expect.objectContaining({ message: expect.stringContaining('text') }),
        expect.objectContaining({ message: expect.stringContaining('/count') }),
      ]),
    );
  });
});

describe('pluginOutput', () => {
  const output = {
    type: 'object',
    properties: { id: { type: 'number' } },
    required: ['id'],
  };

  it('returns a value that matches the schema', () => {
    expect(pluginOutput(output, { id: 7 })).toEqual({
      ok: true,
      value: { id: 7 },
    });
  });

  it('converts to a JSON-serializable form for validation', () => {
    const at = new Date('2026-12-11T00:00:00.000Z');

    expect(pluginOutput({}, { at, skip: undefined })).toEqual({
      ok: true,
      value: { at: '2026-12-11T00:00:00.000Z' },
    });
    expect(pluginOutput({}, undefined)).toEqual({ ok: true, value: null });
  });

  it('returns an error if the value does not match the schema', () => {
    expect(pluginOutput(output, { id: '7' })).toEqual({
      ok: false,
      errors: [
        expect.objectContaining({ message: expect.stringContaining('/id') }),
      ],
    });
    expect(pluginOutput(output, undefined)).toMatchObject({ ok: false });
  });

  it('returns values not convertible to JSON', () => {
    const loop: Record<string, unknown> = {};
    loop['self'] = loop;

    expect(pluginOutput({}, loop)).toEqual({
      ok: false,
      errors: [
        expect.objectContaining({ message: expect.stringContaining('JSON') }),
      ],
    });
    expect(pluginOutput({}, 10n)).toMatchObject({ ok: false });
  });
});
