import type { AgentNode, NodeBinding } from '@yes-chef/core/api';
import { describe, expect, it } from 'vitest';
import {
  bindingOf,
  chipAt,
  enumValues,
  fieldMode,
  normalizeParts,
  partsLength,
  partsOf,
  promptOf,
  promptParts,
  slotConflict,
  spliceParts,
  templateText,
  valueKind,
  type ValuePart,
} from './value';

const text = (value: string): ValuePart => ({ kind: 'text', text: value });
const chip = (ref: string): ValuePart => ({ kind: 'ref', ref });

describe('bindingOf', () => {
  it('keeps no connection as no connection, text as fixed value, single chip as reference', () => {
    expect(bindingOf([])).toBeUndefined();
    expect(bindingOf([text('')])).toBeUndefined();
    expect(bindingOf([text('Review 끝')])).toEqual({ value: 'Review 끝' });
    expect(bindingOf([chip('agent_x.summary')])).toBe('agent_x.summary');
  });

  it('treats mixed text and chips or multiple chips as a template', () => {
    expect(bindingOf([text('Result: '), chip('agent_x.summary')])).toEqual({
      template: 'Result: {{agent_x.summary}}',
    });
    expect(bindingOf([chip('input.pr'), chip('agent_x')])).toEqual({
      template: '{{input.pr}}{{agent_x}}',
    });
  });

  it('keeps concatenated text into one and removes empty strings', () => {
    expect(bindingOf([text('a'), text(''), text('b')])).toEqual({
      value: 'ab',
    });
    expect(bindingOf([text(''), chip('n1'), text('')])).toBe('n1');
  });

  it('keeps whitespace and line breaks as text', () => {
    expect(bindingOf([text(' ')])).toEqual({ value: ' ' });
    expect(bindingOf([chip('n1'), text('\n')])).toEqual({
      template: '{{n1}}\n',
    });
  });
});

describe('partsOf', () => {
  it('converts empty bindings, references, string literals and templates into editor parts', () => {
    expect(partsOf(undefined)).toEqual([]);
    expect(partsOf('input.pr')).toEqual([chip('input.pr')]);
    expect(partsOf({ value: 'Hello' })).toEqual([text('Hello')]);
    expect(partsOf({ template: 'Result: {{ agent_x.summary }}!' })).toEqual([
      text('Result: '),
      chip('agent_x.summary'),
      text('!'),
    ]);
  });

  it('keeps empty string fixed value as empty input field', () => {
    expect(partsOf({ value: '' })).toEqual([]);
  });

  it('keeps non-text fixed value as neither text nor chip visible', () => {
    expect(partsOf({ value: 42 })).toBeNull();
    expect(partsOf({ value: { text: '종료' } })).toBeNull();
    expect(partsOf({ value: null })).toBeNull();
    expect(partsOf({ value: ['a'] })).toBeNull();
    expect(partsOf({ value: true })).toBeNull();
  });

  it('composition is read by the same rules as core: open {{ remains as text, empty slots become empty chips', () => {
    expect(partsOf({ template: '{{n1}} {{' })).toEqual([
      chip('n1'),
      text(' {{'),
    ]);
    expect(partsOf({ template: 'a {{}} b' })).toEqual([
      text('a '),
      chip(''),
      text(' b'),
    ]);
  });
});

describe('text and chip ↔ input mapping is bidirectional', () => {
  const bindings: NodeBinding[] = [
    'n1',
    'input',
    'input.pr',
    'agent_k3f9x2ab.summary',
    { value: '텍스트' },
    { value: ' surrounding spaces ' },
    { value: 'several\nlines\n' },
    { value: 'only braces {{' },
    { value: 'Text that looks like {{n1}}' },
    { template: 'Result: {{n1.summary}}' },
    { template: '{{input.pr}} / {{n1}} / {{n2.url}}' },
    { template: '{{n1}}{{n2}}' },
    { template: '{{n1}}\n\nDone' },
    { template: '{{n1}} then {{' },
    { template: '}} before {{n1}} }}' },
    { template: '{{n1}}}' },
  ];

  it.each(bindings.map((binding) => [JSON.stringify(binding), binding]))(
    '%s is read as a fragment and written back is identical',
    (_name, binding) => {
      const parts = partsOf(binding);
      expect(parts).not.toBeNull();
      expect(bindingOf(parts!)).toEqual(binding);
      expect(slotConflict(parts!)).toBe(false);
    },
  );

  const partsList: ValuePart[][] = [
    [],
    [text('a')],
    [chip('n1')],
    [text('a'), chip('n1'), text('b')],
    [chip('n1'), chip('n1')],
    [text('}}'), chip('n1'), text('}')],
    [chip('input'), text('\n'), chip('n2.x')],
  ];

  it.each(partsList.map((parts) => [JSON.stringify(parts), parts]))(
    'fragment %s is written as a connection and read back is identical',
    (_name, parts) => {
      expect(partsOf(bindingOf(parts))).toEqual(parts);
    },
  );

  it('whitespace within composition is omitted when rewritten (core reads the same reference)', () => {
    expect(bindingOf(partsOf({ template: 'a {{ n1 }}' })!)).toEqual({
      template: 'a {{n1}}',
    });
  });

  it('composition with only text and composition with one chip become fixed values and references', () => {
    expect(bindingOf(partsOf({ template: 'Text only' })!)).toEqual({
      value: 'Text only',
    });
    expect(bindingOf(partsOf({ template: '{{ n1 }}' })!)).toBe('n1');
  });
});

