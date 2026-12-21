import { schemaProperties } from '../json';
import { describe, expect, it } from 'vitest';
import { createT } from '../i18n';
import { agent, condition, definitionOf } from '../graph/fixtures';
import {
  bindingText,
  isTemplateBinding,
  promptParts,
  promptText,
  refParts,
  refText,
  schemaTypeLabel,
  triggerLabel,
} from './labels';

const t = createT('ko');

const definition = definitionOf({
  nodes: [
    agent('agent_k3f9x2ab', { name: 'Research' }),
    condition('cond_1', { name: '' }),
  ],
});

describe('refParts', () => {
  it('separates by reference location (input, node, unknown node) and property', () => {
    expect(refParts(definition, 'input.pr')).toEqual({
      source: 'input',
      id: 'input',
      property: 'pr',
    });
    expect(refParts(definition, 'agent_k3f9x2ab')).toEqual({
      source: 'node',
      id: 'agent_k3f9x2ab',
      node: definition.nodes[0],
    });
    expect(refParts(definition, 'ghost.x')).toEqual({
      source: 'unknown',
      id: 'ghost',
      property: 'x',
    });
  });
});

describe('refText', () => {
  it('node reference shows as node name · property, full result shows as node name · full result', () => {
    expect(refText(definition, 'agent_k3f9x2ab.summary', t)).toBe(
      'Research 결과 · summary',
    );
    expect(refText(definition, 'agent_k3f9x2ab', t)).toBe(
      'Research 결과 · 본문',
    );
  });

  it('trigger input shows as trigger input · property, full input shows as trigger input · text', () => {
    expect(refText(definition, 'input.pr', t)).toBe('트리거 입력 · pr');
    expect(refText(definition, 'input', t)).toBe('트리거 입력 · 텍스트');
  });

  it('empty node shows as ID, missing node shows as specified ID', () => {
    expect(refText(definition, 'cond_1', t)).toBe('cond_1 결과 · 전체');
    expect(refText(definition, 'ghost.x', t)).toBe('ghost · x');
  });
});

describe('bindingText', () => {
  it('fixed value shows in quotes if text, otherwise as single-line JSON', () => {
    expect(bindingText(definition, { value: 'Research complete' }, t)).toBe(
      '"Research complete"',
    );
    expect(
      bindingText(definition, { value: 'First line\nSecond line' }, t),
    ).toBe('"First line Second line"');
    expect(bindingText(definition, { value: { a: [1, true] } }, t)).toBe(
      '{"a":[1,true]}',
    );
    expect(bindingText(definition, { value: null }, t)).toBe('null');
  });

  it('reference shows as node name', () => {
    expect(bindingText(definition, 'agent_k3f9x2ab.summary', t)).toBe(
      '{Research.summary}',
    );
  });

  it('composition replaces {{reference}} placeholder with the display path in braces', () => {
    expect(
      bindingText(
        definition,
        { template: 'Result: {{agent_k3f9x2ab.summary}} ({{ input.pr }})' },
        t,
      ),
    ).toBe('Result: {Research.summary} ({트리거 입력.pr})');
  });

  it('composition field follows same rules as core: open {{, empty field shows as plain text', () => {
    expect(bindingText(definition, { template: '{{input}} {{ 끝' }, t)).toBe(
      '{트리거 입력.텍스트} {{ 끝',
    );
    expect(bindingText(definition, { template: 'a {{}} b' }, t)).toBe(
      'a {{}} b',
    );
    expect(bindingText(definition, { template: '{{ghost x}}' }, t)).toBe(
      '{ghost x.전체}',
    );
  });

  it('returns a single-line JSON representation', () => {
    expect(bindingText(definition, { other: 1 }, t)).toBe('{"other":1}');
  });
});

describe('promptParts', () => {
  it('splits string template prompt into chips and text parts', () => {
    expect(
      promptParts(
        definition,
        {
          template:
            '{{agent_k3f9x2ab.url}}로 가서\n확인 ({{ input.pr }}, {{}})',
        },
        t,
      ),
    ).toEqual([
      {
        kind: 'chip',
        label: 'Research 결과 · url',
        source: 'Research',
        field: 'url',
        origin: 'agent',
      },
      { kind: 'text', text: '로 가서\n확인 (' },
      {
        kind: 'chip',
        label: '트리거 입력 · pr',
        source: '트리거 입력',
        field: 'pr',
        origin: 'trigger',
      },
      { kind: 'text', text: ', ' },
      // Empty slots have no target, so they remain as plain text.
      { kind: 'text', text: '{{}}' },
      { kind: 'text', text: ')' },
    ]);
  });

  it('text prompts with {{ }} are treated as one text piece, empty prompts have no pieces', () => {
    expect(promptParts(definition, '{{agent_k3f9x2ab.url}}처럼', t)).toEqual([
      { kind: 'text', text: '{{agent_k3f9x2ab.url}}처럼' },
    ]);
    expect(promptParts(definition, '', t)).toEqual([]);
  });
});

