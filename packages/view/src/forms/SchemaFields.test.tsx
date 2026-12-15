import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JsonObject, JsonSchema } from '@yes-chef/core/api';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SchemaFields, type SchemaFieldsProps } from './SchemaFields';

/** Acts like a parent by carrying a value and then passing back the updated value. */
function Harness({
  initial = {},
  onChange,
  ...props
}: Omit<SchemaFieldsProps, 'value' | 'onChange'> & {
  initial?: JsonObject;
  onChange?(next: JsonObject): void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <SchemaFields
      {...props}
      value={value}
      onChange={(next) => {
        onChange?.(next);
        setValue(next);
      }}
    />
  );
}

function setup(
  schema: JsonSchema,
  props: Partial<Parameters<typeof Harness>[0]> = {},
) {
  const onChange = vi.fn<(next: JsonObject) => void>();
  const onProblemChange = vi.fn<(problem: boolean) => void>();
  const view = render(
    <Harness
      schema={schema}
      onChange={onChange}
      onProblemChange={onProblemChange}
      {...props}
    />,
  );
  const last = () => onChange.mock.lastCall?.[0];
  return { ...view, onChange, onProblemChange, last };
}

const object = (
  properties: Record<string, unknown>,
  required: string[] = [],
): JsonSchema => ({ type: 'object', properties, required });

