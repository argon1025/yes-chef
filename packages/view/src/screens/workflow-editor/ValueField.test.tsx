import { indexPlugins } from '../../plugins/model';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  AgentNode,
  JsonSchema,
  NodeBinding,
  WorkflowDefinition,
} from '@yes-chef/core/api';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '../../api';
import {
  agent,
  condition,
  definitionOf,
  edges,
  plugin,
} from '../../graph/fixtures';
import { createT } from '../../i18n';
import { stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import { pluginList } from '../../test/records';
import { refOptions } from './refs';
import type { FieldNote } from './fields';
import { PromptField, ValueField } from './ValueField';

const t = createT('ko');

const baseDefinition = definitionOf({
  input: { type: 'object', properties: { pr: { type: 'string' } } },
  nodes: [
    agent('agent_a', {
      name: 'Code review',
      output: {
        type: 'object',
        properties: { summary: { type: 'string', description: '요약' } },
      },
    }),
    condition('cond_c', { name: 'Is it mine' }),
    agent('agent_b', { name: '정리' }),
    plugin('plugin_p', { name: 'Report' }),
  ],
  edges: edges('agent_a>cond_c', 'cond_c>agent_b:true', 'agent_b>plugin_p'),
});

beforeEach(() => {
  stubFetch({ 'GET /api/plugins': pluginList() });
});

interface Harness {
  binding?: NodeBinding;
  schema?: JsonSchema;
  definition?: WorkflowDefinition;
}

/** One input field and a parent node that receives the connection and retransmits it */
function setup({
  binding,
  schema = { type: 'string' },
  definition = baseDefinition,
}: Harness = {}) {
  const changes: (NodeBinding | undefined)[] = [];
  let rename: (name: string) => void = () => {};
  function Parent() {
    const [value, setValue] = useState<NodeBinding | undefined>(binding);
    const [current, setCurrent] = useState(definition);
    rename = (name) =>
      setCurrent((old) => ({
        ...old,
        nodes: old.nodes.map((node) =>
          node.id === 'agent_a' ? { ...node, name } : node,
        ),
      }));
    return (
      <ValueField
        label="body"
        binding={value}
        onChange={(next) => {
          changes.push(next);
          setValue(next);
        }}
        plugins={indexPlugins(pluginList())}
        sources={refOptions(current, 'plugin_p', indexPlugins(pluginList()), t)}
        definition={current}
        schema={schema}
      />
    );
  }
  renderWithClient(<Parent />, createQueryClient());
  return {
    changes,
    last: () => changes.at(-1),
    rename: (name: string) => rename(name),
  };
}

const editor = () => screen.getByRole('textbox', { name: 'body' });
const chips = () =>
  [...editor().querySelectorAll('[data-ref]')].map((chip) => chip.textContent);

/**
 * Place the cursor at the `offset` position of the `index`-th child node (as if the user released the key from
 * `target`)
 */
function caretAt(node: Node, offset: number, target: HTMLElement = editor()) {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent.keyUp(target);
}

async function insertValue(name: string) {
  await userEvent.click(
    screen.getByRole('button', { name: 'body에 변수 삽입' }),
  );
  await userEvent.click(await screen.findByRole('option', { name }));
}

describe('returns text input field for ValueField', () => {
  it('replaces only the character matched by @-searched property', async () => {
    const field = setup();
    await userEvent.click(editor());
    await userEvent.keyboard('Report @');
    expect(
      await screen.findByRole('combobox', { name: '변수 찾기' }),
    ).toHaveFocus();
    await userEvent.keyboard('summary{Enter}');
    expect(editor()).toHaveFocus();
    expect(chips()).toEqual(['{Code review.summary}']);
    expect(field.last()).toEqual({ template: 'Report {{agent_a.summary}}' });
  });

  it('returns scroll completion as Promise and closes selector then continues input in browser', async () => {
    const original = Object.getOwnPropertyDescriptor(
      Element.prototype,
      'scrollIntoView',
    );
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: () => Promise.resolve(),
    });
    try {
      const field = setup();
      await userEvent.click(editor());
      await userEvent.keyboard('Report @summary{Enter}완료');
      expect(field.last()).toEqual({
        template: 'Report {{agent_a.summary}}완료',
      });
    } finally {
      if (original)
        Object.defineProperty(Element.prototype, 'scrollIntoView', original);
      else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    }
  });

  it('keeps email unchanged and retains original when @ list is closed', async () => {
    const field = setup();
    await userEvent.click(editor());
    await userEvent.keyboard('test@example.org');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.keyboard(' @{Escape}team');
    expect(field.last()).toEqual({ value: 'test@example.org @team' });
  });

  it('distinguishes between empty array and no value by adding and removing rows of numeric array', async () => {
    const field = setup({
      schema: { type: 'array', items: { type: 'integer' } },
      binding: { value: [1] },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'body 고정값 항목 추가' }),
    );
    expect(
      screen.getByRole('textbox', { name: 'body 고정값 항목 2' }),
    ).toHaveFocus();
    await userEvent.keyboard('2.5');
    expect(screen.getByText('정수를 입력하세요.')).toBeInTheDocument();
    expect(field.last()).toEqual({ value: [1, 2] });
    await userEvent.keyboard('{Backspace}{Backspace}');
    await userEvent.click(
      screen.getByRole('button', { name: 'body 고정값 항목 1 삭제' }),
    );
    expect(field.last()).toEqual({ value: [2] });
    await userEvent.click(
      screen.getByRole('button', { name: 'body 고정값 항목 1 삭제' }),
    );
    expect(field.last()).toEqual({ value: [] });
    await userEvent.click(screen.getByRole('button', { name: '빈 배열 해제' }));
    expect(field.last()).toBeUndefined();
  });

  it('returns text as a fixed value', async () => {
    const field = setup();
    await userEvent.click(editor());
    await userEvent.keyboard('Please confirm');
    expect(field.last()).toEqual({ value: 'Please confirm' });
  });

  it('groups value list by source and places the preceding node at the top', async () => {
    setup();
    await userEvent.click(
      screen.getByRole('button', { name: 'body에 변수 삽입' }),
    );
    const list = await screen.findByRole('listbox', {
      name: '선택 가능한 값',
    });
    const groups = within(list).getAllByRole('group');
    expect(groups.map((group) => group.textContent?.split('\n')[0])).toEqual([
      expect.stringContaining('정리'),
      expect.stringContaining('입력'),
      expect.stringContaining('기본 변수'),
      expect.stringContaining('Code review'),
    ]);
    expect(groups[0]).toHaveTextContent('직전 노드');
    expect(within(groups[2]!).getAllByRole('option')).toHaveLength(14);
    // Condition nodes do not produce results, so there is none
    expect(list).not.toHaveTextContent('Is it mine');
    expect(
      groups
        .filter((group) => group !== groups[2])
        .flatMap((group) => within(group).getAllByRole('option'))
        .map((option) => [
          option.getAttribute('aria-label'),
          option.textContent,
        ]),
    ).toEqual([
      ['정리 결과 · 본문', '{정리.본문}텍스트 (Markdown)'],
      ['트리거 입력 · 전체', '{트리거 입력.전체}객체 · pr'],
      ['트리거 입력 · pr', '{트리거 입력.pr}문자열'],
      ['Code review 결과 · 전체', '{Code review.전체}객체 · summary'],
      ['Code review 결과 · summary', '{Code review.summary}요약'],
    ]);
  });

  it('finds shared path as variable name and references it as a single entry, then saves as template', async () => {
    const field = setup();
    await userEvent.click(
      screen.getByRole('button', { name: 'body에 변수 삽입' }),
    );
    await userEvent.keyboard('$workflow.shared{Enter}');
    expect(chips()).toEqual(['{워크플로 공유 경로}']);
    expect(field.last()).toBe('$workflow.shared');
    await userEvent.keyboard('/report-');
    await insertValue('오늘 날짜');
    expect(field.last()).toEqual({
      template: '{{$workflow.shared}}/report-{{$today}}',
    });
  });

  it('inserts the selected value as a chip and saves mixed content as a template', async () => {
    const field = setup();
    await userEvent.click(editor());
    await userEvent.keyboard('Result: ');
    await insertValue('Code review 결과 · summary');

    expect(chips()).toEqual(['{Code review.summary}']);
    expect(field.last()).toEqual({ template: 'Result: {{agent_a.summary}}' });
    // A cursor appears behind the chip, allowing for continued input
    expect(editor()).toHaveFocus();
    await userEvent.keyboard(' 확인');
    expect(field.last()).toEqual({
      template: 'Result: {{agent_a.summary}} 확인',
    });
  });

  it('saves one chip as a reference and two chips as a template', async () => {
    const field = setup();
    await insertValue('트리거 입력 · pr');
    expect(field.last()).toBe('input.pr');
    await insertValue('정리 결과 · 본문');
    expect(field.last()).toEqual({ template: '{{input.pr}}{{agent_b}}' });
    expect(chips()).toEqual(['{트리거 입력.pr}', '{정리.본문}']);
  });

  it('places value at the last cursor position', async () => {
    const field = setup({ binding: { value: 'AB' } });
    caretAt(editor().firstChild!, 1);
    await insertValue('트리거 입력 · pr');
    expect(field.last()).toEqual({ template: 'A{{input.pr}}B' });
    expect(chips()).toEqual(['{트리거 입력.pr}']);
  });

  it('converts selected range into value', async () => {
    const field = setup({ binding: { value: 'abcd' } });
    const text = editor().firstChild!;
    const range = document.createRange();
    range.setStart(text, 1);
    range.setEnd(text, 3);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    fireEvent.keyUp(editor());
    await insertValue('트리거 입력 · pr');
    expect(field.last()).toEqual({ template: 'a{{input.pr}}d' });
  });

  it('retains the variable label after pasting identical text next to it', async () => {
    const field = setup({ binding: { template: 'Title {{agent_a.summary}}' } });
    editor().focus();
    const range = document.createRange();
    range.selectNodeContents(editor().firstChild!);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    await userEvent.paste('Title ');
    expect(field.changes).toHaveLength(0);
    expect(chips()).toEqual(['{Code review.summary}']);
    expect(
      editor().querySelector('[data-ref="agent_a.summary"] svg'),
    ).toBeInTheDocument();
  });

  it('deletes adjacent chip on Backspace and Delete', async () => {
    const field = setup({
      binding: { template: 'Result: {{agent_a.summary}} 끝' },
    });
    expect(chips()).toEqual(['{Code review.summary}']);
    expect(field.changes).toEqual([]);

    // Backspace at the very end of the chip
    editor().focus();
    caretAt(editor().childNodes[2]!, 0);
    await userEvent.keyboard('{Backspace}');
    expect(chips()).toEqual([]);
    expect(field.last()).toEqual({ value: 'Result:  끝' });

    // Reinsert and delete right before the chip
    caretAt(editor().firstChild!, 'Result: '.length);
    await insertValue('트리거 입력 · pr');
    expect(field.last()).toEqual({ template: 'Result: {{input.pr}} 끝' });
    caretAt(editor().firstChild!, 'Result: '.length);
    await userEvent.keyboard('{Delete}');
    expect(field.last()).toEqual({ value: 'Result:  끝' });
  });

  it('removes connection when only one chip is deleted', async () => {
    const field = setup({ binding: 'agent_a.summary' });
    editor().focus();
    caretAt(editor(), 1);
    await userEvent.keyboard('{Backspace}');
    expect(field.last()).toBeUndefined();
    expect(field.changes).toHaveLength(1);
  });

  it('deletes chips when range containing chips is removed', async () => {
    const field = setup({ binding: { template: 'a{{input}}b{{agent_b}}c' } });
    editor().focus();
    const range = document.createRange();
    range.setStart(editor().firstChild!, 1);
    range.setEnd(editor().childNodes[4]!, 0);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    await userEvent.keyboard('{Backspace}');
    expect(field.last()).toEqual({ value: 'ac' });
  });

  it('shows a resizable text editor for multiline fields and preserves lines around variables', async () => {
    const field = setup({ schema: { type: 'string', 'x-multiline': true } });
    expect(editor()).toHaveClass('vf-editor-multiline');
    expect(editor()).toHaveAttribute(
      'aria-placeholder',
      t('screen.editor.value.placeholder'),
    );
    await userEvent.click(editor());
    await userEvent.paste('Report\r\nSummary');
    await userEvent.keyboard('{Enter}');
    await insertValue('Code review 결과 · summary');
    expect(field.last()).toEqual({
      template: 'Report\nSummary\n{{agent_a.summary}}',
    });
  });

  it('Enter inserts a new line and pastes only text', async () => {
    const field = setup({ binding: 'input.pr' });
    expect(editor()).not.toHaveClass('vf-editor-multiline');
    editor().focus();
    caretAt(editor(), 1);
    await userEvent.keyboard('{Enter}');
    expect(field.last()).toEqual({ template: '{{input.pr}}\n' });
    await userEvent.paste('Pasted\r\ntext');
    expect(field.last()).toEqual({ template: '{{input.pr}}\nPasted\ntext' });
    expect(chips()).toEqual(['{트리거 입력.pr}']);
  });

  it('When node name changes, chip name updates but connections remain unchanged', async () => {
    const field = setup({ binding: { template: '{{agent_a.summary}}!' } });
    expect(chips()).toEqual(['{Code review.summary}']);
    field.rename('Reviewer');
    expect(await screen.findByText('{Reviewer.summary}')).toBeInTheDocument();
    expect(field.changes).toEqual([]);
  });

  it('References not in list appear as chips with error indication and can only be opened without modifying values', () => {
    const field = setup({
      binding: {
        template: '{{ghost.x}} {{agent_a.nothing}} {{cond_c}} {{input.pr}}',
      },
    });
    const problems = [...editor().querySelectorAll('[data-problem]')].map(
      (chip) => chip.textContent,
    );
    expect(problems).toEqual([
      '{ghost.x}',
      '{Code review.nothing}',
      '{Is it mine.전체}',
    ]);
    expect(chips()).toHaveLength(4);
    expect(
      screen.getByText(
        '목록에 없는 값 · ghost · x, Code review 결과 · nothing, Is it mine 결과 · 전체',
      ),
    ).toBeInTheDocument();
    expect(editor()).toHaveAccessibleDescription(
      expect.stringContaining('목록에 없는 값'),
    );
    expect(field.changes).toEqual([]);
  });

  it('During Korean character combinations, does not trigger alerts or re-render DOM. Notifies after completion', async () => {
    const field = setup({ binding: { value: '결과' } });
    const text = editor().firstChild as Text;
    fireEvent.compositionStart(editor());
    text.data = '결과ㅎ';
    fireEvent.input(editor(), { isComposing: true });
    text.data = '결과하';
    fireEvent.input(editor());
    expect(field.changes).toEqual([]);
    // When a parent is redrawn during a combination, keep the original text node unchanged
    field.rename('Reviewer');
    await screen.findByRole('textbox', { name: 'body' });
    expect(editor().firstChild).toBe(text);
    text.data = '결과한';
    fireEvent.compositionEnd(editor());
    expect(field.changes).toEqual([{ value: '결과한' }]);
    expect(editor().firstChild).toBe(text);
  });

  it('Enter to end combination does not create a new line', () => {
    const field = setup({ binding: { value: '가' } });
    fireEvent.compositionStart(editor());
    fireEvent.keyDown(editor(), { key: 'Enter', isComposing: true });
    fireEvent.compositionEnd(editor());
    expect(field.changes).toEqual([]);
    expect(editor().textContent).toBe('가');
  });

  it('When {{ is present in text alongside chips, does not save and shows a warning', async () => {
    const field = setup({ binding: { value: '{' } });
    caretAt(editor().firstChild!, 1);
    await insertValue('트리거 입력 · pr');
    expect(field.changes).toEqual([]);
    expect(
      screen.getByText(
        '저장하려면 텍스트에 입력한 ‘{{’ 또는 참조 값 바로 앞의 ‘{’를 삭제하세요.',
      ),
    ).toBeInTheDocument();
    expect(chips()).toEqual(['{트리거 입력.pr}']);
    // Save when modified
    editor().focus();
    caretAt(editor().firstChild!, 1);
    await userEvent.keyboard('{Backspace}');
    expect(field.last()).toBe('input.pr');
    expect(
      screen.queryByText(
        '저장하려면 텍스트에 입력한 ‘{{’ 또는 참조 값 바로 앞의 ‘{’를 삭제하세요.',
      ),
    ).not.toBeInTheDocument();
  });

  it('Values are entered via keyboard: use Tab to input, arrow and Enter to select', async () => {
    const field = setup();
    await userEvent.click(editor());
    await userEvent.keyboard('앞 ');
    await userEvent.tab();
    expect(
      screen.getByRole('button', { name: 'body에 변수 삽입' }),
    ).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    const search = await screen.findByRole('combobox', { name: '변수 찾기' });
    expect(search).toHaveFocus();
    await userEvent.keyboard('summary');
    await userEvent.keyboard('{Enter}');
    expect(field.last()).toEqual({ template: '앞 {{agent_a.summary}}' });
    expect(editor()).toHaveFocus();
  });

  it('Value list closes with Escape and focuses on the button', async () => {
    setup();
    const button = screen.getByRole('button', {
      name: 'body에 변수 삽입',
    });
    await userEvent.click(button);
    await screen.findByRole('dialog', { name: '변수 삽입' });
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('Searches for source and property', async () => {
    setup();
    await userEvent.click(
      screen.getByRole('button', { name: 'body에 변수 삽입' }),
    );
    await userEvent.keyboard('Code');
    expect(
      screen
        .getAllByRole('option')
        .map((option) => option.getAttribute('aria-label')),
    ).toEqual(['Code review 결과 · 전체', 'Code review 결과 · summary']);
    await userEvent.keyboard(' review.summary');
    expect(screen.getByRole('option')).toHaveTextContent(
      '{Code review.summary}',
    );
    await userEvent.keyboard('unmatched');
    expect(screen.getByRole('status')).toHaveTextContent(
      '검색 조건에 맞는 값이 없습니다.',
    );
  });
});

