import type { QueryClient } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JsonSchema, TriggerDefinition } from '@yes-chef/core/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../api';
import { apiError, json, stubFetch, type FakeRequest } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import { agentRun, task } from '../../test/records';
import { ManualDialog } from './ManualDialog';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
});

const CREATE = 'POST /api/workflows/pr-review/tasks';
const trigger: TriggerDefinition = { id: 'manual', on: 'manual' };

function setup(
  schema: JsonSchema | undefined,
  reply: unknown = task({ id: 'new', current: agentRun({ node: 'n1' }) }),
  manualText?: string,
) {
  const onClose = vi.fn();
  const requests = stubFetch({ [CREATE]: reply });
  renderWithClient(
    <ManualDialog
      workflowId="pr-review"
      title="직접 입력"
      trigger={trigger}
      schema={schema}
      manualText={manualText}
      onClose={onClose}
    />,
    client,
  );
  const dialog = screen.getByRole('dialog', { name: '직접 입력' });
  const submit = within(dialog).getByRole('button', { name: '작업 만들기' });
  return { dialog, submit, onClose, requests };
}

const created = (requests: FakeRequest[]) =>
  requests.filter((request) => request.method === 'POST');

describe('ManualDialog', () => {
  it('submits the exact initial text and can restore it after clearing', async () => {
    const text = 'First line\n  - second line';
    const { dialog, submit, requests, onClose } = setup(
      undefined,
      undefined,
      text,
    );
    const input = within(dialog).getByRole('textbox', { name: '입력' });
    expect(input).toHaveValue(text);
    await userEvent.clear(input);
    await userEvent.click(submit);
    expect(created(requests)).toEqual([]);
    await userEvent.click(
      within(dialog).getByRole('button', { name: '입력 기본값으로 복원' }),
    );
    expect(input).toHaveValue(text);
    await userEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(created(requests)[0]?.body).toEqual({
      trigger: 'manual',
      input: text,
    });
  });

  it('omits cleared optional fields instead of reapplying a default on submit', async () => {
    const { dialog, submit, requests, onClose } = setup({
      type: 'object',
      properties: {
        note: { type: 'string', default: 'Review' },
        priority: { enum: ['low', 'high'], default: 'high' },
      },
    });
    const ui = within(dialog);
    await userEvent.clear(ui.getByRole('textbox', { name: 'note' }));
    await userEvent.selectOptions(ui.getByRole('combobox'), '');
    await userEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(created(requests)[0]?.body).toEqual({
      trigger: 'manual',
      input: {},
    });
  });

  it('only offers to restore changed fields and keeps the latest selections', async () => {
    const { dialog, submit, requests, onClose } = setup({
      type: 'object',
      required: ['count', 'mode', 'allow'],
      properties: {
        count: { type: 'integer', default: 0 },
        mode: { enum: ['fast', 'slow'], default: 'slow' },
        allow: { type: 'boolean', default: false },
        other: { type: 'boolean' },
        notes: { type: 'string', default: 'Check' },
      },
    });
    const ui = within(dialog);
    expect(ui.queryByText('기본값')).toBeNull();
    expect(ui.queryByRole('button', { name: /기본값으로 복원/ })).toBeNull();
    const count = ui.getByRole('textbox', { name: 'count (필수)' });
    await userEvent.clear(count);
    await userEvent.type(count, '7');
    await userEvent.selectOptions(ui.getByRole('combobox'), 'fast');
    await userEvent.click(
      ui.getByRole('button', { name: 'count 기본값으로 복원' }),
    );
    expect(count).toHaveValue('0');
    expect(
      ui.getByRole('button', { name: /기본값으로 복원/ }),
    ).toHaveAccessibleName('mode 기본값으로 복원');
    await userEvent.click(ui.getByRole('button', { name: '마크다운 서식' }));
    expect(ui.getByRole('button', { name: '굵게' })).toBeVisible();
    await userEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(created(requests)[0]?.body).toEqual({
      trigger: 'manual',
      input: {
        count: 0,
        mode: 'fast',
        allow: false,
        other: false,
        notes: 'Check',
      },
    });
  });

  it('returns multi-line text task and closes window when no input schema', async () => {
    const { dialog, submit, onClose, requests } = setup(undefined);
    const input = within(dialog).getByRole('textbox', { name: '입력' });
    expect(input).toHaveFocus();
    const tools = within(dialog).getByRole('group', { name: '마크다운 서식' });
    expect(
      within(tools).getByRole('button', { name: '파일 첨부' }),
    ).toBeVisible();
    expect(within(dialog).queryByText(/파일을 선택하거나/)).toBeNull();

    await userEvent.type(input, 'PR 123{Enter}description');
    await userEvent.click(
      within(dialog).getByRole('button', { name: '미리보기' }),
    );
    expect(created(requests)).toEqual([]);
    await userEvent.click(submit);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(created(requests)[0]?.body).toEqual({
      trigger: 'manual',
      input: 'PR 123\ndescription',
    });
  });

  it('sends pasted files with the input and keeps them when the request fails', async () => {
    const { dialog, submit, onClose, requests } = setup(
      undefined,
      apiError('INVALID', 'Rejected', 422),
    );
    const input = within(dialog).getByRole('textbox', { name: '입력' });
    await userEvent.type(input, 'Poster');
    fireEvent.paste(input, {
      clipboardData: {
        files: [new File(['pixels'], 'image.png', { type: 'image/png' })],
        getData: () => '',
      },
    });
    await userEvent.click(submit);
    await within(dialog).findByRole('alert');
    expect(created(requests)[0]).toMatchObject({
      body: { trigger: 'manual', input: 'Poster' },
      files: ['image.png'],
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('listitem')).toHaveTextContent('image.png');
  });

  it.each([
    {
      type: 'object',
      properties: { name: { type: 'string' }, notes: { type: 'string' } },
    },
    { type: 'object', additionalProperties: true },
  ])('keeps a single picker for a structured input %j', async (schema) => {
    const { dialog } = setup(schema);
    expect(
      within(dialog).getAllByRole('button', { name: '파일 첨부' }),
    ).toHaveLength(1);
    const file = new File(['sample'], 'brief.txt');
    await userEvent.upload(
      dialog.querySelector<HTMLInputElement>('input[type=file]')!,
      file,
    );
    expect(within(dialog).getByText('brief.txt')).toBeVisible();
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'brief.txt 첨부 취소' }),
    );
    expect(within(dialog).queryByText('brief.txt')).toBeNull();
  });

  it('keeps line breaks, indentation and Markdown in nested string fields', async () => {
    const { dialog, submit, requests } = setup({
      type: 'object',
      properties: {
        review: {
          type: 'object',
          properties: { notes: { type: 'string' } },
          required: ['notes'],
        },
      },
      required: ['review'],
    });
    const notes = within(dialog).getByRole('textbox', { name: 'notes (필수)' });
    await userEvent.type(notes, 'Review{Enter}  - Check the API{Enter}');
    await userEvent.keyboard('{Control>}a{/Control}');
    await userEvent.click(within(dialog).getByRole('button', { name: '인용' }));
    await userEvent.click(
      within(dialog).getByRole('button', { name: '미리보기' }),
    );
    expect(within(dialog).getByRole('listitem')).toHaveTextContent(
      'Check the API',
    );
    expect(created(requests)).toEqual([]);
    await userEvent.click(submit);
    await waitFor(() =>
      expect(created(requests)[0]?.body).toEqual({
        trigger: 'manual',
        input: { review: { notes: '> Review\n>   - Check the API\n' } },
      }),
    );
  });

  it('keeps prompt to fill field when empty string provided', async () => {
    const { dialog, submit, onClose, requests } = setup(undefined);

    await userEvent.click(submit);

    expect(
      within(dialog).getByRole('textbox', { name: '입력' }),
    ).toHaveAccessibleDescription(
      expect.stringContaining('필수 입력 항목입니다.'),
    );
    expect(created(requests)).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('creates input fields with name description and required status per schema property and submits values in correct format', async () => {
    const { dialog, submit, onClose, requests } = setup({
      type: 'object',
      properties: {
        pr: {
          type: 'string',
          title: 'PR 주소',
          description: 'https://로 시작',
        },
        count: { type: 'integer', title: '횟수', default: 1 },
        draft: { type: 'boolean', title: '초안' },
        mode: { enum: ['fast', 'slow'], title: '방식' },
        note: { type: 'string' },
      },
      required: ['pr', 'mode'],
    });
    const pr = within(dialog).getByRole('textbox', { name: 'PR 주소 (필수)' });
    expect(pr).toHaveAccessibleDescription('https://로 시작');
    expect(pr).toBeRequired();
    const count = within(dialog).getByRole('textbox', { name: '횟수' });
    expect(count).toHaveValue('1');
    const mode = within(dialog).getByRole('combobox', { name: '방식 (필수)' });
    expect(
      within(mode)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['선택하세요', 'fast', 'slow']);

    await userEvent.type(pr, 'https://x/1');
    await userEvent.clear(count);
    await userEvent.type(count, '3');
    await userEvent.click(within(dialog).getByRole('switch', { name: '초안' }));
    await userEvent.selectOptions(mode, 'slow');
    await userEvent.click(submit);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(created(requests)[0]?.body).toEqual({
      trigger: 'manual',
      input: { pr: 'https://x/1', count: 3, draft: true, mode: 'slow' },
    });
  });

  it('shows problem below field when required field is empty or non-numeric in number field and does not submit', async () => {
    const { dialog, submit, requests } = setup({
      type: 'object',
      properties: {
        pr: { type: 'string' },
        count: { type: 'number' },
      },
      required: ['pr'],
    });

    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'count' }),
      'ten',
    );
    await userEvent.click(submit);

    expect(
      within(dialog).getByRole('textbox', { name: 'pr (필수)' }),
    ).toHaveAccessibleDescription('필수 입력 항목입니다.');
    expect(
      within(dialog).getByRole('textbox', { name: 'count' }),
    ).toHaveAccessibleDescription('숫자를 입력하세요.');
    expect(created(requests)).toEqual([]);
  });

  it('groups nested object by name and inputs separate values for same-named sub-properties', async () => {
    const shape = {
      type: 'object',
      properties: { b: { type: 'integer' } },
      required: ['b'],
    };
    const { dialog, submit, requests, onClose } = setup({
      type: 'object',
      properties: { a: shape, extra: { ...shape, title: '추가 옵션' } },
      required: ['a'],
    });
    const a = within(dialog).getByRole('group', { name: 'a' });
    const b = within(a).getByRole('textbox', { name: 'b (필수)' });
    await userEvent.click(submit);
    expect(b).toHaveAccessibleDescription('필수 입력 항목입니다.');
    expect(created(requests)).toEqual([]);
    await userEvent.type(b, '17');
    const optional = within(dialog).getByRole('switch', {
      name: '추가 옵션 포함',
    });
    expect(optional).not.toBeChecked();
    await userEvent.click(optional);
    const extra = within(dialog).getByRole('group', { name: '추가 옵션' });
    await userEvent.type(
      within(extra).getByRole('textbox', { name: 'b (필수)' }),
      '0',
    );
    await userEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(created(requests)[0]?.body).toEqual({
      trigger: 'manual',
      input: { a: { b: 17 }, extra: { b: 0 } },
    });
  });
  it('adds input items to array property and passes as actual data type', async () => {
    const { dialog, submit, onClose, requests } = setup({
      type: 'object',
      properties: {
        tags: { type: 'array', items: { type: 'string' } },
        counts: { type: 'array', items: { type: 'integer' } },
        flags: { type: 'array', items: { type: 'boolean' } },
      },
    });
    const add = async (name: string) =>
      userEvent.click(
        within(dialog).getByRole('button', { name: name + ' 항목 추가' }),
      );
    await add('tags');
    await userEvent.keyboard('검토');
    await add('counts');
    await userEvent.keyboard('12');
    await add('flags');
    await userEvent.selectOptions(
      within(dialog).getByRole('combobox', { name: 'flags 항목 1' }),
      'true',
    );
    await userEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(created(requests)[0]?.body).toEqual({
      trigger: 'manual',
      input: { tags: ['검토'], counts: [12], flags: [true] },
    });
  });

  it('passes top-level array without wrapping by property name', async () => {
    const { dialog, submit, onClose, requests } = setup({
      type: 'array',
      items: { type: 'string' },
      default: ['First'],
    });
    await userEvent.click(
      within(dialog).getByRole('button', { name: '입력 (필수) 항목 추가' }),
    );
    await userEvent.keyboard('Second{Enter}**item**');
    await userEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(created(requests)[0]?.body).toEqual({
      trigger: 'manual',
      input: ['First', 'Second\n**item**'],
    });
  });

  it('returns JSON format otherwise shows rationale and expands input schema', async () => {
    const schema = { type: 'array', items: { type: ['string', 'number'] } };
    const { dialog, submit, onClose, requests } = setup(schema);
    const input = within(dialog).getByRole('textbox', { name: '입력 (JSON)' });
    expect(
      within(dialog).queryByRole('button', { name: '미리보기' }),
    ).toBeNull();

    await userEvent.click(within(dialog).getByText('입력 스키마 보기'));
    expect(dialog).toHaveTextContent('"items"');

    await userEvent.click(input);
    await userEvent.paste('["a",');
    await userEvent.click(submit);

    expect(input).toHaveAccessibleDescription(
      expect.stringContaining('JSON 형식이 올바르지 않습니다.'),
    );
    expect(created(requests)).toEqual([]);

    await userEvent.clear(input);
    await userEvent.paste('["a", "b"]');
    await userEvent.click(submit);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(created(requests)[0]?.body).toEqual({
      trigger: 'manual',
      input: ['a', 'b'],
    });
  });

  it('keeps rationale visible in the window when workflow engine receives no input', async () => {
    const { dialog, submit, onClose } = setup(
      undefined,
      json(
        {
          error: {
            code: 'INVALID',
            reason: 'TEST_ERROR',
            message:
              'The input does not match the workflow input schema: pr is missing',
          },
        },
        422,
      ),
    );

    await userEvent.type(
      within(dialog).getByRole('textbox', { name: '입력' }),
      'PR 123',
    );
    await userEvent.click(submit);

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The input does not match the workflow input schema: pr is missing',
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(submit).toBeEnabled();
  });

  it('closes on cancel without creating a task', async () => {
    const { dialog, onClose, requests } = setup(undefined);

    await userEvent.click(within(dialog).getByRole('button', { name: '취소' }));

    expect(onClose).toHaveBeenCalled();
    expect(created(requests)).toEqual([]);
  });
});
