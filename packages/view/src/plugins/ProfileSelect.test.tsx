import type { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProfileInfo } from '@yes-chef/core/api';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api';
import { queryKeys } from '../api/keys';
import { stubFetch } from '../test/fetch';
import { renderWithClient } from '../test/query';
import {
  brokenPlugin,
  pluginList,
  profileInfo,
  profileList,
  telegramPlugin,
} from '../test/records';
import {
  ProfileSelect as SelectProfile,
  type ProfileSelectProps as Props,
} from './ProfileSelect';
import { useProfiles } from '../api';
type ProfileSelectProps = Omit<Props, 'profiles'>;
function ProfileSelect(props: ProfileSelectProps) {
  return <SelectProfile profiles={useProfiles()} {...props} />;
}

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
  client.setQueryData(queryKeys.pluginList(), pluginList());
});

/** Carries over the selected value like a parent, then passes it down again. */
function Harness({
  initial,
  onChange,
  ...props
}: Omit<ProfileSelectProps, 'value' | 'onChange'> & {
  initial?: string;
  onChange(id: string | undefined): void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <ProfileSelect
      {...props}
      value={value}
      onChange={(id) => {
        onChange(id);
        setValue(id);
      }}
    />
  );
}

function setup(
  options: {
    initial?: string;
    profiles?: ProfileInfo[];
    props?: Partial<ProfileSelectProps>;
    handlers?: Record<string, unknown>;
  } = {},
) {
  if (options.profiles !== undefined) {
    client.setQueryData(queryKeys.profiles, options.profiles);
  }
  const requests = stubFetch(options.handlers);
  const onChange = vi.fn<(id: string | undefined) => void>();
  renderWithClient(
    <Harness
      plugin={telegramPlugin()}
      type="bot"
      initial={options.initial}
      onChange={onChange}
      {...options.props}
    />,
    client,
  );
  const select = () =>
    screen.getByRole('combobox', { name: '플러그인 설정 프로필' });
  const optionTexts = () =>
    within(select())
      .getAllByRole('option')
      .map((option) => option.textContent);
  return { select, optionTexts, onChange, requests };
}