describe('ValueField: displays text that cannot be shown in connection', () => {
  it('returns value unchanged if number or object fixed value is provided and renders as JSON', async () => {
    const field = setup({ binding: { value: { text: '종료' } } });
    expect(
      screen.queryByRole('textbox', { name: 'body' }),
    ).not.toBeInTheDocument();
    const json = screen.getByRole('textbox', { name: 'body 고정값' });
    expect(JSON.parse((json as HTMLTextAreaElement).value)).toEqual({
      text: '종료',
    });
    expect(field.changes).toEqual([]);

    // Even if the text becomes JSON-formatted, keep it in JSON format until explicitly cleared
    await userEvent.clear(json);
    await userEvent.type(json, '"텍스트"');
    expect(field.last()).toEqual({ value: '텍스트' });
    expect(
      screen.getByRole('textbox', { name: 'body 고정값' }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'body 비우기' }));
    expect(field.last()).toBeUndefined();
    expect(editor()).toBeInTheDocument();
  });

  it('renders number fixed value as JSON and updates reference when value is selected', async () => {
    const field = setup({ binding: { value: 42 } });
    expect(screen.getByRole('textbox', { name: 'body 고정값' })).toHaveValue(
      '42',
    );
    await insertValue('트리거 입력 · pr');
    expect(field.last()).toBe('input.pr');
    expect(chips()).toEqual(['{트리거 입력.pr}']);
  });
});