describe('promptText', () => {
  it('keeps line breaks and the same placeholders as input rows', () => {
    expect(
      promptText(
        definition,
        {
          template:
            '{{agent_k3f9x2ab.url}}로 가서\n결과를 확인하세요 ({{ input.pr }}, {{}})',
        },
        t,
      ),
    ).toBe('{Research.url}로 가서\n결과를 확인하세요 ({트리거 입력.pr}, {{}})');
  });

  it('text prompts with {{ }} remain unchanged as text', () => {
    expect(promptText(definition, '{{agent_k3f9x2ab.url}}처럼 적는다', t)).toBe(
      '{{agent_k3f9x2ab.url}}처럼 적는다',
    );
  });
});

describe('isTemplateBinding', () => {
  it('only objects with template text are considered composite', () => {
    expect(isTemplateBinding({ template: 'a {{n1}}' })).toBe(true);
    expect(isTemplateBinding({ template: 3 })).toBe(false);
    expect(isTemplateBinding({ value: 'a' })).toBe(false);
    expect(isTemplateBinding('n1')).toBe(false);
    expect(isTemplateBinding(null)).toBe(false);
  });
});

describe('schemaTypeLabel', () => {
  it('displays JSON Schema format as plain language', () => {
    expect(schemaTypeLabel({ type: 'string' }, t)).toBe('문자열');
    expect(schemaTypeLabel({ type: 'number' }, t)).toBe('숫자');
    expect(schemaTypeLabel({ type: 'integer' }, t)).toBe('정수');
    expect(schemaTypeLabel({ type: 'boolean' }, t)).toBe('참·거짓');
    expect(schemaTypeLabel({ type: 'string', enum: ['a', 'b'] }, t)).toBe(
      '선택지',
    );
    expect(schemaTypeLabel({ type: 'array', items: {} }, t)).toBe('배열');
    expect(schemaTypeLabel({ type: 'object' }, t)).toBe('객체');
  });

  it('returns null when format allows null, otherwise appears as form', () => {
    expect(schemaTypeLabel({ type: ['null', 'string'] }, t)).toBe('문자열');
    expect(schemaTypeLabel({ properties: {} }, t)).toBe('객체');
    expect(schemaTypeLabel({ items: {} }, t)).toBe('배열');
    expect(schemaTypeLabel({}, t)).toBe('값');
  });
});

describe('schemaProperties', () => {
  it('returns top-level property name and schema in order', () => {
    expect(
      schemaProperties({
        type: 'object',
        properties: { b: { type: 'string' }, a: true },
      }),
    ).toEqual([
      ['b', { type: 'string' }],
      ['a', {}],
    ]);
    expect(schemaProperties({ type: 'string' })).toEqual([]);
    expect(schemaProperties(undefined)).toEqual([]);
  });
});

describe('triggerLabel', () => {
  it('triggers show display name instead of ID, otherwise use start method name', () => {
    expect(triggerLabel({ on: 'cron', name: 'Morning' }, t)).toBe('Morning');
    expect(triggerLabel({ on: 'manual' }, t)).toBe('직접 트리거');
    expect(triggerLabel({ on: 'cron', name: '  ' }, t)).toBe('Cron');
    expect(triggerLabel({ on: 'cli' }, createT('en'))).toBe('CLI');
  });

  it('keeps sequence number to distinguish multiple triggers with same start method and no name', () => {
    const first = { on: 'manual' } as const;
    const named = { on: 'manual', name: '이슈 고르기' } as const;
    const second = { on: 'manual' } as const;
    const cron = { on: 'cron' } as const;
    const all = [first, named, second, cron];
    expect(triggerLabel(first, t, all)).toBe('직접 트리거 1');
    expect(triggerLabel(second, t, all)).toBe('직접 트리거 2');
    expect(triggerLabel(named, t, all)).toBe('이슈 고르기');
    // If only one unnamed trigger shares the same start pattern, no number is appended.
    expect(triggerLabel(cron, t, all)).toBe('Cron');
  });
});
