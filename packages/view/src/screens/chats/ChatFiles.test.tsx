import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { createQueryClient } from '../../api';
import { Markdown } from '../../conversation/Markdown';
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

function renderLink(href: string) {
  renderWithClient(
    <ChatFiles chat="c1">
      <Markdown
        text={'[Read draft](' + href + ') [Web](https://example.org/)'}
      />
    </ChatFiles>,
    createQueryClient(),
  );
}

it('previews a linked workspace file in its own chat and keeps web links external', async () => {
  const path = 'reports/초안 1.txt';
  const url =
    '/api/chats/c1/workspace/file?path=' +
    encodeURIComponent(path).replace('%20', '+');
  const requests = stubFetch({
    ['HEAD ' + url]: new Response(null, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': '5',
      },
    }),
    ['GET ' + url]: new Response('Draft'),
  });
  renderLink('./reports/초안%201.txt');
  expect(screen.getByRole('link', { name: 'Web' })).toHaveAttribute(
    'target',
    '_blank',
  );
  expect(requests).toHaveLength(0);
  await userEvent.click(screen.getByRole('button', { name: 'Read draft' }));
  const dialog = within(screen.getByRole('dialog', { name: '초안 1.txt' }));
  expect(await dialog.findByText('Draft')).toBeVisible();
  expect(dialog.getByRole('link')).toHaveAttribute('href', url + '&download=1');
  expect(requests.map((r) => r.method)).toEqual(['HEAD', 'GET']);
});
it.each(['../outside.txt', '%2e%2e/out.txt', '/abs.txt', './missing.txt'])(
  'keeps unavailable workspace target %s inside the app',
  async (href) => {
    const requests = stubFetch();
    renderLink(href);
    await userEvent.click(screen.getByRole('button', { name: 'Read draft' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(
      (await dialog.findAllByText('이 대화에서 파일을 열 수 없습니다.')).length,
    ).toBeGreaterThan(0);
    expect(dialog.queryByRole('link')).toBeNull();
    expect(requests).toHaveLength(href === './missing.txt' ? 1 : 0);
  },
);