describe('ValueField: does not accept text input', () => {
  it('number input accepts only number fixed value or a single value and does not mix with text or chips', async () => {
    const field = setup({ schema: { type: 'integer' } });
    expect(
      screen.queryByRole('textbox', { name: 'body' }),
    ).not.toBeInTheDocument();
    const input = screen.getByRole('textbox', { name: 'body 고정값' });
    await userEvent.type(input, '12');
    expect(field.last()).toEqual({ value: 12 });
    await userEvent.type(input, '.5');
    expect(screen.getByText('정수를 입력하세요.')).toBeInTheDocument();
    expect(field.last()).toEqual({ value: 12 });
    await userEvent.clear(input);
    expect(field.last()).toBeUndefined();

    await insertValue('Code review 결과 · summary');
    expect(field.last()).toBe('agent_a.summary');
    expect(screen.getByText('{Code review.summary}')).toBeInTheDocument();
    // When reselected, update. When removed, return to the fixed value input field
    await insertValue('트리거 입력 · pr');
    expect(field.last()).toBe('input.pr');
    await userEvent.click(
      screen.getByRole('button', { name: '트리거 입력 · pr 선택 해제' }),
    );
    expect(field.last()).toBeUndefined();
    expect(
      screen.getByRole('textbox', { name: 'body 고정값' }),
    ).toBeInTheDocument();
  });

  it('represents true/false and options as selection', async () => {
    const field = setup({ schema: { type: 'boolean' } });
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'body 고정값' }),
      '거짓',
    );
    expect(field.last()).toEqual({ value: false });
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'body 고정값' }),
      '선택 안 함',
    );
    expect(field.last()).toBeUndefined();
  });

  it('uses a picker for enumerated strings', async () => {
    const field = setup({
      schema: { type: 'string', enum: ['low', 'high'] },
      binding: { value: 'high' },
    });
    const select = screen.getByRole('combobox', { name: 'body 고정값' });
    expect(select).toHaveDisplayValue('high');
    await userEvent.selectOptions(select, 'low');
    expect(field.last()).toEqual({ value: 'low' });
  });

  it('renders unknown fixed value as JSON', () => {
    const field = setup({
      schema: { enum: ['low', 'high'] },
      binding: { value: 'mid' },
    });
    expect(screen.getByRole('textbox', { name: 'body 고정값' })).toHaveValue(
      '"mid"',
    );
    expect(field.changes).toEqual([]);
  });

  it('object input is rendered as JSON and becomes disconnected when cleared', async () => {
    const field = setup({ schema: { type: 'object' } });
    const json = screen.getByRole('textbox', { name: 'body 고정값' });
    await userEvent.type(json, '{{"a":1}');
    expect(field.last()).toEqual({ value: { a: 1 } });
    await userEvent.clear(json);
    expect(field.last()).toBeUndefined();
  });

  it('displays a template in a non-text field as read-only and allows clearing it', async () => {
    const field = setup({
      schema: { type: 'number' },
      binding: { template: '{{agent_a.summary}}개' },
    });
    expect(screen.getByText('{Code review.summary}')).toBeInTheDocument();
    expect(
      screen.getByText(/이 입력란에서는 문자열 템플릿을 사용할 수 없습니다/),
    ).toBeInTheDocument();
    expect(field.changes).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'body 비우기' }));
    expect(field.last()).toBeUndefined();
  });
});

