import { describe, expect, it } from 'vitest';
import { parseTemplate } from '@yes-chef/workflow';

// Refer to the parseTemplate case in core `packages/core/src/workflow/refs.test.ts`.
describe('parseTemplate', () => {
  it('splits text and {{reference}} placeholder', () => {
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
    expect(parseTemplate('{{\n n1 \t}}')).toEqual([
      { kind: 'ref', ref: 'n1', written: '{{\n n1 \t}}' },
    ]);
  });

  it('when closing }} is missing, returns {{ as is', () => {
    expect(parseTemplate('a {{n1 b')).toEqual([
      { kind: 'text', text: 'a {{n1 b' },
    ]);
    expect(parseTemplate('{{n1}} {{')).toEqual([
      { kind: 'ref', ref: 'n1', written: '{{n1}}' },
      { kind: 'text', text: ' {{' },
    ]);
  });

  it('keeps text inside placeholder without formatting', () => {
    expect(parseTemplate('{{}}{{ n 1 }}')).toEqual([
      { kind: 'ref', ref: '', written: '{{}}' },
      { kind: 'ref', ref: 'n 1', written: '{{ n 1 }}' },
    ]);
  });

  it('position is from {{ to the nearest }}', () => {
    expect(parseTemplate('{{{n1}}}')).toEqual([
      { kind: 'ref', ref: '{n1', written: '{{{n1}}' },
      { kind: 'text', text: '}' },
    ]);
    expect(parseTemplate('a {{ b{{n1}}')).toEqual([
      { kind: 'text', text: 'a ' },
      { kind: 'ref', ref: 'b{{n1', written: '{{ b{{n1}}' },
    ]);
  });

  it('empty string has no segments', () => {
    expect(parseTemplate('')).toEqual([]);
  });

  it('returns identical results on repeated parsing without leaking RegExp.lastIndex', () => {
    expect(parseTemplate('{{a}}')).toEqual(parseTemplate('{{a}}'));
  });
});