describe('ProfileSelect', () => {
  it('returns only plugin and type profile settings and selected profile ID', async () => {
    const { select, optionTexts, onChange } = setup({
      initial: 'p-1',
      profiles: profileList(),
    });

    expect(select()).toHaveDisplayValue('Personal bot');
    expect(optionTexts()).toEqual(['Personal bot', 'Team bot']);

    await userEvent.selectOptions(select(), 'Team bot');

    expect(onChange).toHaveBeenLastCalledWith('p-2');
    expect(select()).toHaveDisplayValue('Team bot');
  });

  it('selects automatically and notifies once when no selection and only one profile exists', async () => {
    client.setQueryData(queryKeys.profiles, [profileInfo(), profileList()[2]!]);
    stubFetch();
    const onChange = vi.fn();
    const ui = (
      <ProfileSelect
        plugin={telegramPlugin()}
        type="bot"
        value={undefined}
        onChange={onChange}
      />
    );
    // StrictMode executes the effect twice.
    const { rerender } = renderWithClient(ui, client, {
      reactStrictMode: true,
    });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith('p-1'));
    // Does not re-trigger the function even if redrawn, since the parent hasn't yet passed down the value.
    rerender(ui);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('selects automatically and notifies once when only one profile exists upon later retrieval', async () => {
    let answer: (body: ProfileInfo[]) => void = () => {};
    const { select, onChange } = setup({
      handlers: {
        'GET /api/profiles': () => new Promise((resolve) => (answer = resolve)),
      },
    });
    expect(select()).toBeDisabled();
    expect(select()).toHaveDisplayValue('불러오는 중');

    answer([profileInfo()]);

    await waitFor(() => expect(select()).toHaveDisplayValue('Personal bot'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(select()).toBeEnabled();
  });

  it('does not select automatically and prompts to choose when multiple profiles exist', async () => {
    const { select, optionTexts, onChange } = setup({
      profiles: profileList(),
    });

    expect(select()).toHaveDisplayValue('플러그인 설정 프로필을 선택하세요');
    expect(optionTexts()).toEqual([
      '플러그인 설정 프로필을 선택하세요',
      'Personal bot',
      'Team bot',
    ]);
    await Promise.resolve();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps disabled and disables button', async () => {
    const { select, onChange } = setup({
      profiles: [profileInfo()],
      props: { disabled: true },
    });

    expect(select()).toBeDisabled();
    expect(
      screen.getByRole('button', { name: '새 플러그인 설정 프로필' }),
    ).toBeDisabled();
    await Promise.resolve();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows no profile when no profile of that type exists', () => {
    const { select } = setup({ profiles: [profileList()[2]!] });

    expect(select()).toHaveDisplayValue('플러그인 설정 프로필이 없습니다');
  });

  it('returns profile not in list as unknown plugin profile and does not auto-switch', async () => {
    const { select, optionTexts, onChange } = setup({
      initial: 'p-404',
      profiles: [profileInfo()],
    });

    expect(select()).toHaveDisplayValue(
      '플러그인 설정 프로필을 찾을 수 없음 (p-404)',
    );
    expect(optionTexts()).toEqual([
      '플러그인 설정 프로필을 찾을 수 없음 (p-404)',
      'Personal bot',
    ]);
    expect(
      screen.getByRole('button', { name: '플러그인 설정 프로필 수정' }),
    ).toBeDisabled();
    await Promise.resolve();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('runs plugin profile created from new plugin profile button', async () => {
    const created = profileInfo({ id: 'p-9', name: 'New bot' });
    const { select, onChange, requests } = setup({
      initial: 'p-1',
      profiles: profileList(),
      handlers: { 'POST /api/profiles': created },
    });

    await userEvent.click(
      screen.getByRole('button', { name: '새 플러그인 설정 프로필' }),
    );
    const dialog = screen.getByRole('dialog', {
      name: '플러그인 설정 프로필 추가 · Telegram / 봇',
    });
    await userEvent.type(
      within(dialog).getByLabelText('이름 (필수)'),
      'New bot',
    );
    await userEvent.type(
      within(dialog).getByLabelText('봇 토큰 (필수)'),
      'secret',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: '저장' }));

    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('p-9'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(select()).toHaveDisplayValue('New bot');
    expect(requests.map((request) => request.method)).toEqual(['POST']);
  });

  it('keeps selected profile unchanged when new plugin profile window is cancelled', async () => {
    const { onChange } = setup({ initial: 'p-1', profiles: profileList() });

    await userEvent.click(
      screen.getByRole('button', { name: '새 플러그인 설정 프로필' }),
    );
    await userEvent.click(screen.getByRole('button', { name: '취소' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('runs pencil button to edit selected plugin profile', async () => {
    const renamed = profileInfo({ id: 'p-2', name: 'Review bot' });
    const { select, onChange, requests } = setup({
      initial: 'p-2',
      profiles: profileList(),
      handlers: { 'PUT /api/profiles/p-2': renamed },
    });

    await userEvent.click(
      screen.getByRole('button', { name: '플러그인 설정 프로필 수정' }),
    );
    const dialog = screen.getByRole('dialog', {
      name: '플러그인 설정 프로필 수정 · Telegram / 봇',
    });
    const name = within(dialog).getByLabelText('이름 (필수)');
    expect(name).toHaveValue('Team bot');
    await userEvent.clear(name);
    await userEvent.type(name, 'Review bot');
    await userEvent.click(within(dialog).getByRole('button', { name: '저장' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(requests[0]).toMatchObject({
      method: 'PUT',
      url: '/api/profiles/p-2',
    });
    expect(select()).toHaveDisplayValue('Review bot');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps pencil button off when no selected plugin profile', () => {
    setup({ profiles: profileList() });

    expect(
      screen.getByRole('button', { name: '플러그인 설정 프로필 수정' }),
    ).toBeDisabled();
  });

  it('keeps list visible but prevents creation and editing when plugin type is unavailable', () => {
    const { optionTexts } = setup({
      initial: 'p-3',
      profiles: profileList(),
      props: { plugin: brokenPlugin(), type: 'server' },
    });

    expect(optionTexts()).toEqual(['Work Jira']);
    expect(
      screen.getByRole('button', { name: '새 플러그인 설정 프로필' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: '플러그인 설정 프로필 수정' }),
    ).toBeDisabled();
  });

  it('attaches name, help, and error to input fields', () => {
    setup({
      initial: 'p-1',
      profiles: profileList(),
      props: {
        label: 'Sending bot',
        hint: '봇을 선택하세요',
        error: '경고입니다',
      },
    });
    const select = screen.getByRole('combobox', { name: 'Sending bot' });

    expect(select).toHaveAccessibleDescription('봇을 선택하세요 경고입니다');
    expect(select).toBeInvalid();
  });

  it('shows reason when unable to read plugin profile list', async () => {
    const { select } = setup({
      handlers: {
        'GET /api/profiles': new Response('', { status: 502 }),
      },
    });

    await waitFor(() =>
      expect(select()).toHaveAccessibleDescription(
        '워크플로 엔진에 연결하지 못했습니다.',
      ),
    );
  });
});
