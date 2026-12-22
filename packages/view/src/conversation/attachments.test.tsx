import { MAX_ATTACHMENT_BYTES } from '@yes-chef/workflow';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { Composer } from './Composer';
import { pastedFiles } from './message';

const image = (name = 'image.png') =>
  new File(['pixels'], name, { type: 'image/png' });
const box = () => screen.getByRole('textbox');
const attached = () =>
  screen.queryAllByRole('listitem').map((item) => item.textContent);
const paste = (files: File[], text = '') =>
  fireEvent.paste(box(), { clipboardData: { files, getData: () => text } });

function setup(onSend = vi.fn()) {
  function Fixture() {
    const [draft, setDraft] = useState('');
    const [files, setFiles] = useState<File[]>([]);
    return (
      <Composer
        draft={draft}
        onDraft={setDraft}
        files={files}
        onFiles={setFiles}
        onSend={onSend}
        sending={false}
        error={null}
        renderPreview={(text) => text}
      />
    );
  }
  render(<Fixture />);
  return onSend;
}

it('attaches pasted images and chosen files, and removes one before sending', async () => {
  setup();
  paste([image()]);
  await userEvent.upload(
    document.querySelector<HTMLInputElement>('input[type=file]')!,
    [new File(['a'], 'a.pdf'), new File(['b'], 'b.txt')],
  );
  expect(attached()).toEqual(['image.png', 'a.pdf', 'b.txt']);
  await userEvent.click(
    screen.getByRole('button', { name: 'a.pdf 첨부 취소' }),
  );
  expect(attached()).toEqual(['image.png', 'b.txt']);
});

it('requires text, and clears text and files only after the message was sent', async () => {
  const onSend = setup();
  const file = image();
  paste([file]);
  expect(screen.getByRole('button', { name: '보내기' })).toBeDisabled();
  await userEvent.type(box(), 'Look{Enter}');
  expect(onSend).toHaveBeenCalledWith('Look', [file], expect.any(Function));
  // A failed request never calls back, so everything stays for another attempt.
  expect(box()).toHaveValue('Look');
  expect(attached()).toEqual(['image.png']);

  const sent = onSend.mock.calls[0]![2] as () => void;
  paste([image('later.png')]);
  await vi.waitFor(() => expect(attached()).toHaveLength(2));
  sent();
  // Files added while the message was being sent belong to the next one.
  await vi.waitFor(() => expect(attached()).toEqual(['later.png']));
  expect(box()).toHaveValue('');
});

const drag = (
  type: 'dragOver' | 'drop',
  files: File[],
  { target = document.body, types = ['Files'], isDirectory = false } = {},
) =>
  // fireEvent returns false when the default action was prevented.
  !fireEvent[type](target, {
    dataTransfer: {
      files,
      types,
      items: files.map(() => ({ webkitGetAsEntry: () => ({ isDirectory }) })),
    },
  });

it('attaches files dropped anywhere on the screen and shows where they go', () => {
  setup();
  expect(drag('dragOver', [])).toBe(true);
  expect(screen.getByText('여기에 놓아 첨부')).toBeInTheDocument();
  expect(drag('drop', [image('dropped.png'), new File(['a'], 'a.pdf')])).toBe(
    true,
  );
  expect(attached()).toEqual(['dropped.png', 'a.pdf']);
  expect(screen.queryByText('여기에 놓아 첨부')).toBeNull();
});

it('leaves dragged text to the browser and rejects folders', () => {
  setup();
  expect(drag('dragOver', [], { types: ['text/plain'] })).toBe(false);
  expect(screen.queryByText('여기에 놓아 첨부')).toBeNull();
  drag('drop', [new File([], 'folder')], { isDirectory: true });
  expect(screen.getByRole('alert')).toHaveTextContent(
    '파일만 첨부할 수 있습니다',
  );
  expect(attached()).toEqual([]);
});

it('does not attach files behind an open dialog, or open them in the browser', () => {
  setup();
  render(<div aria-modal="true" />);
  expect(drag('drop', [image()])).toBe(true);
  expect(attached()).toEqual([]);
});

it('refuses files beyond the total size limit and keeps the earlier ones', () => {
  setup();
  paste([image()]);
  const large = image('large.png');
  Object.defineProperty(large, 'size', { value: MAX_ATTACHMENT_BYTES });
  paste([large]);
  expect(screen.getByRole('alert')).toHaveTextContent('50MB');
  expect(attached()).toEqual(['image.png']);
});

it('keeps formatted text as text when the clipboard also holds its picture', () => {
  const files = [image()] as unknown as FileList;
  const clipboard = (html: string, plain: string) => ({
    files,
    getData: (type: string) => (type === 'text/html' ? html : plain),
  });
  expect(pastedFiles(clipboard('<table>', 'cells'))).toEqual([]);
  expect(pastedFiles(clipboard('<img>', ''))).toHaveLength(1);
  expect(pastedFiles(clipboard('', ''))).toHaveLength(1);
});
