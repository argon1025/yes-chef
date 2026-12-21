import { parseTemplate, templateRefs } from '@yes-chef/workflow';
import { describe, expect, it } from 'vitest';
import {
  describeRef,
  formatRef,
  isLiteral,
  isTemplate,
  parseRef,
} from './refs.js';

describe('parseRef', () => {
  it('returns full result when only node ID is provided', () => {
    expect(parseRef('n1')).toEqual({ source: 'n1' });
  });

  it('treats the first dot as property path', () => {
    expect(parseRef('n1.summary')).toEqual({
      source: 'n1',
      property: 'summary',
    });
  });

  it('splits only at first dot even with dot in property name', () => {
    expect(parseRef('n1.a.b')).toEqual({ source: 'n1', property: 'a.b' });
  });

  it('maps trigger input to input', () => {
    expect(parseRef('input')).toEqual({ source: 'input' });
    expect(parseRef('input.pr')).toEqual({ source: 'input', property: 'pr' });
  });

  it.each(['', '.summary', 'n1.', 'n 1', 'n1 .x'])(
    'returns null for malformed reference %j',
    (ref) => {
      expect(parseRef(ref)).toBeNull();
    },
  );
});

describe('formatRef', () => {
  it('returns the opposite of parseRef', () => {
    expect(formatRef({ source: 'n1' })).toBe('n1');
    expect(formatRef({ source: 'n1', property: 'summary' })).toBe('n1.summary');
  });
});

describe('describeRef', () => {
  const names: Record<string, string> = { n1: 'Code review' };
  const nameOf = (id: string) => names[id] ?? id;

  it('uses node name instead of node ID', () => {
    expect(describeRef({ source: 'n1', property: 'summary' }, nameOf)).toBe(
      'Code review.summary',
    );
    expect(describeRef({ source: 'n1' }, nameOf)).toBe('Code review');
  });

  it('preserves the input as received by trigger', () => {
    expect(describeRef({ source: 'input', property: 'pr' }, nameOf)).toBe(
      'input.pr',
    );
  });
});

describe('parseTemplate', () => {
  it('splits at text and {{reference}} positions', () => {
    expect(parseTemplate('Result: {{n1.summary}} ({{input}})')).toEqual([
      { kind: 'text', text: 'Result: ' },
      { kind: 'ref', ref: 'n1.summary', written: '{{n1.summary}}' },
      { kind: 'text', text: ' (' },
      { kind: 'ref', ref: 'input', written: '{{input}}' },
      { kind: 'text', text: ')' },
    ]);
  });

  it('does not include whitespace inside braces as reference', () => {
    expect(parseTemplate('{{ n1.x }}')).toEqual([
      { kind: 'ref', ref: 'n1.x', written: '{{ n1.x }}' },
    ]);
  });

  it('treats {{ without closing }} as plain text', () => {
    expect(parseTemplate('a {{n1 b')).toEqual([
      { kind: 'text', text: 'a {{n1 b' },
    ]);
    expect(parseTemplate('{{n1}} {{')).toEqual([
      { kind: 'ref', ref: 'n1', written: '{{n1}}' },
      { kind: 'text', text: ' {{' },
    ]);
  });

  it('captures text within position without formatting', () => {
    expect(parseTemplate('{{}}{{ n 1 }}')).toEqual([
      { kind: 'ref', ref: '', written: '{{}}' },
      { kind: 'ref', ref: 'n 1', written: '{{ n 1 }}' },
    ]);
  });

  it('empty string has no segments', () => {
    expect(parseTemplate('')).toEqual([]);
  });
});

describe('templateRefs', () => {
  it('selects only references within string templates', () => {
    expect(templateRefs('{{n1}} and {{ input.pr }}')).toEqual([
      { kind: 'ref', ref: 'n1', written: '{{n1}}' },
      { kind: 'ref', ref: 'input.pr', written: '{{ input.pr }}' },
    ]);
  });
});

describe('isLiteral', () => {
  it('only fixed value connections are true', () => {
    expect(isLiteral({ value: 'a' })).toBe(true);
    expect(isLiteral('n1.summary')).toBe(false);
    expect(isLiteral({ template: '{{n1}}' })).toBe(false);
  });
});

describe('isTemplate', () => {
  it('returns only true for string template connection', () => {
    expect(isTemplate({ template: '{{n1}}' })).toBe(true);
    expect(isTemplate({ value: 'a' })).toBe(false);
    expect(isTemplate('n1.summary')).toBe(false);
  });
});
