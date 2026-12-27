import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JsonSchema } from '@yes-chef/core/api';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SchemaEditor, type SchemaEditorProps } from './SchemaEditor';
// Excludes external library conversion time from the time limit of the first edit action.
import './SchemaFields';

type Value = JsonSchema | undefined;

function setup(
  initial?: Value,
  props: Partial<Omit<SchemaEditorProps, 'value' | 'onChange'>> = {},
) {
  const onChange = vi.fn<(value: Value) => void>();
  function Harness() {
    const [value, setValue] = useState<Value>(initial);
    return (
      <SchemaEditor
        label="출력 스키마"
        textLabel="텍스트 (Markdown)"
        textHint="텍스트 도움말"
        {...props}
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
    );
  }
  render(<Harness />);
  return {
    onChange,
    value: () =>
      onChange.mock.calls.length ? onChange.mock.lastCall?.[0] : initial,
  };
}

const radio = (name: string) => screen.getByRole('radio', { name });
const button = (name: string) => screen.getByRole('button', { name });
const json = () => screen.getByRole('textbox', { name: '출력 스키마 JSON' });
const modal = async () =>
  within(await screen.findByRole('dialog', { name: '출력 스키마 구조 편집' }));
const addProperty = () => screen.findByRole('button', { name: '속성 추가' });
const preview = () =>
  JSON.parse(screen.getByRole('figure').querySelector('pre')!.textContent!);

const nested: JsonSchema = {
  type: 'object',
  properties: {
    files: { type: 'array', items: { type: 'string', minLength: 1 } },
  },
};

