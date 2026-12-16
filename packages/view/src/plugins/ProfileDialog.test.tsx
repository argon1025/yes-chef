import type { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PluginInfo } from '@yes-chef/core/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api';
import { queryKeys } from '../api/keys';
import { apiError, json, stubFetch, type FakeRequest } from '../test/fetch';
import { renderWithClient } from '../test/query';
import {
  brokenPlugin,
  pluginList,
  profileInfo,
  profileList,
  telegramPlugin,
} from '../test/records';
import { ProfileDialog, type ProfileDialogProps } from './ProfileDialog';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
  client.setQueryData(queryKeys.pluginList(), pluginList());
  client.setQueryData(queryKeys.profiles, profileList());
});

const saved = profileInfo({ id: 'p-9', name: 'New bot' });

function setup(
  props: Partial<ProfileDialogProps> = {},
  handlers: Record<string, unknown> = {
    'POST /api/profiles': saved,
    'PUT /api/profiles/p-1': saved,
  },
) {
  const onClose = vi.fn<(saved?: unknown) => void>();
  const requests = stubFetch(handlers);
  renderWithClient(
    <ProfileDialog
      plugin={telegramPlugin()}
      type="bot"
      onClose={onClose}
      {...props}
    />,
    client,
  );
  const dialog = screen.getByRole('dialog');
  const save = within(dialog).getByRole('button', { name: '저장' });
  const field = (name: string) => within(dialog).getByLabelText(name);
  return { dialog, save, field, onClose, requests };
}

const sent = (requests: FakeRequest[]) =>
  requests.filter((request) => request.method !== 'GET');

describe('ProfileDialog: sets new plugin profile', () => {
  it('returns plugin profile with name and type input, and saves it', async () => {
    const { dialog, save, field, onClose, requests } = setup();
    expect(dialog).toHaveAccessibleName(
      '플러그인 설정 프로필 추가 · Telegram / 봇',
    );
    expect(dialog).toHaveTextContent('BotFather에게 받은 봇의 설정');
    expect(field('이름 (필수)')).toHaveFocus();
    expect(field('API 주소')).toHaveValue('https://api.telegram.org');

    await userEvent.type(field('이름 (필수)'), 'New bot');
    await userEvent.type(field('봇 토큰 (필수)'), 'secret');
    await userEvent.click(save);

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(saved));
    expect(sent(requests)).toEqual([
      {
        method: 'POST',
        url: '/api/profiles',
        body: {
          plugin: 'telegram',
          type: 'bot',
          name: 'New bot',
          values: { apiUrl: 'https://api.telegram.org', botToken: 'secret' },
        },
      },
    ]);
    expect(client.getQueryData(queryKeys.profiles)).toContainEqual(saved);
  });

  it('keeps showing error when name is empty and prompts to fill it', async () => {
    const { save, field, onClose, requests } = setup();

    await userEvent.type(field('이름 (필수)'), '   ');
    await userEvent.click(save);

    expect(field('이름 (필수)')).toHaveAccessibleDescription(
      expect.stringContaining('이름을 입력하세요.'),
    );
    expect(sent(requests)).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('marks the empty field by its localized title, focuses it and clears its error on edit', async () => {
    const { dialog, save, field, onClose } = setup(
      {},
      {
        'POST /api/profiles': json(
          {
            error: {
              code: 'INVALID',
              reason: 'PROFILE_INVALID',
              message: 'Invalid profile.',
              issues: [
                {
                  code: 'value-required',
                  message: "(root) must have required property 'botToken'",
                  params: { path: ['botToken'] },
                },
              ],
            },
          },
          422,
        ),
      },
    );
    await userEvent.type(field('이름 (필수)'), 'New bot');
    await userEvent.click(save);
    const token = field('봇 토큰 (필수)');
    await waitFor(() => expect(token).toHaveFocus());
    expect(token).toBeInvalid();
    expect(token).toHaveAccessibleDescription(
      expect.stringContaining('봇 토큰 항목은 필수입니다.'),
    );
    expect(dialog).not.toHaveTextContent('botToken');
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    await userEvent.type(token, 'x');
    expect(token).not.toBeInvalid();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps a form-level error visible if the workflow engine cannot map it to a field', async () => {
    const { dialog, save, field, onClose } = setup(
      {},
      {
        'POST /api/profiles': apiError('INVALID', 'botToken: required', 422),
      },
    );

    await userEvent.type(field('이름 (필수)'), 'New bot');
    await userEvent.click(save);

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'botToken: required',
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps rejecting input until numeric or JSON field is valid', async () => {
    const plugin: PluginInfo = telegramPlugin({
      profiles: [
        {
          name: 'bot',
          title: '봇',
          schema: {
            type: 'object',
            properties: { timeout: { type: 'integer', title: '제한 시간' } },
          },
        },
      ],
    });
    const { save, field, requests } = setup({ plugin });

    await userEvent.type(field('이름 (필수)'), 'New bot');
    await userEvent.type(field('제한 시간'), '1.5');
    await userEvent.click(save);

    expect(field('제한 시간')).toBeInvalid();
    expect(sent(requests)).toEqual([]);
  });

  it('keeps closing without sending anything on cancel', async () => {
    const { dialog, onClose, requests } = setup();

    await userEvent.click(within(dialog).getByRole('button', { name: '취소' }));

    expect(onClose).toHaveBeenCalledWith();
    expect(sent(requests)).toEqual([]);
  });

  it('keeps showing reason when plugin type is not available and prevents save', () => {
    const { dialog, save } = setup({ plugin: brokenPlugin(), type: 'server' });

    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      '‘Jira’에서 플러그인 설정 프로필 유형 ‘server’을 찾을 수 없습니다.',
    );
    expect(save).toBeDisabled();
  });
});