describe('SchemaFields', () => {
  it('keeps only valid rows in the array and retains invalid integers until corrected', async () => {
    const { last, onProblemChange } = setup(
      object({ counts: { type: 'array', items: { type: 'integer' } } }),
      { initial: { counts: [1] } },
    );
    const add = screen.getByRole('button', { name: 'counts 항목 추가' });
    await userEvent.click(add);
    await userEvent.keyboard('1.5');
    expect(onProblemChange).toHaveBeenLastCalledWith(true);
    const second = screen.getByRole('textbox', { name: 'counts 항목 2' });
    expect(second).toHaveValue('1.5');
    await userEvent.clear(second);
    await userEvent.type(second, '25');
    expect(last()).toEqual({ counts: [1, 25] });
    expect(onProblemChange).toHaveBeenLastCalledWith(false);
    await userEvent.click(
      screen.getByRole('button', { name: 'counts 항목 1 삭제' }),
    );
    expect(last()).toEqual({ counts: [25] });
  });

  it('discards row drafts when a plugin reload changes an array field to plain JSON', async () => {
    const initial = { counts: [1] };
    const { rerender } = setup(
      object({ counts: { type: 'array', items: { type: 'integer' } } }),
      { initial },
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'counts 항목 추가' }),
    );
    // Values up to 2 are reflected as integers; 2.5 is treated as a string input.
    await userEvent.keyboard('2.5');
    rerender(<Harness schema={object({ counts: {} })} initial={initial} />);
    expect(screen.getByRole('textbox', { name: 'counts' })).toHaveValue(
      '[\n  1,\n  2\n]',
    );
    rerender(
      <Harness
        schema={object({
          counts: { type: 'array', items: { type: 'integer' } },
        })}
        initial={initial}
      />,
    );
    expect(screen.getByRole('textbox', { name: 'counts 항목 2' })).toHaveValue(
      '2',
    );
  });

  it('keeps JSON format when the stored array is of a different type', () => {
    setup(object({ tags: { type: 'array', items: { type: 'string' } } }), {
      initial: { tags: [1] },
    });
    expect(screen.getByRole('textbox', { name: 'tags' })).toHaveValue(
      JSON.stringify([1], null, 2),
    );
    expect(
      screen.queryByRole('button', { name: 'tags 항목 추가' }),
    ).not.toBeInTheDocument();
  });

  it('displays an input field for each property with name, description, and required flag', () => {
    setup(
      object(
        {
          chatId: { type: 'string', title: '채팅방 ID', description: '숫자' },
          text: { type: 'string' },
        },
        ['chatId'],
      ),
    );

    const chat = screen.getByRole('textbox', { name: '채팅방 ID (필수)' });
    expect(chat).toHaveAccessibleDescription('숫자');
    expect(chat).toBeRequired();
    expect(screen.getByRole('textbox', { name: 'text' })).not.toBeRequired();
  });

  it('notifies of the value entered in the text field and removes the property when cleared', async () => {
    const { last } = setup(object({ chatId: { type: 'string' } }), {
      initial: { keep: 1 },
    });
    const input = screen.getByRole('textbox', { name: 'chatId' });

    await userEvent.type(input, '12');
    expect(last()).toEqual({ keep: 1, chatId: '12' });

    await userEvent.clear(input);
    expect(last()).toEqual({ keep: 1 });
  });

  it('shows the current value in the input field', () => {
    setup(
      object({
        url: { type: 'string' },
        count: { type: 'integer' },
        on: { type: 'boolean' },
        mode: { enum: ['fast', 'slow'] },
        tags: { type: 'array' },
      }),
      {
        initial: {
          url: 'https://x',
          count: 3,
          on: true,
          mode: 'slow',
          tags: ['a'],
        },
      },
    );

    expect(screen.getByRole('textbox', { name: 'url' })).toHaveValue(
      'https://x',
    );
    expect(screen.getByRole('textbox', { name: 'count' })).toHaveValue('3');
    expect(screen.getByRole('switch', { name: 'on' })).toBeChecked();
    expect(screen.getByRole('combobox', { name: 'mode' })).toHaveDisplayValue(
      'slow',
    );
    expect(screen.getByRole('textbox', { name: 'tags' })).toHaveValue(
      '[\n  "a"\n]',
    );
  });

  describe('secret (format: password)', () => {
    const schema = object({
      botToken: { type: 'string', format: 'password', title: '봇 토큰' },
    });

    it('enters the password and notifies of the entered value', async () => {
      const { last } = setup(schema);
      const input = screen.getByLabelText('봇 토큰');

      expect(input).toHaveAttribute('type', 'password');
      expect(input).not.toHaveAttribute('placeholder');
      await userEvent.type(input, 'secret');

      expect(last()).toEqual({ botToken: 'secret' });
    });

    it('keeps secret hidden and prompts to edit', () => {
      setup(schema, { secrets: ['botToken'] });
      const input = screen.getByLabelText('봇 토큰');

      expect(input).toHaveValue('');
      expect(input).toHaveAttribute(
        'placeholder',
        '저장된 값을 변경하려면 새 값을 입력하세요.',
      );
    });
  });

  it('shows selected value and removes when none is chosen', async () => {
    const { last } = setup(
      object(
        {
          mode: { enum: ['fast', 3, null], title: '방식' },
          level: { enum: ['a', 'b'] },
        },
        ['level'],
      ),
    );
    const mode = screen.getByRole('combobox', { name: '방식' });
    expect(
      screen
        .getAllByRole('option')
        .slice(0, 4)
        .map((option) => option.textContent),
    ).toEqual(['선택 안 함', 'fast', '3', 'null']);
    expect(
      screen.getByRole('combobox', { name: 'level (필수)' }),
    ).toHaveDisplayValue('선택하세요');

    await userEvent.selectOptions(mode, '3');
    expect(last()).toEqual({ mode: 3 });

    await userEvent.selectOptions(mode, '선택 안 함');
    expect(last()).toEqual({});
  });

  it('distinguishes between unselected and false for boolean input', async () => {
    const { last } = setup(object({ silent: { type: 'boolean' } }, ['silent']));
    const field = screen.getByRole('combobox', { name: 'silent (필수)' });
    expect(field).toHaveValue('');
    await userEvent.selectOptions(field, '거짓');
    expect(last()).toEqual({ silent: false });
    await userEvent.selectOptions(field, '선택하세요');
    expect(last()).toEqual({});
  });

  it('shows switch on and off values', async () => {
    const { last } = setup(object({ silent: { type: 'boolean' } }));
    const toggle = screen.getByRole('switch', { name: 'silent' });

    await userEvent.click(toggle);
    expect(last()).toEqual({ silent: true });

    await userEvent.click(toggle);
    expect(last()).toEqual({ silent: false });
  });

  describe('number input field', () => {
    it('reads and displays value as number, removes when empty', async () => {
      const { last } = setup(object({ limit: { type: 'number' } }));
      const input = screen.getByRole('textbox', { name: 'limit' });

      await userEvent.type(input, '1.5');
      expect(input).toHaveValue('1.5');
      expect(last()).toEqual({ limit: 1.5 });

      await userEvent.clear(input);
      expect(last()).toEqual({});
    });

    it('shows error in field if not a number and persists until corrected', async () => {
      const { onChange, onProblemChange, last } = setup(
        object({ limit: { type: 'integer' } }),
      );
      const input = screen.getByRole('textbox', { name: 'limit' });

      await userEvent.type(input, '2.5');

      expect(input).toBeInvalid();
      expect(input).toHaveAccessibleDescription('정수를 입력하세요.');
      expect(onProblemChange).toHaveBeenLastCalledWith(true);
      expect(onChange.mock.calls.map(([next]) => next)).toEqual([{ limit: 2 }]);

      await userEvent.clear(input);
      await userEvent.type(input, 'x');
      expect(input).toHaveAccessibleDescription('숫자를 입력하세요.');

      await userEvent.clear(input);
      await userEvent.type(input, '7');
      expect(input).toBeValid();
      expect(onProblemChange).toHaveBeenLastCalledWith(false);
      expect(last()).toEqual({ limit: 7 });
    });
  });

  describe('JSON input field', () => {
    it('accepts objects, arrays, and untyped properties, displays JSON value', async () => {
      const { last } = setup(object({ extra: { type: 'object' } }));
      const input = screen.getByRole('textbox', { name: 'extra' });

      // `{{` and `[[` are user events corresponding to the characters `{` and `[`.
      await userEvent.type(input, '{{"a": [[1]}');

      expect(last()).toEqual({ extra: { a: [1] } });
      expect(input).toHaveValue('{"a": [1]}');
    });

    it('shows error if not JSON and persists until corrected', async () => {
      const { onProblemChange } = setup(object({ extra: {} }));
      const input = screen.getByRole('textbox', { name: 'extra' });

      await userEvent.type(input, '{{');

      expect(input).toBeInvalid();
      expect(input).toHaveAccessibleDescription(
        expect.stringContaining('JSON 형식이 올바르지 않습니다.'),
      );
      expect(onProblemChange).toHaveBeenLastCalledWith(true);
    });
  });

  it('returns input field with updated value when parent changes', async () => {
    const schema = object({ count: { type: 'number' } });
    const { rerender } = render(
      <SchemaFields schema={schema} value={{ count: 1 }} onChange={() => {}} />,
    );
    const input = screen.getByRole('textbox', { name: 'count' });
    await userEvent.type(input, 'x');

    rerender(
      <SchemaFields schema={schema} value={{ count: 5 }} onChange={() => {}} />,
    );

    expect(input).toHaveValue('5');
    expect(input).toBeValid();
  });

  it('keeps error when item is removed', async () => {
    const { onProblemChange, unmount } = setup(
      object({ count: { type: 'number' } }),
    );
    await userEvent.type(screen.getByRole('textbox', { name: 'count' }), 'x');

    unmount();

    expect(onProblemChange).toHaveBeenLastCalledWith(false);
  });

  it('keeps error when two fields are invalid even if one is fixed or one is deleted', async () => {
    const count = { type: 'integer' };
    const { onProblemChange, rerender } = setup(object({ count, more: count }));
    const first = screen.getByRole('textbox', { name: 'count' });
    await userEvent.type(first, 'a');
    await userEvent.type(screen.getByRole('textbox', { name: 'more' }), 'b');
    await userEvent.clear(first);
    expect(onProblemChange).toHaveBeenLastCalledWith(true);
    rerender(
      <Harness schema={object({ count })} onProblemChange={onProblemChange} />,
    );
    expect(onProblemChange).toHaveBeenLastCalledWith(false);
  });

  it('keeps independent property editing and deletion from base object', async () => {
    const { last } = setup(object({ ['__proto__']: { type: 'string' } }));
    const input = screen.getByRole('textbox', { name: '__proto__' });
    await userEvent.type(input, 'ok');
    expect(last()).toEqual({ ['__proto__']: 'ok' });
    await userEvent.clear(input);
    expect(last()).toEqual({});
  });

  it('keeps all input fields disabled when disabled', () => {
    setup(
      object({
        a: { type: 'string' },
        b: { type: 'boolean' },
        c: { enum: ['x'] },
        d: { type: 'object' },
      }),
      { disabled: true },
    );

    for (const name of ['a', 'd']) {
      expect(screen.getByRole('textbox', { name })).toBeDisabled();
    }
    expect(screen.getByRole('switch', { name: 'b' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'c' })).toBeDisabled();
  });

  it('sets input field id using idPrefix', () => {
    setup(object({ chatId: { type: 'string' } }), { idPrefix: 'params' });

    expect(screen.getByRole('textbox', { name: 'chatId' })).toHaveAttribute(
      'id',
      'params-chatId',
    );
  });

  it('renders nothing when there are no properties', () => {
    const { container } = setup({ type: 'object' });

    expect(container).toBeEmptyDOMElement();
  });
});
