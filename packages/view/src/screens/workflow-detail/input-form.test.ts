import type { JsonSchema } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import { WHOLE_INPUT, initialDraft, inputForm, readInput } from './input-form';

const PR_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    pr: { type: 'string', title: 'PR 주소', description: 'https://로 시작' },
    count: { type: 'integer' },
    ratio: { type: 'number', title: '비율' },
    draft: { type: 'boolean', title: '초안' },
    mode: { enum: ['fast', 'slow'], title: '방식' },
  },
  required: ['pr', 'mode'],
};

describe('inputForm', () => {
  it('accepts multi-line text when input schema is missing or text-based', () => {
    expect(inputForm(undefined)).toEqual({ kind: 'text' });
    expect(inputForm({ type: 'string' })).toEqual({ kind: 'text' });
  });

  it('creates an input field for each property when all properties are text, number, boolean, or enum', () => {
    expect(inputForm(PR_SCHEMA)).toEqual({
      kind: 'fields',
      fields: [
        {
          name: 'pr',
          label: 'PR 주소',
          hint: 'https://로 시작',
          required: true,
          kind: 'string',
        },
        { name: 'count', label: 'count', required: false, kind: 'integer' },
        { name: 'ratio', label: '비율', required: false, kind: 'number' },
        { name: 'draft', label: '초안', required: false, kind: 'boolean' },
        {
          name: 'mode',
          label: '방식',
          required: true,
          kind: 'enum',
          options: ['fast', 'slow'],
        },
      ],
    });
  });

  it('accepts other types as JSON', () => {
    const others: JsonSchema[] = [
      { type: 'object' },
      { type: 'object', properties: {} },
      { type: 'object', properties: { tags: { type: 'array' } } },
      { type: 'object', properties: { pr: { type: ['string', 'null'] } } },
      { type: 'object', properties: { pick: { enum: [{ a: 1 }] } } },
      { type: 'array', items: { type: ['string', 'number'] } },
      { type: 'number' },
      { enum: ['a', 'b'] },
    ];

    for (const schema of others) {
      expect(inputForm(schema)).toEqual({ kind: 'json' });
    }
  });
});

describe('initialDraft', () => {
  it('keeps defaults for a whole object and for fields that need raw JSON', () => {
    const form = inputForm({
      ...PR_SCHEMA,
      default: { count: 0, mode: 'slow' },
    });
    expect(initialDraft(form).values).toMatchObject({ count: '0', mode: '1' });
    const raw = inputForm({
      type: 'object',
      properties: {
        name: { type: ['string', 'null'] },
        count: { type: 'integer', default: 0 },
        flag: { type: 'boolean', default: false },
      },
    });
    expect(raw.kind).toBe('json');
    expect(readInput(raw, initialDraft(raw))).toEqual({
      ok: true,
      value: { count: 0, flag: false },
    });
  });

  it('populates input fields with default values from schema, otherwise leaves empty', () => {
    const form = inputForm({
      type: 'object',
      properties: {
        pr: { type: 'string', default: 'PR-1' },
        count: { type: 'integer', default: 3 },
        draft: { type: 'boolean', default: true },
        mode: { enum: ['fast', 'slow'], default: 'slow' },
        note: { type: 'string' },
        off: { type: 'boolean' },
      },
    });

    expect(initialDraft(form).values).toEqual({
      pr: 'PR-1',
      count: '3',
      draft: true,
      mode: '1',
      note: '',
      off: false,
    });
  });
});

describe('readInput', () => {
  it('retains the input as the exact text provided, and fills in empty values', () => {
    const form = inputForm(undefined);

    expect(
      readInput(form, { text: 'PR 123\ndescription', values: {} }),
    ).toEqual({
      ok: true,
      value: 'PR 123\ndescription',
    });
    expect(readInput(form, { text: '  \n', values: {} })).toEqual({
      ok: false,
      problems: { [WHOLE_INPUT]: { code: 'required' } },
    });
  });

  it('distinguishes empty arrays from no input and does not pass options with only whitespace', () => {
    const form = inputForm({
      type: 'object',
      properties: {
        labels: { type: 'array', items: { type: 'string' } },
        note: { type: 'string' },
      },
    });
    const draft = initialDraft(form);
    expect(draft.values.labels).toBeUndefined();
    draft.values.note = '  ';
    expect(readInput(form, draft)).toEqual({ ok: true, value: {} });
    draft.values.labels = [];
    expect(readInput(form, draft)).toEqual({ ok: true, value: { labels: [] } });
  });

  it('reads input field value as a valid object and omits empty choice inputs', () => {
    const form = inputForm(PR_SCHEMA);

    expect(
      readInput(form, {
        text: '',
        values: {
          pr: 'https://x/1',
          count: ' 12 ',
          ratio: '',
          draft: false,
          mode: '1',
        },
      }),
    ).toEqual({
      ok: true,
      value: { pr: 'https://x/1', count: 12, draft: false, mode: 'slow' },
    });
  });

  it('returns errors for each field when required input is empty or non-numeric value is entered', () => {
    const form = inputForm(PR_SCHEMA);

    expect(
      readInput(form, {
        text: '',
        values: {
          pr: ' ',
          count: '1.5',
          ratio: '12abc',
          draft: true,
          mode: '',
        },
      }),
    ).toEqual({
      ok: false,
      problems: {
        pr: { code: 'required' },
        count: { code: 'integer' },
        ratio: { code: 'number' },
        mode: { code: 'required' },
      },
    });
  });

  it('keeps checking required children when the object is disabled and maintains nested arrays and defaults', () => {
    const shape = {
      type: 'object',
      properties: {
        tags: { type: 'array', items: { type: 'string' } },
        score: { type: 'number' },
      },
      required: ['score'],
    };
    const form = inputForm({
      type: 'object',
      properties: {
        a: { ...shape, default: { tags: ['a', 'b'], score: 0 } },
        opt: shape,
        log: {
          type: 'object',
          properties: { 'text.value': { type: 'string', default: '원본' } },
        },
      },
      required: ['log'],
    });
    const draft = initialDraft(form);
    expect(readInput(form, draft)).toEqual({
      ok: true,
      value: {
        a: { tags: ['a', 'b'], score: 0 },
        log: { 'text.value': '원본' },
      },
    });
    draft.values.opt = true;
    expect(readInput(form, draft)).toEqual({
      ok: false,
      problems: { 'opt.score': { code: 'required' } },
    });
  });
  it('preserves both values when key with dot and nested paths overlap by using JSON input', () => {
    expect(
      inputForm({
        type: 'object',
        properties: {
          'a.b': { type: 'string' },
          a: { type: 'object', properties: { b: { type: 'string' } } },
        },
      }),
    ).toEqual({ kind: 'json' });
  });

  it('reads JSON field as JSON and returns error if parsing fails', () => {
    const form = inputForm({ type: 'array' });

    expect(readInput(form, { text: '["a", 1]', values: {} })).toEqual({
      ok: true,
      value: ['a', 1],
    });
    const broken = readInput(form, { text: '[1,', values: {} });
    expect(broken.ok).toBe(false);
    expect(!broken.ok && broken.problems[WHOLE_INPUT]).toMatchObject({
      code: 'json',
      detail: expect.any(String),
    });
    expect(readInput(form, { text: '', values: {} })).toEqual({
      ok: false,
      problems: { [WHOLE_INPUT]: { code: 'required' } },
    });
  });
});