describe('slotConflict', () => {
  it('when text with chip has {{, and the position differs, it is detected', () => {
    expect(slotConflict([text('a {{ b'), chip('n1')])).toBe(true);
    expect(slotConflict([text('{'), chip('n1')])).toBe(true);
    expect(slotConflict([text('{{x}} '), chip('n1')])).toBe(true);
  });

  it('when only text exists, it is a fixed value and {{ can be used', () => {
    expect(slotConflict([text('a {{ b')])).toBe(false);
    expect(slotConflict([text('{{x}}')])).toBe(false);
  });

  it('open {{ and }} after chip remain as text unchanged', () => {
    expect(slotConflict([chip('n1'), text(' {{')])).toBe(false);
    expect(slotConflict([chip('n1'), text('}}')])).toBe(false);
    expect(slotConflict([text('}} '), chip('n1')])).toBe(false);
  });
});

describe('agent node prompt', () => {
  it('returns blank text with line breaks if no chip and empty string if no text', () => {
    expect(promptOf([])).toBe('');
    expect(promptOf([text('')])).toBe('');
    expect(promptOf([text('  Review it\n\n  끝  \n')])).toBe(
      '  Review it\n\n  끝  \n',
    );
    expect(promptOf([text('a'), text(' b')])).toBe('a b');
  });

  it('saves prompts containing any chips as templates, even with a single chip', () => {
    expect(promptOf([chip('agent_x.url')])).toEqual({
      template: '{{agent_x.url}}',
    });
    expect(
      promptOf([chip('agent_x.url'), text('로 가서\n결과를 확인하세요')]),
    ).toEqual({ template: '{{agent_x.url}}로 가서\n결과를 확인하세요' });
  });

  it('returns prompt text as a single piece even with {{ }}', () => {
    expect(promptParts('Visit {{n1.url}}')).toEqual([text('Visit {{n1.url}}')]);
    expect(promptParts('')).toEqual([]);
  });

  it('splits only templates into text and chips', () => {
    expect(
      promptParts({ template: '{{ n1.url }} then check {{input}} now' }),
    ).toEqual([
      chip('n1.url'),
      text(' then check '),
      chip('input'),
      text(' now'),
    ]);
  });

  const prompts: AgentNode['prompt'][] = [
    '',
    'Review it',
    ' surrounding spaces \n',
    '{{n1.url}} as literal text',
    'only braces {{',
    { template: '{{n1.url}} and check the result' },
    { template: '{{n1}}' },
    { template: '{{input.pr}}\n\n{{n2.summary}} Done' },
    { template: '{{n1}} then {{' },
  ];

  it.each(prompts.map((prompt) => [JSON.stringify(prompt), prompt]))(
    'keeps %s as same when read and rewritten',
    (_name, prompt) => {
      const parts = promptParts(prompt);
      expect(promptOf(parts)).toEqual(prompt);
      expect(slotConflict(parts)).toBe(false);
    },
  );

  it('detects mismatch when text and chip merge at position', () => {
    const parts = [...promptParts('{{n1.url}} and '), chip('n2')];
    expect(slotConflict(parts)).toBe(true);
  });
});

