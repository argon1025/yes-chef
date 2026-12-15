import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Input, Select, Textarea } from './fields';
import { Switch } from './Switch';

describe('Input', () => {
  it('is labeled with a label', () => {
    render(<Input label="워크플로 ID" />);

    expect(screen.getByRole('textbox', { name: '워크플로 ID' })).toHaveClass(
      'w-input',
    );
  });

  it('hides the label but retains the name', () => {
    render(<Input label="찾기" hideLabel />);

    expect(screen.getByText('찾기')).toHaveClass('sr-only');
    expect(screen.getByRole('textbox', { name: '찾기' })).toBeInTheDocument();
  });

  it('connects help and errors to explanations and notifies of incorrect when error exists', () => {
    render(<Input label="ID" hint="영문과 숫자" error="이미 있는 ID입니다" />);

    const input = screen.getByRole('textbox', { name: 'ID' });
    expect(input).toHaveAccessibleDescription('영문과 숫자 이미 있는 ID입니다');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('reads help and field errors together even with external help', () => {
    render(
      <>
        <span id="guide">필수 항목</span>
        <Input
          id="name"
          label="이름"
          aria-describedby="guide"
          aria-invalid={false}
          hint="공백 제외"
          error="이름을 입력하세요"
        />
      </>,
    );
    const input = screen.getByLabelText('이름');
    expect(input).toHaveAccessibleDescription(
      '필수 항목 공백 제외 이름을 입력하세요',
    );
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('does not notify of incorrect when no error exists', () => {
    render(<Input label="ID" />);

    expect(screen.getByRole('textbox')).not.toHaveAttribute('aria-invalid');
  });

  it('passes through the input property unchanged', async () => {
    const onChange = vi.fn();
    render(<Input label="이름" placeholder="PR review" onChange={onChange} />);

    await userEvent.type(screen.getByPlaceholderText('PR review'), 'a');

    expect(onChange).toHaveBeenCalled();
  });
});

describe('Textarea', () => {
  it('is a multi-line input labeled with a label', async () => {
    render(<Textarea label="프롬프트" />);

    const textarea = screen.getByRole('textbox', { name: '프롬프트' });
    await userEvent.type(textarea, 'One line{enter}two lines');
    expect(textarea).toHaveValue('One line\ntwo lines');
  });
});

describe('Select', () => {
  it('is a selection labeled with a label and returns the selected value', async () => {
    const onChange = vi.fn();
    render(
      <Select
        label="언어"
        defaultValue="ko"
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="ko">한국어</option>
        <option value="en">English</option>
      </Select>,
    );

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '언어' }),
      'en',
    );

    expect(onChange).toHaveBeenCalledWith('en');
  });
});

describe('Switch', () => {
  function Controlled({ onChange }: { onChange?: (checked: boolean) => void }) {
    const [checked, setChecked] = useState(false);
    return (
      <Switch
        label="A2UI 화면 쓰기"
        hint="끄면 Markdown 텍스트로만 답합니다"
        checked={checked}
        onChange={(next) => {
          setChecked(next);
          onChange?.(next);
        }}
      />
    );
  }

  it('returns a named switch in the on state', () => {
    render(<Controlled />);

    const toggle = screen.getByRole('switch', { name: 'A2UI 화면 쓰기' });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(
      '끄면 Markdown 텍스트로만 답합니다',
    );
  });

  it('keeps track of changes when clicked or name is clicked or space is pressed', async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    const toggle = screen.getByRole('switch');

    await userEvent.click(toggle);
    expect(toggle).toBeChecked();
    await userEvent.click(screen.getByText('A2UI 화면 쓰기'));
    expect(toggle).not.toBeChecked();
    toggle.focus();
    await userEvent.keyboard(' ');
    expect(toggle).toBeChecked();

    expect(onChange.mock.calls).toEqual([[true], [false], [true]]);
  });

  it('keeps the state unchanged when off', async () => {
    const onChange = vi.fn();
    render(
      <Switch label="켜기" checked={false} onChange={onChange} disabled />,
    );

    await userEvent.click(screen.getByRole('switch'));

    expect(onChange).not.toHaveBeenCalled();
  });
});