/** One prompt input field and a parent that carries over the received prompt */
function setupPrompt({
  prompt = '',
  note,
}: { prompt?: AgentNode['prompt']; note?: FieldNote } = {}) {
  const changes: AgentNode['prompt'][] = [];
  function Parent() {
    const [value, setValue] = useState<AgentNode['prompt']>(prompt);
    return (
      <PromptField
        label="프롬프트"
        prompt={value}
        onChange={(next) => {
          changes.push(next);
          setValue(next);
        }}
        plugins={indexPlugins(pluginList())}
        sources={refOptions(
          baseDefinition,
          'plugin_p',
          indexPlugins(pluginList()),
          t,
        )}
        definition={baseDefinition}
        hint="입력과 직전 노드는 자동으로 함께 보냅니다."
        note={note}
      />
    );
  }
  renderWithClient(<Parent />, createQueryClient());
  return { changes, last: () => changes.at(-1) };
}

const promptBox = () => screen.getByRole('textbox', { name: '프롬프트' });
const promptChips = () =>
  [...promptBox().querySelectorAll('[data-ref]')].map(
    (chip) => chip.textContent,
  );

async function insertIntoPrompt(name: string) {
  await userEvent.click(
    screen.getByRole('button', { name: '프롬프트에 변수 삽입' }),
  );
  await userEvent.click(await screen.findByRole('option', { name }));
}

