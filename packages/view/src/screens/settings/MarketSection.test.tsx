import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import type { PluginMarket } from '@yes-chef/core/api';
import { createQueryClient } from '../../api';
import { stubFetch, noContent, json, type FakeRequest } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import { MarketSection } from './MarketSection';

const official = {
  id: 'official',
  name: 'Official',
  url: 'https://example.org/default.git',
};
const team = {
  id: 'team',
  name: 'Team',
  url: 'https://example.org/plugins.git',
};

function setup(
  custom: PluginMarket[] | null,
  change: () => Response = () => noContent(),
) {
  const requests = stubFetch({
    'GET /api/plugin-market-settings': () => ({ defaults: [official], custom }),
    'POST /api/plugin-markets/change': change,
  });
  renderWithClient(<MarketSection />, createQueryClient());
  return () =>
    requests.filter((r: FakeRequest) => r.method === 'POST').map((r) => r.body);
}

const click = async (name: string) =>
  userEvent.click(await screen.findByRole('button', { name }));

it('keeps the default read-only and asks only for the store name and URL', async () => {
  const custom: PluginMarket[] = [];
  const changes = setup(custom, () => {
    custom.push(team);
    return noContent();
  });
  expect(await screen.findByText('기본 제공')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Official 관리' })).toBeNull();
  await click('스토어 추가');
  await userEvent.type(screen.getByLabelText('스토어 이름'), team.name);
  await userEvent.type(
    screen.getByLabelText('Git 저장소 URL (HTTPS)'),
    team.url,
  );
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  await click('확인 후 추가');
  expect(await screen.findByText(team.name)).toBeInTheDocument();
  expect(changes()).toEqual([
    { action: 'add', name: team.name, url: team.url },
  ]);
});

it('keeps the form open and shows localized repository validation errors', async () => {
  const changes = setup([], () =>
    json(
      {
        error: {
          code: 'CONFLICT',
          reason: 'market-duplicate',
          message: 'Duplicate',
        },
      },
      409,
    ),
  );
  await click('스토어 추가');
  await userEvent.type(screen.getByLabelText('스토어 이름'), 'Another');
  const url = screen.getByLabelText('Git 저장소 URL (HTTPS)');
  await userEvent.type(url, official.url);
  await click('확인 후 추가');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '이미 등록한 저장소입니다.',
  );
  expect(url).toHaveValue(official.url);
  expect(changes()).toEqual([
    { action: 'add', name: 'Another', url: official.url },
  ]);
});

it('only lets users change a store name', async () => {
  const changes = setup([team]);
  await click('Team 관리');
  await userEvent.click(
    screen.getByRole('menuitem', { name: '스토어 이름 변경' }),
  );
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(team.url)).toBeInTheDocument();
  const name = dialog.getByRole('textbox');
  await userEvent.clear(name);
  expect(dialog.getByRole('button', { name: '저장' })).toBeDisabled();
  await userEvent.type(name, 'New name');
  await click('저장');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(changes()).toEqual([
    { action: 'rename', id: team.id, name: 'New name' },
  ]);
});

it('deletes a store by ID only after confirmation', async () => {
  const custom = [team];
  const changes = setup(custom, () => {
    custom.splice(0);
    return noContent();
  });
  await click('Team 관리');
  await userEvent.click(screen.getByRole('menuitem', { name: '삭제' }));
  expect(changes()).toEqual([]);
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(/설치한 플러그인과 프로필/)).toBeInTheDocument();
  await userEvent.click(dialog.getByRole('button', { name: '삭제' }));
  await waitFor(() => expect(screen.queryByText(team.name)).toBeNull());
  expect(changes()).toEqual([{ action: 'remove', id: team.id }]);
});

it('explains the runtime override and hides editing controls', async () => {
  setup(null);
  expect(
    await screen.findByText(/YES_CHEF_PLUGIN_MARKETS/),
  ).toBeInTheDocument();
  const user = userEvent.setup();
  const copy = screen.getByRole('button', {
    name: 'Official 저장소 주소 복사',
  });
  expect(screen.getAllByRole('button')).toEqual([copy]);
  await user.click(copy);
  expect(await navigator.clipboard.readText()).toBe(official.url);
});
