import { describe, expect, it } from 'vitest';
import { toText, type JsonValue } from '../json.js';
import {
  resolveBinding,
  resolveInputs,
  resolvePrompt,
  resolveRef,
  type ValueLookup,
} from './bindings.js';

/** A node present in `noResult` but not in `results` is a terminated node that did not produce any output. */
function lookupOf(
  results: Record<string, JsonValue>,
  input: JsonValue = '',
  {
    names = {},
    noResult = [],
  }: {
    names?: Record<string, string>;
    noResult?: string[];
  } = {},
): ValueLookup {
  return {
    input,
    result: (nodeId) =>
      Object.hasOwn(results, nodeId)
        ? { status: 'done', value: results[nodeId]! }
        : noResult.includes(nodeId)
          ? { status: 'no-result' }
          : { status: 'not-run' },
    name: (nodeId) => names[nodeId] ?? nodeId,
  };
}

describe('resolveRef', () => {
  const lookup = lookupOf(
    {
      n1: { summary: 'Two fixes', mine: true, files: ['a.ts'], note: null },
      n2: 'Text result',
    },
    { pr: 'https://example.com/pr/1' },
  );

  it('returns the result of a node when only the node ID is provided', () => {
    expect(resolveRef('n2', lookup)).toEqual({
      ok: true,
      value: 'Text result',
    });
  });

  it('follows object path and prioritizes existing keys including dots when a key with a dot exists', () => {
    const data = lookupOf(
      {
        n1: {
          author: {
            profile: { name: 'Alex' },
            ok: false,
            count: 0,
            none: null,
          },
        },
        n2: { 'a.b': 'Existing', a: { b: 'Nested' } },
      },
      { issue: { id: 3 } },
    );
    expect(resolveRef('n1.author.profile.name', data)).toEqual({
      ok: true,
      value: 'Alex',
    });
    expect(resolveRef('n1.author.ok', data)).toEqual({
      ok: true,
      value: false,
    });
    expect(resolveRef('n1.author.none', data)).toEqual({
      ok: true,
      value: null,
    });
    expect(resolveRef('n1.author.toString', data)).toMatchObject({
      ok: false,
      missing: true,
    });
    expect(resolveRef('n1.author.profile.missing', data)).toMatchObject({
      ok: false,
      missing: true,
    });
    expect(resolveRef('n1.author.count.x', data)).toMatchObject({ ok: false });
    expect(resolveRef('n2.a.b', data)).toEqual({ ok: true, value: 'Existing' });
    expect(
      resolveBinding(
        { template: '{{input.issue.id}} · {{n1.author.profile.name}}' },
        data,
      ),
    ).toEqual({ ok: true, value: '3 · Alex' });
  });

  it('returns the top-level property of the result by the name after the dot', () => {
    expect(resolveRef('n1.summary', lookup)).toEqual({
      ok: true,
      value: 'Two fixes',
    });
  });

  it('returns the value as-is if it is an array or object', () => {
    expect(resolveRef('n1.files', lookup)).toEqual({
      ok: true,
      value: ['a.ts'],
    });
  });

  it('treats a null property as existing', () => {
    expect(resolveRef('n1.note', lookup)).toEqual({ ok: true, value: null });
  });

  it('input refers to the input received by the trigger', () => {
    expect(resolveRef('input', lookup)).toEqual({
      ok: true,
      value: { pr: 'https://example.com/pr/1' },
    });
    expect(resolveRef('input.pr', lookup)).toEqual({
      ok: true,
      value: 'https://example.com/pr/1',
    });
  });

  it('returns a reference error when reference is malformed', () => {
    const resolved = resolveRef('n1.', lookup);

    expect(resolved.ok).toBe(false);
    expect(resolved).toHaveProperty(
      'error.message',
      expect.stringContaining('"n1."'),
    );
  });

  it('keeps an error when pointing to an unrun node', () => {
    const resolved = resolveRef('n9.summary', lookup);

    expect(resolved.ok).toBe(false);
    expect(resolved).toHaveProperty(
      'error.message',
      expect.stringContaining('"n9.summary"'),
    );
    expect(resolved).toHaveProperty(
      'error.message',
      expect.stringContaining('has not run'),
    );
  });

  it('keeps a different error when pointing to a node that completed but produced no result', () => {
    const resolved = resolveRef(
      'm1',
      lookupOf({}, '', { names: { m1: 'Notify' }, noResult: ['m1'] }),
    );

    expect(resolved).toEqual({
      ok: false,
      error: expect.objectContaining({
        message:
          'Reference "Notify" has no value because node "Notify" produces no result.',
      }),
    });
  });

  it('uses node name instead of ID', () => {
    const named = lookupOf({ n2: 'text' }, '', {
      names: { n2: 'Code review', n9: 'Fix' },
    });

    expect(resolveRef('n9.summary', named)).toEqual({
      ok: false,
      error: expect.objectContaining({
        message:
          'Reference "Fix.summary" has no value because node "Fix" has not run.',
      }),
    });
    expect(resolveRef('n2.summary', named)).toHaveProperty(
      'error.message',
      'Cannot read property "summary" in reference "Code review.summary" because the result of node "Code review" is not an object.',
    );
  });

  it('returns an error when result is not an object and points to a property', () => {
    const resolved = resolveRef('n2.summary', lookup);

    expect(resolved.ok).toBe(false);
    expect(resolved).toHaveProperty(
      'error.message',
      expect.stringContaining('"n2.summary"'),
    );
    expect(resolved).toHaveProperty(
      'error.message',
      expect.stringContaining('not an object'),
    );
  });

  it('rejects property references on null and numeric results', () => {
    const scalars = lookupOf({ n1: null, n2: 3 });

    expect(resolveRef('n1', scalars)).toEqual({ ok: true, value: null });
    expect(resolveRef('n1.x', scalars).ok).toBe(false);
    expect(resolveRef('n2.x', scalars).ok).toBe(false);
  });

  it('rejects property references on array results', () => {
    const arrays = lookupOf({ n1: ['a', 'b'] });

    expect(resolveRef('n1.length', arrays).ok).toBe(false);
    expect(resolveRef('n1.0', arrays).ok).toBe(false);
  });

  it('returns an error when pointing to a non-existent property', () => {
    const resolved = resolveRef('n1.title', lookup);

    expect(resolved.ok).toBe(false);
    expect(resolved).toHaveProperty(
      'error.message',
      expect.stringContaining('"n1.title"'),
    );
    expect(resolved).toHaveProperty(
      'error.message',
      expect.stringContaining('missing property'),
    );
  });

  it('treats inherited properties as absent', () => {
    expect(resolveRef('n1.toString', lookup).ok).toBe(false);
    expect(resolveRef('n1.constructor', lookup).ok).toBe(false);
  });

  it('returns an error when input is text and points to a property', () => {
    const resolved = resolveRef('input.pr', lookupOf({}, 'Text input'));

    expect(resolved.ok).toBe(false);
    expect(resolved).toHaveProperty(
      'error.message',
      expect.stringContaining('"input.pr"'),
    );
  });
});