describe('reads position within input field', () => {
  const parts = [text('ab'), chip('n1'), text('cd'), chip('n2')];

  it('counts each character and chip separately', () => {
    expect(partsLength(parts)).toBe(6);
    expect(partsLength([])).toBe(0);
  });

  it('tells if position immediately after is a chip', () => {
    expect(chipAt(parts, 1)).toBeUndefined();
    expect(chipAt(parts, 2)).toBe('n1');
    expect(chipAt(parts, 3)).toBeUndefined();
    expect(chipAt(parts, 5)).toBe('n2');
    expect(chipAt(parts, 6)).toBeUndefined();
    expect(chipAt(parts, -1)).toBeUndefined();
  });

  it('inserts chip at cursor position', () => {
    expect(spliceParts(parts, 1, 1, [chip('x')])).toEqual([
      text('a'),
      chip('x'),
      text('b'),
      chip('n1'),
      text('cd'),
      chip('n2'),
    ]);
    expect(spliceParts([], 0, 0, [chip('x')])).toEqual([chip('x')]);
    expect(spliceParts(parts, 6, 6, [chip('x')])).toEqual([
      ...parts,
      chip('x'),
    ]);
    expect(spliceParts(parts, 0, 0, [chip('x')])).toEqual([
      chip('x'),
      ...parts,
    ]);
  });

  it('changes the selected range and removes chips within it', () => {
    expect(spliceParts(parts, 1, 4, [chip('x')])).toEqual([
      text('a'),
      chip('x'),
      text('d'),
      chip('n2'),
    ]);
    expect(spliceParts(parts, 4, 1, [])).toEqual([text('ad'), chip('n2')]);
  });

  it('when one chip is removed, the text on both sides connects', () => {
    expect(spliceParts(parts, 2, 3, [])).toEqual([text('abcd'), chip('n2')]);
    expect(spliceParts(parts, 5, 6, [])).toEqual([
      text('ab'),
      chip('n1'),
      text('cd'),
    ]);
  });

  it('adds text (paste, newline)', () => {
    expect(spliceParts(parts, 3, 3, [text('\n')])).toEqual([
      text('ab'),
      chip('n1'),
      text('\ncd'),
      chip('n2'),
    ]);
  });
});

describe('uses normalizeParts and templateText', () => {
  it('composite text uses chips as {{reference}}', () => {
    expect(templateText([text('a '), chip('n1.x'), text(' b')])).toBe(
      'a {{n1.x}} b',
    );
    expect(normalizeParts([text('a'), text('b'), chip('c'), text('')])).toEqual(
      [text('ab'), chip('c')],
    );
  });
});

describe('valueKind', () => {
  it('text-input receives text and chips (same as core acceptsText)', () => {
    expect(valueKind(undefined)).toBe('text');
    expect(valueKind({})).toBe('text');
    expect(valueKind({ type: 'string' })).toBe('text');
    expect(valueKind({ type: ['string', 'null'] })).toBe('text');
    expect(valueKind({ type: ['number', 'string'] })).toBe('text');
  });

  it('non-text input uses fixed-value fields per format', () => {
    expect(valueKind({ type: 'number' })).toBe('number');
    expect(valueKind({ type: 'integer' })).toBe('integer');
    expect(valueKind({ type: 'boolean' })).toBe('boolean');
    expect(valueKind({ type: ['null', 'integer'] })).toBe('integer');
    expect(valueKind({ type: 'object' })).toBe('json');
    expect(valueKind({ type: 'array', items: {} })).toBe('json');
    expect(valueKind({ properties: { a: {} } })).toBe('json');
    expect(valueKind({ type: 'null' })).toBe('json');
  });

  it('options receive text selection or JSON when object', () => {
    expect(valueKind({ type: 'string', enum: ['a', 'b'] })).toBe('enum');
    expect(valueKind({ const: 'only' })).toBe('enum');
    expect(valueKind({ enum: [{ a: 1 }] })).toBe('json');
    expect(valueKind({ enum: [] })).toBe('json');
    expect(enumValues({ const: 3 })).toEqual([3]);
    expect(enumValues({ type: 'string' })).toEqual([]);
  });
});

describe('fieldMode', () => {
  it('text-input receives only fixed values via JSON editor', () => {
    const kind = valueKind({ type: 'string' });
    expect(fieldMode(kind, undefined, undefined)).toBe('compose');
    expect(fieldMode(kind, undefined, 'n1')).toBe('compose');
    expect(fieldMode(kind, undefined, { value: '텍스트' })).toBe('compose');
    expect(fieldMode(kind, undefined, { template: 'a {{n1}}' })).toBe(
      'compose',
    );
    expect(fieldMode(kind, undefined, { value: 42 })).toBe('json');
    expect(fieldMode(kind, undefined, { value: { a: 1 } })).toBe('json');
  });

  it('non-text input has fixed value or one chip. Invalid fixed values use JSON editor', () => {
    const number = { type: 'number' };
    expect(fieldMode('number', number, undefined)).toBe('fixed');
    expect(fieldMode('number', number, { value: 3 })).toBe('fixed');
    expect(fieldMode('number', number, 'n1.count')).toBe('pick');
    expect(fieldMode('number', number, { value: '3' })).toBe('json');
    expect(fieldMode('boolean', { type: 'boolean' }, { value: 1 })).toBe(
      'json',
    );
    const choice = { enum: ['low', 'high'] };
    expect(fieldMode('enum', choice, { value: 'low' })).toBe('fixed');
    expect(fieldMode('enum', choice, { value: 'mid' })).toBe('json');
    expect(fieldMode('json', { type: 'object' }, { value: 'x' })).toBe('fixed');
  });

  it('displays templates separately for fields that do not accept text', () => {
    expect(
      fieldMode('number', { type: 'number' }, { template: '{{n1}} items' }),
    ).toBe('template');
  });
});