describe('PromptField: agent node prompt', () => {
  it('returns current task path and timestamp as chips', async () => {
    const field = setupPrompt();
    await insertIntoPrompt('현재 작업 경로');
    await userEvent.keyboard(' ');
    await insertIntoPrompt('현재 시각');
    expect(promptChips()).toEqual(['{현재 작업 경로}', '{현재 시각}']);
    expect(field.last()).toEqual({ template: '{{$task.workspace}} {{$now}}' });
    expect(promptBox().querySelector('[data-problem]')).toBeNull();
  });

  it('keeps newline and whitespace intact if no chips present', async () => {
    const field = setupPrompt();
    await userEvent.click(promptBox());
    await userEvent.keyboard('  Review it{Enter}끝');
    expect(field.last()).toBe('  Review it\n끝');
  });

  it('stores composition when value is inserted even with one chip', async () => {
    const field = setupPrompt();
    await insertIntoPrompt('Code review 결과 · summary');
    expect(field.last()).toEqual({ template: '{{agent_a.summary}}' });
    expect(promptBox()).toHaveFocus();
    await userEvent.keyboard('로 가서 결과를 확인하세요');
    expect(field.last()).toEqual({
      template: '{{agent_a.summary}}로 가서 결과를 확인하세요',
    });
    expect(promptChips()).toEqual(['{Code review.summary}']);
  });

  it('treats {{ }} in text prompts as plain text, not chips, and saves as text', async () => {
    const field = setupPrompt({ prompt: '{{agent_a.summary}}는 예시입니다' });
    expect(promptChips()).toEqual([]);
    expect(promptBox()).toHaveTextContent('{{agent_a.summary}}는 예시입니다');
    expect(field.changes).toEqual([]);

    promptBox().focus();
    caretAt(
      promptBox().firstChild!,
      '{{agent_a.summary}}는 예시입니다'.length,
      promptBox(),
    );
    await userEvent.keyboard('!');
    expect(field.last()).toBe('{{agent_a.summary}}는 예시입니다!');
  });

  it('displays template prompt as node name with chips, saves as text when all chips are removed', async () => {
    const field = setupPrompt({
      prompt: { template: '{{input.pr}}를 Report\n{{ghost.x}} 확인' },
    });
    expect(promptChips()).toEqual(['{트리거 입력.pr}', '{ghost.x}']);
    expect(promptBox().querySelector('[data-problem]')).toHaveTextContent(
      '{ghost.x}',
    );
    expect(promptBox()).toHaveAccessibleDescription(
      expect.stringContaining('목록에 없는 값 · ghost · x'),
    );
    expect(field.changes).toEqual([]);

    promptBox().focus();
    caretAt(promptBox(), 1, promptBox());
    await userEvent.keyboard('{Backspace}');
    expect(field.last()).toEqual({ template: '를 Report\n{{ghost.x}} 확인' });
    caretAt(promptBox().firstChild!, '를 Report\n'.length, promptBox());
    await userEvent.keyboard('{Delete}');
    expect(field.last()).toBe('를 Report\n 확인');
  });

  it('shows error when {{ and chips are mixed', async () => {
    const field = setupPrompt({ prompt: '{{example}} ' });
    caretAt(promptBox().firstChild!, 7, promptBox());
    await insertIntoPrompt('트리거 입력 · pr');
    expect(field.changes).toEqual([]);
    expect(promptBox()).toHaveAccessibleDescription(
      expect.stringContaining(
        '저장하려면 텍스트에 입력한 ‘{{’ 또는 참조 값 바로 앞의 ‘{’를 삭제하세요.',
      ),
    );
    expect(promptBox()).toHaveAttribute('aria-invalid', 'true');
  });

  it('inputs help and server warnings/errors into the input field', () => {
    setupPrompt({
      prompt: { template: '{{agent_b}}' },
      note: {
        warning: 'prompt — Some paths skip the referenced node',
        error: 'prompt — The referenced node does not exist: ghost',
      },
    });
    const box = promptBox();
    expect(box).toHaveAccessibleDescription(
      expect.stringContaining('자동으로 함께 보냅니다'),
    );
    expect(box).toHaveAccessibleDescription(
      expect.stringContaining('Some paths skip the referenced node'),
    );
    expect(box).toHaveAccessibleDescription(
      expect.stringContaining('The referenced node does not exist: ghost'),
    );
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('group', { name: '프롬프트' })).toBeInTheDocument();
  });

  it('keeps value list input identical to plugin input: the node immediately before output appears at the top', async () => {
    setupPrompt();
    await userEvent.click(
      screen.getByRole('button', {
        name: '프롬프트에 변수 삽입',
      }),
    );
    const list = await screen.findByRole('listbox', {
      name: '선택 가능한 값',
    });
    const groups = within(list).getAllByRole('group');
    expect(groups[0]).toHaveTextContent('정리');
    expect(groups[0]).toHaveTextContent('직전 노드');
    expect(within(groups[2]!).getAllByRole('option')).toHaveLength(14);
    expect(list).not.toHaveTextContent('Is it mine');
  });
});