describe('resolveBinding', () => {
  const lookup = lookupOf({ n1: { summary: 'Summary' } });

  it('returns string as reference', () => {
    expect(resolveBinding('n1.summary', lookup)).toEqual({
      ok: true,
      value: 'Summary',
    });
  });

  it('returns text with reference values interpolated', () => {
    const lookup = lookupOf(
      { n1: { summary: 'Summary', count: 2, files: ['a.ts'], none: null } },
      { pr: 'PR-1' },
    );

    expect(
      resolveBinding(
        {
          template:
            '{{n1.summary}}/{{ n1.count }}/{{n1.files}}/{{n1.none}}/{{input.pr}} {{ literal',
        },
        lookup,
      ),
    ).toEqual({ ok: true, value: 'Summary/2/["a.ts"]/null/PR-1 {{ literal' });
  });

  it('returns text even without references', () => {
    expect(resolveBinding({ template: '' }, lookupOf({}))).toEqual({
      ok: true,
      value: '',
    });
  });

  it('returns error if any reference has no value', () => {
    const resolved = resolveBinding(
      { template: '{{n1.summary}} {{n9}}' },
      lookupOf({ n1: { summary: 'Summary' } }),
    );

    expect(resolved.ok).toBe(false);
    expect(resolved).toHaveProperty(
      'error.message',
      expect.stringContaining('"n9"'),
    );
  });

  it('returns object with fixed value', () => {
    expect(resolveBinding({ value: 'n1.summary' }, lookup)).toEqual({
      ok: true,
      value: 'n1.summary',
    });
    expect(resolveBinding({ value: null }, lookup)).toEqual({
      ok: true,
      value: null,
    });
  });
});

