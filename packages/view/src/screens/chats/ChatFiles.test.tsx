import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { createQueryClient } from '../../api';
import { SentFiles } from '../../conversation';
import { stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import { ChatFiles } from './ChatFiles';

const stored = (filename: string, mediaType: string, size: number) => ({
  path: 'attachments/' + filename,
  filename,
  mediaType,
  size,
});
const url = (name: string) =>
  '/api/chats/c1/workspace/file?path=attachments%2F' + name;

async function open(filename: string, mediaType: string, size = 6) {
  stubFetch({ ['GET ' + url('note.txt')]: new Response('Hello') });
  renderWithClient(
    <ChatFiles chat="c1">
      <SentFiles files={[stored(filename, mediaType, size)]} />
    </ChatFiles>,
    createQueryClient(),
  );
  await userEvent.click(
    screen.getByRole('button', { name: filename + ' 미리보기' }),
  );
  return within(screen.getByRole('dialog', { name: filename }));
}

it('shows a sent image in a dialog and returns to it after closing', async () => {
  const dialog = await open('image.png', 'image/png');
  expect(dialog.getByRole('img', { name: 'image.png' })).toHaveAttribute(
    'src',
    url('image.png'),
  );
  expect(dialog.getByRole('link')).toHaveAttribute(
    'href',
    url('image.png') + '&download=1',
  );
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(
    screen.getByRole('button', { name: 'image.png 미리보기' }),
  ).toHaveFocus();
});

it.each([65536, 65537])(
  'marks a %i byte preview as partial only when the request omits bytes',
  async (size) => {
    const dialog = await open('note.txt', 'text/plain', size);
    expect(await dialog.findByText('Hello')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      url('note.txt'),
      expect.objectContaining({ headers: { Range: 'bytes=0-65535' } }),
    );
    expect(!!dialog.queryByText(/일부만 표시/)).toBe(size > 65536);
  },
);

it('offers a download for files the browser cannot show', async () => {
  const dialog = await open('data.bin', 'application/octet-stream');
  expect(dialog.getByText(/미리 볼 수 없습니다/)).toBeInTheDocument();
  expect(dialog.getByRole('link')).toHaveAttribute('download', 'data.bin');
});
