import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { createQueryClient } from '../api';
import { SentFiles } from '../conversation';
import { stubFetch } from '../test/fetch';
import { renderWithClient } from '../test/query';
import { FileWorkspace } from './FileWorkspace';

const stored = (filename: string, mediaType: string) => ({
  path: 'attachments/' + filename,
  filename,
  mediaType,
  size: 6,
});
const url = (name: string) =>
  '/api/chats/c1/workspace/file?path=attachments%2F' + name;

async function open(filename: string, mediaType: string) {
  stubFetch({ ['GET ' + url('note.txt')]: new Response('Hello') });
  renderWithClient(
    <FileWorkspace owner="chats" id="c1">
      <SentFiles files={[stored(filename, mediaType)]} />
    </FileWorkspace>,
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

it('shows text from the workspace of the conversation', async () => {
  const dialog = await open('note.txt', 'text/plain');
  expect(await dialog.findByText('Hello')).toBeInTheDocument();
});

it('offers a download for files the browser cannot show', async () => {
  const dialog = await open('data.bin', 'application/octet-stream');
  expect(dialog.getByText(/미리 볼 수 없습니다/)).toBeInTheDocument();
  expect(dialog.getByRole('link')).toHaveAttribute('download', 'data.bin');
});