describe('ProfileDialog: edits existing profile', () => {
  it('keeps excluding cached values from previous schema from new secret field or save request', async () => {
    const { save, field, requests, onClose } = setup({
      profile: profileInfo({
        values: { apiUrl: 'local', botToken: 'old-token' },
        secrets: [],
      }),
    });
    expect(field('봇 토큰 (필수)')).toHaveValue('');
    await userEvent.click(save);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(JSON.stringify(requests)).not.toContain('old-token');
    expect(requests.find((r) => r.method === 'PUT')?.body).toMatchObject({
      values: { apiUrl: 'local' },
    });
  });

  it('fills in saved name and value, and hides saved secret', () => {
    const { dialog, field } = setup({ profile: profileInfo() });

    expect(dialog).toHaveAccessibleName(
      '플러그인 설정 프로필 수정 · Telegram / 봇',
    );
    expect(field('이름 (필수)')).toHaveValue('Personal bot');
    expect(field('API 주소')).toHaveValue('https://api.telegram.org');
    expect(field('봇 토큰 (필수)')).toHaveValue('');
    expect(field('봇 토큰 (필수)')).toHaveAttribute(
      'placeholder',
      '저장된 값을 변경하려면 새 값을 입력하세요.',
    );
  });

  it('keeps secret empty and retains stored value', async () => {
    const { save, field, onClose, requests } = setup({
      profile: profileInfo(),
    });

    await userEvent.clear(field('이름 (필수)'));
    await userEvent.type(field('이름 (필수)'), 'Team bot');
    await userEvent.click(save);

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(saved));
    expect(sent(requests)).toEqual([
      {
        method: 'PUT',
        url: '/api/profiles/p-1',
        body: {
          name: 'Team bot',
          values: { apiUrl: 'https://api.telegram.org' },
        },
      },
    ]);
  });

  it('returns secret and sends updated value', async () => {
    const { save, field, requests } = setup({ profile: profileInfo() });

    await userEvent.type(field('봇 토큰 (필수)'), 'new-token');
    await userEvent.click(save);

    await waitFor(() =>
      expect(sent(requests)[0]?.body).toEqual({
        name: 'Personal bot',
        values: {
          apiUrl: 'https://api.telegram.org',
          botToken: 'new-token',
        },
      }),
    );
  });
});

it('keeps field initialized when secret changes during open', async () => {
  const secure = telegramPlugin();
  const plain = telegramPlugin();
  plain.profiles[0]!.schema = {
    ...plain.profiles[0]!.schema,
    properties: {
      botToken: { type: 'string', title: '봇 토큰' },
      apiUrl: { type: 'string', title: 'API 주소' },
    },
  };
  const form = (plugin: PluginInfo) => (
    <ProfileDialog type="bot" plugin={plugin} onClose={() => {}} />
  );
  const view = renderWithClient(form(secure), client);
  const token = () => screen.getByLabelText('봇 토큰 (필수)');
  const url = () => screen.getByLabelText('API 주소');
  await userEvent.type(token(), 'hidden');
  await userEvent.clear(url());
  await userEvent.type(url(), 'other');
  view.rerender(form(plain));
  expect(token()).toHaveProperty('type', 'text');
  expect(token()).toHaveValue('');
  expect(url()).toHaveValue('other');
  view.rerender(form(secure));
  expect(token()).toHaveValue('');
  view.rerender(form(plain));
  await userEvent.type(token(), 'shown');
  view.rerender(form(secure));
  expect(token()).toHaveAttribute('type', 'password');
  expect(token()).toHaveValue('');
  expect(url()).toHaveValue('other');
});
