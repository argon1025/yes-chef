import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MAX_ATTACHMENT_BYTES } from '@yes-chef/workflow';
import type { WorkflowInspection } from '@yes-chef/core/api';
import { afterEach, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../api';
import { guardNavigation } from '../../router';
import { json, stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import { workflowDefinition } from '../../test/records';
import { useNewWorkflow } from '../new-workflow';
import { AddWorkflow } from './AddWorkflow';

const definition = workflowDefinition();
const preview: WorkflowInspection = {
  definition,
  description: 'Review the release',
  plugins: [],
};
const telegram = {
  id: 'telegram',
  source: 'official',
  name: 'Telegram',
  version: '1.0.0',
  profiles: ['bot'],
} as const;
const inspect = 'POST /api/workflows/inspect';
const file = JSON.stringify({
  format: 'yes-chef-workflow',
  version: 1,
  definition,
  plugins: [],
});

function setup(reply: unknown = preview) {
  const requests = stubFetch({ [inspect]: reply });
  renderWithClient(<AddWorkflow compact={false} />, createQueryClient());
  return requests;
}
function choose(content = file, name = 'review.json') {
  const input = screen.getByLabelText('파일 가져오기', { selector: 'input' });
  fireEvent.change(input, { target: { files: [new File([content], name)] } });
  expect(input).toHaveValue('');
}

afterEach(() => useNewWorkflow.setState({ key: 0, draft: undefined }));

it('inspects the same file again after closing, then rechecks and opens a new draft without saving', async () => {
  const requests = setup();
  choose();
  expect(await screen.findByText(definition.name)).toBeVisible();
  expect(screen.getByText(preview.description!)).toBeVisible();
  expect(screen.getByText('필요한 플러그인이 없습니다.')).toBeVisible();
  expect(useNewWorkflow.getState().draft).toBeUndefined();
  await userEvent.keyboard('{Escape}');
  choose();
  await userEvent.click(
    await screen.findByRole('button', { name: '편집기에서 열기' }),
  );
  await waitFor(() =>
    expect(useNewWorkflow.getState().draft).toEqual(definition),
  );
  expect(window.location.hash).toBe('#/new');
  expect(requests).toEqual(
    Array(3).fill({
      method: 'POST',
      url: '/api/workflows/inspect',
      body: { share: JSON.parse(file), language: 'ko' },
    }),
  );
});

it('shows scheduled activation before opening a draft and treats the description as plain text', async () => {
  const description = '<button>Save immediately</button>';
  const requests = setup({
    ...preview,
    description,
    definition: {
      ...definition,
      triggers: [{ id: 'daily', on: 'cron', cron: '0 9 * * *' }],
    },
  });
  choose();
  expect(await screen.findByText(description)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Save immediately' })).toBeNull();
  expect(screen.getByText(/저장하면 예약 실행이/)).toBeVisible();
  expect(requests.map((r) => r.url)).toEqual(['/api/workflows/inspect']);
  expect(useNewWorkflow.getState().draft).toBeUndefined();
});

it('routes only missing IDs to the official store and closes the preview without installing', async () => {
  const requests = setup({
    definition,
    plugins: [
      { ...telegram, status: 'install' },
      { ...telegram, id: 'slack', name: 'Slack', status: 'install' },
      { ...telegram, id: 'ready', name: 'Ready', status: 'ready' },
      { ...telegram, id: 'profile', name: 'Profile', status: 'profile' },
    ],
  });
  choose();
  expect(await screen.findAllByText('설치 필요')).toHaveLength(2);
  expect(screen.getByText('준비됨')).toBeInTheDocument();
  expect(screen.getByText('프로필 설정 필요')).toBeInTheDocument();
  expect(screen.queryByText('편집기에서 열기')).toBeNull();
  await userEvent.click(
    screen.getByRole('button', { name: '플러그인 설치하러 가기' }),
  );
  expect(window.location.hash).toBe(
    '#/plugins?store=official&plugin=telegram&plugin=slack',
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(useNewWorkflow.getState().draft).toBeUndefined();
  expect(requests).toHaveLength(1);
});

it('requires setup if a profile becomes unavailable between preview and open', async () => {
  let status = 'ready';
  const requests = setup(() => ({
    definition,
    plugins: [{ ...telegram, status }],
  }));
  choose();
  await screen.findByText('준비됨');
  status = 'profile';
  await userEvent.click(
    screen.getByRole('button', { name: '편집기에서 열기' }),
  );
  await userEvent.click(
    await screen.findByRole('button', { name: '프로필 설정하러 가기' }),
  );
  expect(window.location.hash).toBe('#/plugins/telegram');
  expect(useNewWorkflow.getState().draft).toBeUndefined();
  expect(requests).toHaveLength(2);
});

it('does not replace the current draft until a dirty editor allows navigation', async () => {
  const previous = workflowDefinition({ name: 'Unsaved' });
  window.location.hash = '#/new';
  useNewWorkflow.setState({ draft: previous });
  const block = vi.fn<(proceed: () => void) => void>();
  const release = guardNavigation(block);
  try {
    setup();
    choose();
    await userEvent.click(
      await screen.findByRole('button', { name: '편집기에서 열기' }),
    );
    await waitFor(() => expect(block).toHaveBeenCalledTimes(1));
    expect(useNewWorkflow.getState().draft).toBe(previous);
    block.mock.calls[0]![0]();
    expect(useNewWorkflow.getState().draft).toEqual(definition);
    expect(useNewWorkflow.getState().key).toBe(1);
  } finally {
    release();
  }
});

it.each([
  ['bad.json', '{'],
  ['graph.txt', file],
])('rejects invalid file %s before making a request', async (name, content) => {
  const requests = setup();
  choose(content, name);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'JSON 파일을 선택하세요',
  );
  expect(requests).toHaveLength(0);
});

it('rejects oversized shares before reading any content', async () => {
  const requests = setup();
  const input = screen.getByLabelText('파일 가져오기');
  const large = new File(['{}'], 'review.json');
  Object.defineProperty(large, 'size', { value: MAX_ATTACHMENT_BYTES + 1 });
  fireEvent.change(input, { target: { files: [large] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('50MB');
  expect(requests).toHaveLength(0);
});

it('keeps a late file read from overriding a newer invalid selection', async () => {
  setup();
  const pending = Promise.withResolvers<string>();
  const first = new File([], 'first.json');
  const read = vi.spyOn(first, 'text').mockReturnValue(pending.promise);
  fireEvent.change(screen.getByLabelText('파일 가져오기'), {
    target: { files: [first] },
  });
  await waitFor(() => expect(read).toHaveBeenCalled());
  choose('{');
  await screen.findByRole('alert');
  await act(async () => {
    pending.resolve(file);
    await pending.promise;
  });
  await waitFor(() => expect(screen.getByRole('alert')).toBeVisible());
  expect(screen.queryByRole('button', { name: '편집기에서 열기' })).toBeNull();
});

it('does not open the editor when a plugin fails on the second check', async () => {
  const requests = setup(
    vi
      .fn()
      .mockReturnValueOnce(preview)
      .mockReturnValueOnce(
        json(
          {
            error: {
              code: 'INVALID',
              reason: 'PLUGIN_NOT_LOADED',
              message: 'Failed',
              params: { plugin: 'telegram' },
            },
          },
          422,
        ),
      ),
  );
  choose();
  await userEvent.click(
    await screen.findByRole('button', { name: '편집기에서 열기' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('telegram');
  expect(screen.queryByRole('button', { name: '편집기에서 열기' })).toBeNull();
  expect(useNewWorkflow.getState().draft).toBeUndefined();
  expect(requests).toHaveLength(2);
});

it('does not reopen or navigate when an inspection finishes after cancellation', async () => {
  const pending = Promise.withResolvers<WorkflowInspection>();
  const requests = setup(() => pending.promise);
  choose();
  await screen.findByText('필요한 플러그인을 확인하고 있습니다.');
  await userEvent.keyboard('{Escape}');
  await act(async () => {
    pending.resolve(preview);
    await pending.promise;
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(useNewWorkflow.getState().draft).toBeUndefined();
  expect(requests).toHaveLength(1);
});

it('keeps unsupported plugin errors out of the editor and the store', async () => {
  setup(
    json(
      {
        error: {
          code: 'INVALID',
          reason: 'WORKFLOW_SHARE_PLUGIN',
          message: 'Unsupported',
          params: { plugin: 'external' },
        },
      },
      422,
    ),
  );
  choose();
  expect(await screen.findByRole('alert')).toHaveTextContent('공식 스토어');
  expect(
    screen.queryByRole('button', { name: '플러그인 설치하러 가기' }),
  ).toBeNull();
  expect(screen.queryByRole('button', { name: '편집기에서 열기' })).toBeNull();
});
