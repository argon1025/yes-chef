import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { I18nProvider } from '../i18n';
import { MarkdownField } from './fields';
import { renderMarkdownPreview } from './MarkdownText';

function Editor({ initial = '' }: { initial?: string }) {
  const [text, setText] = useState(initial);
  return (
    <I18nProvider language="en">
      <MarkdownField
        label="Notes"
        value={text}
        onChange={setText}
        renderPreview={renderMarkdownPreview}
      />
    </I18nProvider>
  );
}

const click = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));

it('keeps the selection across preview and toggles the same formatting off', async () => {
  render(<Editor initial="Check this API" />);
  const input = screen.getByRole<HTMLTextAreaElement>('textbox');
  input.setSelectionRange(6, 10);
  await click('Bold');
  expect(input).toHaveFocus();
  expect(input).toHaveValue('Check **this** API');
  await click('Preview');
  expect(screen.getByRole('strong')).toHaveTextContent('this');
  await click('Edit');
  expect(input).toHaveFocus();
  expect([input.selectionStart, input.selectionEnd]).toEqual([8, 12]);
  await userEvent.keyboard('{Meta>}b{/Meta}');
  expect(input).toHaveValue('Check this API');
});

it('puts the caret between new markers and ignores composing shortcuts', async () => {
  render(<Editor />);
  const input = screen.getByRole('textbox');
  expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled();
  await userEvent.click(input);
  fireEvent.keyDown(input, { ctrlKey: true, key: 'i', isComposing: true });
  expect(input).toHaveValue('');
  await userEvent.keyboard('{Control>}i{/Control}note');
  expect(input).toHaveValue('*note*');
});

it('previews multiline code without interpreting it as markup or loading draft images', async () => {
  render(
    <Editor
      initial={'**first**\nsecond\n\n![diagram](https://example.com/pixel)'}
    />,
  );
  const input = screen.getByRole<HTMLTextAreaElement>('textbox');
  input.setSelectionRange(0, '**first**\nsecond'.length);
  await click('Code');
  await click('Preview');
  expect(screen.getByRole('code')).toHaveTextContent('**first** second');
  expect(screen.getByText('diagram')).toBeVisible();
  expect(screen.queryByRole('img')).toBeNull();
});
