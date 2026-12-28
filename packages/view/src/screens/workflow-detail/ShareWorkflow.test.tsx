import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { createQueryClient } from '../../api';
import { json, stubFetch } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import { workflowDefinition } from '../../test/records';
import { ShareWorkflow } from './ShareWorkflow';

const definition = workflowDefinition({ name: 'Review / deploy' });
const path = 'POST /api/workflows/review/share';

async function open(reply: unknown) {
  const requests = stubFetch({ [path]: reply });
  renderWithClient(
    <ShareWorkflow definition={definition} id="review" />,
    createQueryClient(),
  );
  await userEvent.click(screen.getByRole('button', { name: '공유하기' }));
  return requests;
}

it('downloads the returned envelope with a portable filename and clears the export-only description', async () => {
  const share = {
    format: 'yes-chef-workflow',
    version: 1,
    definition,
    description: 'For QA',
    plugins: [],
  };
  const requests = await open(share);
  const create = vi.fn(() => 'blob:qa');
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = create;
      static override revokeObjectURL = revoke;
    },
  );
  let filename: string | undefined;
  using click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      filename = this.download;
    });
  expect(screen.getByRole('dialog')).toHaveTextContent('토큰');
  await userEvent.type(screen.getByRole('textbox'), '  For QA  ');
  await userEvent.click(
    screen.getByRole('button', { name: 'JSON 파일로 저장' }),
  );
  await waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(requests.map((r) => r.body)).toEqual([{ description: 'For QA' }]);
  expect(filename).toBe('Review - deploy.yes-chef.json');
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'application/json' }),
  );
  await userEvent.click(screen.getByRole('button', { name: '공유하기' }));
  expect(screen.getByRole('textbox')).toHaveValue('');
});

it('shows a blocked source and does not download anything or modify the original', async () => {
  using click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});
  const requests = await open(
    json(
      {
        error: {
          code: 'INVALID',
          reason: 'WORKFLOW_SHARE_PLUGIN',
          message: 'Unsupported',
          params: { plugin: 'local' },
        },
      },
      422,
    ),
  );
  await userEvent.click(
    screen.getByRole('button', { name: 'JSON 파일로 저장' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('공식 스토어');
  expect(click).not.toHaveBeenCalled();
  expect(requests.map((r) => r.body)).toEqual([{}]);
});