describe('resolveInputs', () => {
  const lookup = lookupOf({ n1: { summary: 'Summary' } }, { pr: 'PR-1' });

  it('returns empty object if no input mapping', () => {
    expect(resolveInputs(undefined, lookup)).toEqual({ ok: true, value: {} });
  });

  it('returns object with connections detached per input', () => {
    expect(
      resolveInputs(
        { message: 'n1.summary', pr: 'input.pr', retries: { value: 3 } },
        lookup,
      ),
    ).toEqual({
      ok: true,
      value: { message: 'Summary', pr: 'PR-1', retries: 3 },
    });
  });

  it('returns error with input name if template cannot be resolved', () => {
    const resolved = resolveInputs(
      { message: { template: 'Result: {{n2.chat}}' } },
      lookup,
    );

    expect(resolved).toEqual({
      ok: false,
      error: expect.objectContaining({
        message:
          'Input "message": Reference "n2.chat" has no value because node "n2" has not run.',
      }),
    });
  });

  it('returns error with input name if any connection cannot be resolved', () => {
    const resolved = resolveInputs(
      { message: 'n1.summary', target: 'n2.chat', other: 'n3' },
      lookup,
    );

    expect(resolved.ok).toBe(false);
    expect(resolved).toHaveProperty(
      'error.message',
      expect.stringContaining('"target"'),
    );
    expect(resolved).toHaveProperty(
      'error.message',
      expect.stringContaining('"n2.chat"'),
    );
    expect(resolved).not.toHaveProperty(
      'error.message',
      expect.stringContaining('"other"'),
    );
  });
});

describe('resolvePrompt', () => {
  const lookup = lookupOf(
    { n1: { url: 'https://example.com', count: 2 } },
    { pr: 'PR-1' },
  );

  it('returns prompt as is even if it contains {{ }}', () => {
    expect(
      resolvePrompt('  {{n1.url}} and {{n9}} are examples\n', lookup),
    ).toEqual({ ok: true, value: '  {{n1.url}} and {{n9}} are examples\n' });
  });

  it('resolves prompt templates using the same rules as plugin input templates', () => {
    expect(
      resolvePrompt(
        {
          template:
            'Visit {{n1.url}} and check {{ n1.count }} items: {{n1}} ({{input.pr}})',
        },
        lookup,
      ),
    ).toEqual({
      ok: true,
      value:
        'Visit https://example.com and check 2 items: {"url":"https://example.com","count":2} (PR-1)',
    });
  });

  it("returns error stating it couldn't resolve prompt value and reason for reference", () => {
    expect(
      resolvePrompt(
        { template: '{{n1.url}} {{n2.chat}}' },
        lookupOf({ n1: { url: 'u' } }, '', { names: { n2: 'Fix' } }),
      ),
    ).toEqual({
      ok: false,
      error: expect.objectContaining({
        message:
          'Could not resolve a value in the prompt. Reference "Fix.chat" has no value because node "Fix" has not run.',
      }),
    });
  });
});

describe('toText', () => {
  it('keeps text unchanged', () => {
    expect(toText('Multiple lines\nText "verbatim"')).toBe(
      'Multiple lines\nText "verbatim"',
    );
  });

  it('converts non-text value to single-line JSON', () => {
    expect(toText(3)).toBe('3');
    expect(toText(true)).toBe('true');
    expect(toText(null)).toBe('null');
    expect(toText({ files: ['a.ts'], count: 1 })).toBe(
      '{"files":["a.ts"],"count":1}',
    );
  });
});