describe('SchemaEditor', () => {
  it('edits typed defaults without changing other constraints or losing zero and false', async () => {
    const original = {
      type: 'object',
      required: ['mode'],
      properties: {
        title: { type: 'string' },
        mode: { type: 'string', enum: ['fast', 'slow'] },
        count: { type: 'integer', minimum: 0 },
        nested: {
          type: 'object',
          properties: { enabled: { type: 'boolean' } },
        },
      },
    };
    const { value } = setup(original, { manualDefaults: true });
    expect(screen.queryByRole('button', { name: '기본값' })).toBeNull();
    await userEvent.click(button('구조 편집'));
    const editor = await modal();
    const field = (name: string) => within(editor.getByRole('group', { name }));
    for (const expand of await editor.findAllByRole('button', {
      name: '펼치기',
    }))
      await userEvent.click(expand);
    await userEvent.click(
      await editor.findByRole('button', { name: '펼치기' }),
    );
    await userEvent.type(
      field('title').getByRole('textbox', { name: '기본값' }),
      'Summary',
    );
    const mode = field('mode').getByRole('combobox', { name: '기본값' });
    const option = await editor.findByText('fast', { selector: 'span' });
    expect(option).toAppearBefore(mode);
    await userEvent.selectOptions(mode, 'slow');
    const count = field('count').getByRole('textbox', { name: '기본값' });
    await userEvent.type(count, 'bad');
    expect(button('적용')).toBeDisabled();
    await userEvent.clear(count);
    await userEvent.type(count, '0');
    await userEvent.selectOptions(
      field('nested.enabled').getByRole('combobox', { name: '기본값' }),
      'false',
    );
    await userEvent.clear(
      field('title').getByRole('textbox', { name: '기본값' }),
    );
    await userEvent.click(button('실행 취소'));
    await userEvent.click(button('적용'));
    expect(value()).toEqual({
      type: 'object',
      required: ['mode'],
      properties: {
        title: { type: 'string', default: 'Summary' },
        mode: { type: 'string', enum: ['fast', 'slow'], default: 'slow' },
        count: { type: 'integer', minimum: 0, default: 0 },
        nested: {
          type: 'object',
          properties: { enabled: { type: 'boolean', default: false } },
        },
      },
    });
  });

  it('applies changes only to original after editing nested property, undo, retry, and JSON edit', async () => {
    const original = {
      type: 'object',
      additionalProperties: false,
      properties: {
        user: {
          type: 'object',
          description: '담당자',
          properties: {
            name: { type: 'string', minLength: 2, title: '표시 이름' },
            roles: {
              type: 'array',
              items: { type: 'string', enum: ['read', 'write'] },
              uniqueItems: true,
            },
          },
        },
      },
    };
    const { value, onChange } = setup(original);
    await userEvent.click(screen.getByRole('button', { name: '구조 편집' }));
    const editor = await modal();
    await userEvent.click(
      await editor.findByRole('button', { name: '펼치기' }),
    );
    expect(await editor.findByText('roles')).toBeInTheDocument();
    expect(editor.queryByText(/기본값/)).toBeNull();
    const optional = editor.getAllByRole('button', { name: '선택' });
    await userEvent.click(optional[1]!);
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(editor.getByRole('button', { name: '실행 취소' }));
    expect(editor.getByRole('button', { name: '적용' })).toBeDisabled();
    await userEvent.click(editor.getByRole('button', { name: '다시 실행' }));
    await userEvent.click(
      editor.getByRole('button', { name: 'JSON으로 편집' }),
    );
    const draft = JSON.parse((json() as HTMLTextAreaElement).value);
    expect(draft).toMatchObject(original);
    expect(draft.properties.user.required).toEqual(['name']);
    await userEvent.click(editor.getByRole('button', { name: '적용' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(value()).toMatchObject(original);
    expect(value()).toMatchObject({
      properties: { user: { required: ['name'] } },
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('returns to the open button of original structure edit when closing new property with Esc', async () => {
    setup(nested);
    await userEvent.click(button('구조 편집'));
    const opener = await addProperty();
    await userEvent.click(opener);
    const inner = await screen.findByRole('dialog', { name: /새 속성/ });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(inner).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
    expect(
      screen.getByRole('dialog', { name: '출력 스키마 구조 편집' }),
    ).toBeInTheDocument();
  });

  it('does not apply changes when adding array property and then undoing', async () => {
    const { value, onChange } = setup(nested);
    await userEvent.click(screen.getByRole('button', { name: '구조 편집' }));
    const editor = await modal();
    await userEvent.click(await addProperty());
    const add = within(await screen.findByRole('dialog', { name: /새 속성/ }));
    await userEvent.type(
      add.getByRole('textbox', { name: '속성 이름' }),
      '태그',
    );
    await userEvent.click(add.getByRole('button', { name: /배열 여러 항목/ }));
    await userEvent.click(add.getByRole('button', { name: '추가' }));
    expect(await editor.findByText('태그')).toBeInTheDocument();
    expect(editor.getByRole('button', { name: '적용' })).toBeEnabled();
    await userEvent.click(editor.getByRole('button', { name: '취소' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(value()).toEqual(nested);
  });

  it('keeps text when canceling first JSON object selection, and explicitly applies empty object too', async () => {
    const { value, onChange } = setup();
    expect(radio('텍스트 (Markdown)')).toBeChecked();
    expect(screen.getByText('텍스트 도움말')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    await userEvent.click(radio('JSON 객체'));
    const editor = await modal();
    await userEvent.click(editor.getByRole('button', { name: '취소' }));
    expect(radio('텍스트 (Markdown)')).toBeChecked();
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(radio('JSON 객체'));
    await userEvent.click(
      (await modal()).getByRole('button', { name: '적용' }),
    );
    expect(value()).toEqual({ type: 'object', properties: {} });
    expect(preview()).toEqual({});
  });

  it('keeps input example and structure edit button only and preserves text and ogado previous constraints and nesting property', async () => {
    const original = {
      type: 'object',
      properties: {
        user: {
          type: 'object',
          properties: {
            active: { type: 'boolean', default: false },
            age: { type: 'integer', minimum: 0 },
          },
        },
        roles: {
          type: 'array',
          items: { type: 'string', enum: ['read', 'write'] },
        },
        custom: { type: 'string', examples: ['문구'] },
      },
    };
    const { value, onChange } = setup(original);
    expect(screen.getByText('출력 스키마 예시')).toBeInTheDocument();
    expect(preview()).toEqual({
      user: { active: false, age: 0 },
      roles: ['read'],
      custom: '문구',
    });
    expect(screen.getAllByRole('button')).toEqual([button('구조 편집')]);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(radio('텍스트 (Markdown)'));
    expect(value()).toBeUndefined();
    expect(screen.queryByRole('figure')).not.toBeInTheDocument();
    await userEvent.click(radio('JSON 객체'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(value()).toEqual(original);
  });

  it('keeps original when JSON is invalid or not an object and blocks transition and application', async () => {
    const { onChange } = setup(nested);
    await userEvent.click(button('구조 편집'));
    const editor = await modal();
    await userEvent.click(button('JSON으로 편집'));
    for (const [text, error] of [
      ['', '값을 입력하세요.'],
      ['[1', 'JSON 형식이 올바르지 않습니다'],
      ['[]', 'JSON 객체('],
    ] as const) {
      await userEvent.clear(json());
      if (text) await userEvent.paste(text);
      expect(json()).toHaveAccessibleDescription(
        expect.stringContaining(error),
      );
      for (const label of ['적용', 'JSON 정렬', '구조로 돌아가기'])
        expect(editor.getByRole('button', { name: label })).toBeDisabled();
    }
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(preview()).toEqual({ files: ['string'] });
  });

  it('returns new property when JSON is sorted and converted back. Changes example only on application', async () => {
    const { value, onChange } = setup(nested);
    const next = {
      type: 'object',
      properties: { newKey: { type: 'number', default: 7 } },
    };
    await userEvent.click(button('구조 편집'));
    await modal();
    await userEvent.click(button('JSON으로 편집'));
    await userEvent.clear(json());
    await userEvent.paste(JSON.stringify(next));
    await userEvent.click(button('JSON 정렬'));
    expect(json()).toHaveValue(JSON.stringify(next, null, 2));
    await userEvent.click(button('구조로 돌아가기'));
    expect(await screen.findByText('newKey')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(button('적용'));
    expect(value()).toEqual(next);
    expect(preview()).toEqual({ newKey: 7 });
  });

  it('keeps existing array schema open in popup and does not overwrite with object', async () => {
    const original = { type: 'array', items: { type: 'string' } };
    const { onChange } = setup(original);
    expect(radio('JSON 배열')).toBeChecked();
    expect(preview()).toEqual(['string']);
    await userEvent.click(button('구조 편집'));
    await modal();
    expect(json()).toHaveValue(JSON.stringify(original, null, 2));
    expect(button('구조로 돌아가기')).toBeDisabled();
    expect(button('적용')).toBeDisabled();
    await userEvent.click(button('취소'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps original property even when adding or renaming with same name', async () => {
    const original = {
      type: 'object',
      properties: {
        files: { type: 'array', items: { type: 'string' } },
        count: { type: 'number', minimum: 1 },
      },
    };
    const { onChange } = setup(original);
    await userEvent.click(button('구조 편집'));
    const editor = await modal();
    await userEvent.click(await addProperty());
    const add = within(await screen.findByRole('dialog', { name: /새 속성/ }));
    await userEvent.type(
      add.getByRole('textbox', { name: '속성 이름' }),
      'files',
    );
    await userEvent.click(add.getByRole('button', { name: '추가' }));
    expect(await editor.findByRole('alert')).toHaveTextContent('같은 이름');
    expect(button('적용')).toBeDisabled();
    await userEvent.click(button('count'));
    const name = editor.getByDisplayValue('count');
    await userEvent.clear(name);
    await userEvent.type(name, 'files{Enter}');
    expect(button('count')).toBeInTheDocument();
    expect(button('적용')).toBeDisabled();
    await userEvent.click(button('JSON으로 편집'));
    expect(JSON.parse((json() as HTMLTextAreaElement).value)).toEqual(original);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps edit window open when Esc is pressed in new property panel', async () => {
    setup(nested);
    await userEvent.click(button('구조 편집'));
    await modal();
    await userEvent.click(await addProperty());
    const add = await screen.findByRole('dialog', { name: /새 속성/ });
    await userEvent.click(
      within(add).getByRole('textbox', { name: '속성 이름' }),
    );
    await userEvent.keyboard('{Escape}');
    expect(
      screen.queryByRole('dialog', { name: /새 속성/ }),
    ).not.toBeInTheDocument();
    expect(await modal()).toBeDefined();
  });

  it('shows server validation warnings and errors in settings panel and focuses on selected format before and after edit', async () => {
    setup(nested, { id: 'output', note: { error: '오류', warning: '경고' } });
    expect(screen.getByRole('alert')).toHaveTextContent('오류');
    expect(screen.getByText('경고')).toBeInTheDocument();
    expect(radio('JSON 객체')).toHaveAttribute('id', 'output');
    await userEvent.click(radio('텍스트 (Markdown)'));
    expect(radio('텍스트 (Markdown)')).toHaveAttribute('id', 'output');
    expect(screen.getByRole('alert')).toHaveTextContent('오류');
  });
});
