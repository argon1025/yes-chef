import { Preferences } from '../../app/Preferences';
import type { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '../../api';
import { apiError, stubFetch, type FakeRequest } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  brokenPlugin,
  config,
  corePlugin,
  pluginList,
  profileInfo,
  telegramPlugin,
} from '../../test/records';
import { RouteView } from '../../app/RouteView';

let client: QueryClient;

beforeEach(() => {
  window.location.hash = '#/plugins';
  client = createQueryClient();
});

function setup(handlers: Record<string, unknown> = {}) {
  const requests = stubFetch({
    'GET /api/plugin-markets': [],
    'GET /api/plugins': pluginList(),
    'GET /api/profiles': [],
    ...handlers,
  });
  renderWithClient(<RouteView />, client);
  return requests;
}

const list = async () =>
  screen.findByRole('list', { name: '플러그인' }) as Promise<HTMLElement>;

/** Card linking to details. The entire card is a link */
const card = async (name: RegExp) =>
  within(await list()).getByRole('link', { name });

const posts = (requests: FakeRequest[]) =>
  requests.filter((request) => request.method === 'POST');

describe('PluginListScreen: displays list', () => {
  it('subscribes to each plugin and profile once, regardless of card count', async () => {
    setup({
      'GET /api/plugins': Array.from({ length: 20 }, (_, i) =>
        telegramPlugin({ id: 'bot-' + i }),
      ),
    });
    expect(within(await list()).getAllByRole('link')).toHaveLength(20);
    for (const name of ['plugins', 'profiles']) {
      expect(
        client
          .getQueryCache()
          .find({ queryKey: [name], exact: false })
          ?.getObserversCount(),
        name,
      ).toBe(1);
    }
  });

  it('title is plugin', () => {
    setup();

    expect(
      screen.getByRole('heading', { level: 1, name: '플러그인' }),
    ).toBeInTheDocument();
  });

  it('shows loading indicator while loading', () => {
    setup({ 'GET /api/plugins': () => new Promise(() => {}) });

    expect(
      screen.getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
  });

  it('displays reason when unable to load and allows retry', async () => {
    let fail = true;
    setup({
      'GET /api/plugins': () =>
        fail ? apiError('INTERNAL', 'Could not read directory', 500) : [],
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('플러그인 목록을 불러오지 못했습니다');
    expect(alert).toHaveTextContent('Could not read directory');

    fail = false;
    await userEvent.click(
      within(alert).getByRole('button', { name: '다시 시도' }),
    );

    expect(await screen.findByText('플러그인이 없습니다')).toBeInTheDocument();
  });

  it('shows one detailed card per plugin in the order provided by workflow engine', async () => {
    setup();

    const items = within(await list()).getAllByRole('listitem');
    const links = within(await list()).getAllByRole('link');

    expect(items).toHaveLength(3);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '#/plugins/chef-core',
      '#/plugins/jira',
      '#/plugins/telegram',
    ]);
  });

  it('moves plugin folder path to settings screen and does not ask in this screen', async () => {
    const requests = setup();
    await list();

    expect(
      screen.queryByRole('heading', { name: '플러그인 폴더' }),
    ).not.toBeInTheDocument();
    expect(requests.map((request) => request.url)).not.toContain(
      '/api/plugins/folder',
    );
  });

  it('card displays icon, current language name, version, and truncated description', async () => {
    setup();

    const telegram = await card(/^Telegram/);

    expect(telegram).toHaveAttribute('href', '#/plugins/telegram');
    const icon = telegram.querySelector('img');
    expect(icon).toHaveAttribute('src', '/api/plugins/telegram/icon');
    expect(icon).toHaveAttribute('width', '40');
    expect(within(telegram).getByText('Telegram')).toBeInTheDocument();
    expect(within(telegram).getByText('1.0.0')).toHaveClass('w-mono');
    expect(
      within(telegram).getByText('텔레그램 봇으로 메시지를 보내고 받습니다'),
    ).toHaveClass('line-clamp-2');
    expect(
      within(telegram).queryByText('내장 플러그인'),
    ).not.toBeInTheDocument();
    expect(telegram).not.toHaveAccessibleDescription(/불러오기 실패/);
    // Number of node, data source, and plugin profiles is viewed in details
    expect(telegram).not.toHaveTextContent(/노드|플러그인 설정 프로필/);
  });

  it('base plugin shows built-in indicator and uses server-provided name and description', async () => {
    setup();

    const core = await card(/^셰프의 도구/);

    expect(within(core).getByText('내장 플러그인')).toBeInTheDocument();
    expect(within(core).getByText('0.1.0')).toBeInTheDocument();
    expect(
      within(core).getByText('yes-chef에서 제공하는 기본 도구 모음'),
    ).toBeInTheDocument();
  });

  it('shows the load error and still links to the plugin details', async () => {
    setup({
      'GET /api/plugins': [brokenPlugin({ description: 'Create Jira issues' })],
    });

    const jira = await card(/^Jira/);

    expect(jira).toHaveAccessibleDescription(/불러오기 실패/);
    expect(
      within(jira).getByText('Could not read index.js: Unexpected token'),
    ).toBeInTheDocument();
    expect(within(jira).queryByText('Create Jira issues')).toBe(null);
    expect(within(jira).getByText('0.3.0')).toBeInTheDocument();
    // Plugins without icons use the default icon (puzzle piece)
    expect(jira.querySelector('img')).toBe(null);
    expect(jira.querySelector('svg')).not.toBe(null);
    expect(jira).toHaveAttribute('href', '#/plugins/jira');
  });

  it('if version or description is missing, leaves the slot empty', async () => {
    setup({
      'GET /api/plugins': [
        telegramPlugin({ version: undefined, description: undefined }),
      ],
    });

    const telegram = await card(/^Telegram/);

    expect(telegram).toHaveAccessibleName('Telegram');
    expect(telegram.querySelector('.w-mono')).toBeNull();
    expect(telegram.querySelector('.line-clamp-2')).toBeNull();
    for (const id of telegram.getAttribute('aria-describedby')?.split(' ') ??
      []) {
      expect(document.getElementById(id)).toBeInTheDocument();
    }
    await waitFor(() =>
      expect(telegram).toHaveAccessibleDescription(/설정 필요/),
    );
  });

  it('if name is empty, uses plugin ID', async () => {
    setup({ 'GET /api/plugins': [telegramPlugin({ name: '' })] });

    expect(await card(/^telegram/)).toHaveAttribute(
      'href',
      '#/plugins/telegram',
    );
  });

  it('in English view uses English text and server-provided English name', async () => {
    // Server sends text translated to the set language (`%key%` → package.nls.json)
    stubFetch({
      'GET /api/config': config({ language: 'en' }),
      'GET /api/plugins?language=en': [
        corePlugin({
          name: "Chef's Tools",
          description: 'Basic tools provided by yes-chef',
        }),
        brokenPlugin(),
      ],
    });
    renderWithClient(
      <Preferences>
        <RouteView />
      </Preferences>,
      client,
    );

    const core = await screen.findByRole('link', { name: /^Chef's Tools/ });
    expect(within(core).getByText('Built-in plugin')).toBeInTheDocument();
    expect(
      within(core).getByText('Basic tools provided by yes-chef'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /^Jira/ }),
    ).toHaveAccessibleDescription(/Failed to load/);
    expect(
      screen.getByRole('button', { name: 'Reload plugins' }),
    ).toBeInTheDocument();
  });
});

describe('PluginListScreen: refresh plugins', () => {
  it('on tap reloads plugin folder, disables button and shows loading indicator during read', async () => {
    let finish: (value: unknown) => void = () => {};
    const requests = setup({
      'POST /api/plugins/reload': () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    await list();
    const reload = screen.getByRole('button', {
      name: '플러그인 다시 불러오기',
    });

    await userEvent.click(reload);

    expect(reload).toBeDisabled();
    expect(
      screen.getByRole('status', { name: '플러그인을 다시 불러오는 중' }),
    ).toBeInTheDocument();
    expect(posts(requests)).toEqual([
      { method: 'POST', url: '/api/plugins/reload', body: undefined },
    ]);

    finish([corePlugin(), telegramPlugin({ version: '1.1.0' })]);

    await waitFor(() => expect(reload).toBeEnabled());
    expect(
      screen.queryByRole('status', { name: '플러그인을 다시 불러오는 중' }),
    ).not.toBeInTheDocument();
    // Switches to a read list
    expect(await card(/^Telegram/)).toHaveTextContent('1.1.0');
    expect(within(await list()).queryByRole('link', { name: /^Jira/ })).toBe(
      null,
    );
  });

  it('keeps task list visible when unable to read and removes it on successful read', async () => {
    let fail = true;
    setup({
      'POST /api/plugins/reload': () =>
        fail
          ? apiError('INTERNAL', 'Cannot access plugin directory', 500)
          : pluginList(),
    });
    await list();

    await userEvent.click(
      screen.getByRole('button', { name: '플러그인 다시 불러오기' }),
    );

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      '플러그인을 다시 불러오지 못했습니다. (Cannot access plugin directory)',
    );
    // Retains the received list as is
    expect(within(await list()).getAllByRole('link')).toHaveLength(3);

    fail = false;
    await userEvent.click(
      screen.getByRole('button', { name: '플러그인 다시 불러오기' }),
    );

    await waitFor(() =>
      expect(screen.queryByRole('alert')).not.toBeInTheDocument(),
    );
  });
});

it('detects load failure, allows usage without settings, and distinguishes when no secrets are registered', async () => {
  setup({ 'GET /api/profiles': [profileInfo({ secrets: [] })] });
  expect(await screen.findByText('필수 시크릿 입력 필요')).toBeInTheDocument();
  expect(screen.getByText('사용 가능')).toBeInTheDocument();
  expect(screen.getByText('불러오기 실패')).toBeInTheDocument();
});

describe('plugin marketplace', () => {
  const market = {
    id: 'official',
    name: '공식 플러그인 마켓',
    url: 'https://example.org/plugins.git',
  };
  const privateMarket = { ...market, id: 'office', name: '사내 플러그인 마켓' };
  const plugin = {
    id: 'telegram',
    name: { ko: '텔레그램', en: 'Telegram' },
    description: { ko: '봇 연결', en: 'Connect a bot' },
    icon: '',
    version: '1.1.0',
    supported: true,
  };
  const catalog = {
    revision: 'abc',
    plugins: [plugin],
  };
  const installed = telegramPlugin({ version: '1.1.0', market: market.id });
  it.each(['1.1.0', undefined])(
    'shows failed official plugins in the store even with version %s',
    async (version) => {
      setup({
        'GET /api/plugin-markets': [market],
        'GET /api/plugin-markets/official': catalog,
        'GET /api/plugins': [
          brokenPlugin({ id: plugin.id, market: market.id, version }),
        ],
      });
      await userEvent.click(
        await screen.findByRole('tab', { name: '플러그인 스토어' }),
      );
      const result = within(await screen.findByRole('listitem'));
      expect(result.getByText('불러오기 실패')).toBeVisible();
      expect(result.queryByText('설치됨')).toBeNull();
      expect(result.queryByRole('button', { name: '설치' })).toBeNull();
      expect(result.getByRole('link', { name: '상세 보기' })).toHaveAttribute(
        'href',
        '#/plugins/telegram',
      );
    },
  );

  it('keeps keyboard focus, the selected tab and the URL in sync', async () => {
    setup({
      'GET /api/plugin-markets': [market],
      'GET /api/plugin-markets/official': catalog,
    });
    const local = await screen.findByRole('tab', { name: '설치된 플러그인' });
    const store = screen.getByRole('tab', { name: '플러그인 스토어' });
    local.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(
      await screen.findByRole('tabpanel', { name: '플러그인 스토어' }),
    ).toBeVisible();
    expect(store).toHaveFocus();
    expect(window.location.hash).toBe('#/plugins?store=');
    await userEvent.keyboard('{ArrowLeft}');
    expect(
      await screen.findByRole('tabpanel', { name: '설치된 플러그인' }),
    ).toBeVisible();
    expect(local).toHaveFocus();
    expect(window.location.hash).toBe('#/plugins');
  });

  it('keeps the full store name and actions accessible on both tabs when the badge is truncated', async () => {
    const name = 'Engineering and Operations Internal Plugin Store';
    setup({
      'GET /api/plugin-markets': [{ ...privateMarket, name }],
      'GET /api/plugin-markets/office': catalog,
      'GET /api/plugins': [{ ...installed, market: privateMarket.id }],
    });

    const local = within(await list());
    expect(await local.findByTitle(name)).toHaveTextContent(name);
    const remove = local.getByRole('button', { name: '삭제' });
    expect(remove.closest('a')).toBeNull();
    await userEvent.click(remove);
    expect(screen.getByRole('dialog')).toHaveTextContent('삭제');
    expect(window.location.hash).not.toContain('/plugins/telegram');
    await userEvent.keyboard('{Escape}');

    await userEvent.click(screen.getByRole('tab', { name: '플러그인 스토어' }));
    const result = within(await screen.findByRole('listitem'));
    expect(result.getByTitle(`${name} ${privateMarket.url}`)).toHaveTextContent(
      name,
    );
    expect(result.getByText('설치됨')).toBeVisible();
    expect(result.getByRole('button', { name: '삭제' })).toBeEnabled();
    expect(result.getByRole('link', { name: '상세 보기' })).toHaveAttribute(
      'href',
      '#/plugins/telegram',
    );
  });

  it('matches plugin IDs without repeating them next to the display name or version', async () => {
    setup({
      'GET /api/plugin-markets': [market],
      'GET /api/plugin-markets/official': {
        ...catalog,
        plugins: [
          { ...plugin, id: 'unique-bot-id' },
          { ...plugin, id: 'calendar', name: { ko: '일정', en: 'Calendar' } },
        ],
      },
      'GET /api/plugins': [],
    });
    await userEvent.click(
      await screen.findByRole('tab', { name: '플러그인 스토어' }),
    );
    await screen.findByText('플러그인 2개');
    await userEvent.type(screen.getByRole('searchbox'), 'unique-bot-id');
    const result = screen.getByRole('listitem');
    expect(result).toHaveTextContent('텔레그램');
    expect(result).toHaveTextContent(market.name);
    expect(result).toHaveTextContent(plugin.version);
    expect(result).not.toHaveTextContent('unique-bot-id');
  });

  it('fetches only the requested store for tagged results, then restores the full list on reset', async () => {
    const requests = stubFetch({
      'GET /api/plugin-markets': [privateMarket, market],
      'GET /api/plugin-markets/office': catalog,
      'GET /api/plugin-markets/official': {
        ...catalog,
        plugins: [
          plugin,
          { ...plugin, id: 'calendar', name: { ko: '일정', en: 'Calendar' } },
        ],
      },
      'GET /api/plugins': [],
    });
    const preset = '#/plugins?store=official&plugin=telegram';
    window.location.hash = preset;
    renderWithClient(<RouteView />, client);
    expect(
      await screen.findByRole('heading', { name: '텔레그램' }),
    ).toBeVisible();
    expect(screen.queryByText('일정')).toBeNull();
    expect(requests.map((r) => r.url)).not.toContain(
      '/api/plugin-markets/office',
    );
    await userEvent.click(
      screen.getByRole('button', { name: '텔레그램 필터 삭제' }),
    );
    expect(await screen.findByRole('heading', { name: '일정' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '필터 초기화' }));
    expect(await screen.findByText('플러그인 3개')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/plugins?store=');
    await userEvent.type(screen.getByRole('searchbox'), 'calendar');
    expect(window.location.hash).toContain('q=calendar');
    window.location.hash = preset;
    expect(
      await screen.findByRole('button', { name: '텔레그램 필터 삭제' }),
    ).toBeVisible();
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(screen.getByText('플러그인 1개')).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: '설치된 플러그인' }));
    expect(window.location.hash).toBe('#/plugins');
    window.location.hash = preset;
    expect(
      await screen.findByRole('button', { name: '텔레그램 필터 삭제' }),
    ).toBeVisible();
    expect(posts(requests)).toEqual([]);
  });

  it('keeps localized filter names when searching and allows removal of an unknown ID', async () => {
    window.location.hash =
      '#/plugins?store=official&plugin=telegram&plugin=missing';
    setup({
      'GET /api/plugin-markets': [market],
      'GET /api/plugin-markets/official': catalog,
      'GET /api/plugins': [],
    });
    await screen.findByRole('heading', { name: '텔레그램' });
    await userEvent.type(screen.getByRole('searchbox'), 'other');
    expect(screen.queryByRole('heading', { name: '텔레그램' })).toBeNull();
    expect(
      screen.getByRole('button', { name: '텔레그램 필터 삭제' }),
    ).toHaveTextContent('텔레그램');
    expect(screen.queryByText('telegram')).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'missing 필터 삭제' }),
    );
    expect(window.location.hash).toContain('plugin=telegram');
    expect(window.location.hash).not.toContain('plugin=missing');
  });

  it('combines markets, preserves duplicate IDs by source, and ranks localized names above description hits', async () => {
    const second = {
      ...plugin,
      id: 'calendar',
      name: { en: 'Calendar', ko: '일정' },
      description: { ko: '텔레그램 일정', en: 'Send to Telegram' },
    };
    const requests = setup({
      'GET /api/plugin-markets': [privateMarket, market],
      'GET /api/plugin-markets/office': {
        revision: 'private',
        plugins: [second, plugin],
      },
      'GET /api/plugin-markets/official': catalog,
      'GET /api/plugins': [],
    });
    await userEvent.click(
      await screen.findByRole('tab', { name: '플러그인 스토어' }),
    );
    const search = await screen.findByRole('searchbox');
    await screen.findByText('플러그인 3개');
    await userEvent.type(search, 'TelEGraM');
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((x) => x.textContent),
    ).toEqual(['텔레그램', '텔레그램', '일정']);
    await userEvent.clear(search);
    await userEvent.type(search, '텔레그램 일정');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: market.name }));
    expect(screen.getByText('조건에 맞는 플러그인이 없습니다')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '필터 초기화' }));
    await userEvent.click(screen.getByRole('button', { name: market.name }));
    await userEvent.click(screen.getByRole('button', { name: '설치' }));
    expect(screen.getByRole('dialog')).toHaveTextContent(market.url);
    await userEvent.keyboard('{Escape}');
    expect(posts(requests)).toEqual([]);
  });

  it('checks only when tab is opened, installs after search and source verification, separates marketplace errors', async () => {
    const requests = setup({
      'GET /api/plugin-markets': [market, privateMarket],
      'GET /api/plugin-markets/official': catalog,
      'GET /api/plugin-markets/office': () =>
        apiError('CONFLICT', 'Check access permissions.', 409),
      'GET /api/plugins': [corePlugin()],
      'POST /api/plugins/change': () => {
        return [corePlugin(), installed];
      },
    });
    const tab = await screen.findByRole('tab', { name: '플러그인 스토어' });
    expect(requests.map((r) => r.url)).not.toContain(
      '/api/plugin-markets/official',
    );
    await userEvent.click(tab);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'access permissions',
    );
    await userEvent.click(screen.getByRole('button', { name: market.name }));
    expect(screen.queryByRole('alert')).toBeNull();
    const search = await screen.findByRole('searchbox');
    await userEvent.type(search, 'none');
    expect(screen.queryByText('텔레그램')).toBeNull();
    await userEvent.clear(search);
    await userEvent.type(search, 'telegram');
    await userEvent.click(screen.getByRole('button', { name: '설치' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(market.url);
    expect(posts(requests)).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: '설치' }));
    expect(await screen.findByText('설치됨')).toBeInTheDocument();
    expect(
      requests.filter((r) => r.url === '/api/plugin-markets/official'),
    ).toHaveLength(1);
    expect(posts(requests)[0]?.body).toEqual({
      action: 'install',
      id: 'telegram',
      market: 'official',
      version: '1.1.0',
      revision: 'abc',
    });
    await userEvent.click(screen.getByRole('tab', { name: '설치된 플러그인' }));
    expect(await card(/Telegram/)).toBeInTheDocument();
  });
  it('displays previous version and shows usage context for deletion refusal reasons', async () => {
    const requests = setup({
      'GET /api/plugin-markets': [market],
      'GET /api/plugin-markets/official': catalog,
      'GET /api/plugins': [
        telegramPlugin({ market: 'official', version: '1.0.0' }),
      ],
      'POST /api/plugins/change': ({ body }: FakeRequest) =>
        Response.json(
          {
            error: {
              code: 'CONFLICT',
              reason:
                (body as { action: string }).action === 'update'
                  ? 'PLUGIN_INCOMPATIBLE'
                  : 'PLUGIN_IN_USE',
              message: 'The plugin is in use.',
              issues: [
                {
                  code: 'workflow-reference',
                  message: 'Deployment report · telegram/ask',
                },
              ],
            },
          },
          { status: 409 },
        ),
    });
    await userEvent.click(
      await screen.findByRole('tab', { name: '플러그인 스토어' }),
    );
    const update = await screen.findByRole('button', { name: '업데이트' });
    expect(screen.getByRole('listitem')).toHaveTextContent('1.0.0 → 1.1.0');
    await userEvent.click(update);
    expect(screen.getByRole('dialog')).toHaveTextContent('1.0.0 → 1.1.0');
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: '업데이트',
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Deployment report',
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      '새 버전이 현재 버전과 호환되지 않아 업데이트할 수 없습니다.',
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      '개발자에게 문의하세요',
    );
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: '삭제' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('telegram/ask');
    expect(posts(requests).map((r) => r.body)).toEqual([
      {
        action: 'update',
        id: 'telegram',
        market: 'official',
        version: '1.1.0',
        revision: 'abc',
      },
      {
        action: 'remove',
        id: 'telegram',
        market: 'official',
        version: '1.0.0',
      },
    ]);
  });
});
