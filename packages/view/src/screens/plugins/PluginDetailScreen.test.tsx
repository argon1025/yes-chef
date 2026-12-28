import type { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PluginInfo, ProfileInfo } from '@yes-chef/core/api';
import { beforeEach, describe, expect, it } from 'vitest';
import { createQueryClient } from '../../api';
import {
  apiError,
  noContent,
  stubFetch,
  type FakeRequest,
} from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  corePlugin,
  pluginList,
  profileInfo,
  profileList,
  telegramPlugin,
} from '../../test/records';
import { PluginDetailScreen } from './PluginDetailScreen';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
});

interface Setup {
  id?: string;
  plugins?: PluginInfo[];
  profiles?: ProfileInfo[];
  handlers?: Record<string, unknown>;
}

function setup({
  id = 'telegram',
  plugins = pluginList(),
  profiles = profileList(),
  handlers = {},
}: Setup = {}) {
  const requests = stubFetch({
    'GET /api/plugins': plugins,
    'GET /api/profiles': profiles,
    ...handlers,
  });
  renderWithClient(<PluginDetailScreen id={id} />, client);
  return requests;
}

/** Title after finding the plugin. During loading, the ID is used as the title. */
const title = (name: string) =>
  screen.findByRole('heading', { level: 1, name });

/**
 * Wait until both the plugin list and plugin profile are received. The tab text (name and count) is determined
 * after receiving the plugin profile.
 */
const loaded = async (name: string) => {
  await title(name);
  await waitFor(() => expect(client.isFetching()).toBe(0));
};

/** Display the tab text (name and count) sequentially. */
const tabNames = () => screen.getAllByRole('tab').map((tab) => tab.textContent);

/** Click the tab that starts with the name `name`, and toggle the panel. The tab name is followed by its count. */
const openTab = async (name: string) => {
  await userEvent.click(
    await screen.findByRole('tab', { name: new RegExp(`^${name}`) }),
  );
  return screen.getByRole('tabpanel');
};

/** Open a dialog box in card click format. */
const openCard = async (panel: HTMLElement, name: string) => {
  await userEvent.click(within(panel).getByRole('button', { name }));
  return screen.getByRole('dialog', { name });
};

/**
 * Get the value of the item from the definition list (dl). Since `dt` does not provide a name as text, search for
 * it by text.
 */
const term = (label: string, container: HTMLElement = document.body) =>
  within(container).getByText(label, { selector: 'dt' })
    .nextElementSibling as HTMLElement;

const hasTerm = (label: string) =>
  screen.queryByText(label, { selector: 'dt' }) !== null;

const sent = (requests: FakeRequest[]) =>
  requests.filter((request) => request.method !== 'GET');

/** Extract the text from each cell in a row of the table. */
const cells = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    );

describe('PluginDetailScreen: header and metadata', () => {
  it('title shows the plugin name in current language and includes a link to version and list', async () => {
    setup();

    const heading = await title('Telegram');
    const header = heading.closest('header') as HTMLElement;
    expect(header).toHaveTextContent('1.0.0');
    expect(within(header).queryByText('내장 플러그인')).not.toBeInTheDocument();
    expect(
      within(header).getByRole('link', { name: '플러그인 목록으로' }),
    ).toHaveAttribute('href', '#/plugins');
  });

  it('header icon appears as a box', async () => {
    setup();

    const header = (await title('Telegram')).closest('header') as HTMLElement;
    const icon = header.querySelector('img') as HTMLImageElement;
    expect(icon).toHaveAttribute('src', '/api/plugins/telegram/icon');
    expect(icon).toHaveAttribute('width', '56');
    expect(icon).toHaveClass('object-cover');
  });

  it('default plugin adds built-in display flag', async () => {
    setup({ id: 'chef-core' });

    const header = (await title('셰프의 도구')).closest(
      'header',
    ) as HTMLElement;
    expect(within(header).getByText('내장 플러그인')).toBeInTheDocument();
  });

  it('shows a compact overview and reveals author and license on demand without the internal ID', async () => {
    setup();
    await title('Telegram');

    expect(
      screen.getByText('텔레그램 봇으로 메시지를 보내고 받습니다'),
    ).toBeInTheDocument();
    expect(hasTerm('플러그인 ID')).toBe(false);
    expect(hasTerm('라이선스')).toBe(false);
    const info = screen.getByRole('button', { name: '플러그인 정보' });
    await userEvent.click(info);
    expect(hasTerm('플러그인 ID')).toBe(false);
    expect(term('작성자')).toHaveTextContent('yes-chef');
    expect(term('라이선스')).toHaveTextContent('MIT');
    expect(hasTerm('홈페이지')).toBe(false);
    await userEvent.keyboard('{Escape}');
    expect(info).toHaveFocus();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('removes author and license fields if missing', async () => {
    setup({ id: 'chef-core' });
    await title('셰프의 도구');

    expect(hasTerm('플러그인 ID')).toBe(false);
    expect(screen.queryByRole('button', { name: '플러그인 정보' })).toBeNull();
    expect(hasTerm('작성자')).toBe(false);
    expect(hasTerm('라이선스')).toBe(false);
  });

  it('homepage links to a new tab if http(s) address', async () => {
    setup({
      plugins: [telegramPlugin({ homepage: 'https://example.com/telegram' })],
    });
    await title('Telegram');

    await userEvent.click(
      screen.getByRole('button', { name: '플러그인 정보' }),
    );
    const link = within(term('홈페이지')).getByRole('link', {
      name: 'https://example.com/telegram',
    });
    expect(link).toHaveAttribute('href', 'https://example.com/telegram');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
  });

  it.each(['javascript:alert(1)', 'file:///etc/passwd', 'example.com'])(
    'homepage is shown as text instead of a link if not http(s) address (%s)',
    async (homepage) => {
      setup({ plugins: [telegramPlugin({ homepage })] });
      await title('Telegram');

      await userEvent.click(
        screen.getByRole('button', { name: '플러그인 정보' }),
      );
      expect(term('홈페이지')).toHaveTextContent(homepage);
      expect(within(term('홈페이지')).queryByRole('link')).toBe(null);
    },
  );

  it('shows loading indicator while loading', () => {
    stubFetch({ 'GET /api/plugins': () => new Promise(() => {}) });
    renderWithClient(<PluginDetailScreen id="telegram" />, client);

    expect(
      screen.getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
  });

  it('displays error reason and allows retry on failure', async () => {
    let fail = true;
    setup({
      handlers: {
        'GET /api/plugins': () =>
          fail ? apiError('INTERNAL', '읽지 못함', 500) : pluginList(),
      },
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('플러그인 목록을 불러오지 못했습니다');

    fail = false;
    await userEvent.click(
      within(alert).getByRole('button', { name: '다시 시도' }),
    );

    expect(await title('Telegram')).toBeInTheDocument();
  });

  it('returns error when ID is missing and shows link to list page', async () => {
    setup({ id: 'nope' });

    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: '플러그인을 찾을 수 없습니다',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('플러그인 ID(nope)와 폴더 경로를 확인하세요.'),
    ).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: '플러그인 목록으로' });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link).toHaveAttribute('href', '#/plugins');
  });

  it('keeps unread plugin visible and does not select tab', async () => {
    setup({ id: 'jira' });

    await loaded('Jira');
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('플러그인을 불러오지 못했습니다');
    expect(alert).toHaveTextContent(
      'Could not read index.js: Unexpected token',
    );
    expect(hasTerm('플러그인 ID')).toBe(false);
    expect(screen.queryByRole('tablist')).toBe(null);
    expect(screen.queryByRole('tab')).toBe(null);
    expect(screen.queryByRole('heading', { level: 2 })).toBe(null);
    // The plugin profile (p-3) saved in Jira is not displayed.
    expect(screen.queryByText('Work Jira')).toBe(null);
  });
});

describe('shows tab', () => {
  it('keeps node, data source, plugin profile tabs in that order and appends count to name. Initially selects first tab', async () => {
    setup();
    await loaded('Telegram');

    expect(
      screen.getByRole('tablist', { name: '플러그인 내용' }),
    ).toBeInTheDocument();
    // The plugin profile only includes those saved by this plugin (excluding Jira's p-3).
    expect(tabNames()).toEqual([
      '노드 1',
      '데이터 소스 1',
      '플러그인 설정 프로필 2',
    ]);
    const nodes = screen.getByRole('tab', { name: '노드 1' });
    expect(nodes).toHaveAttribute('aria-selected', 'true');
    expect(nodes).toHaveAttribute('tabindex', '0');
    for (const name of ['데이터 소스 1', '플러그인 설정 프로필 2']) {
      const tab = screen.getByRole('tab', { name });
      expect(tab).toHaveAttribute('aria-selected', 'false');
      expect(tab).toHaveAttribute('tabindex', '-1');
      expect(tab).not.toHaveAttribute('aria-controls');
    }
    const panel = screen.getByRole('tabpanel', { name: '노드 1' });
    expect(nodes).toHaveAttribute('aria-controls', panel.id);
    expect(
      within(panel).getByRole('button', { name: '메시지 전송' }),
    ).toBeInTheDocument();
  });

  it('keeps only one node tab for plugins that only provide nodes', async () => {
    setup({ id: 'chef-core' });
    await loaded('셰프의 도구');

    expect(tabNames()).toEqual(['노드 1']);
  });

  it('does not append count to plugin profile tab before receiving plugin profile', async () => {
    setup({ handlers: { 'GET /api/profiles': () => new Promise(() => {}) } });
    await title('Telegram');

    expect(tabNames()).toEqual([
      '노드 1',
      '데이터 소스 1',
      '플러그인 설정 프로필',
    ]);
  });

  it('keeps plugin profile tab without count even when unable to load plugin profile', async () => {
    setup({
      handlers: {
        // When the panel is opened, the plugin profile is fetched again, so a new response is generated each time.
        'GET /api/profiles': () => apiError('INTERNAL', 'Corrupt file', 500),
      },
    });
    const panel = await openTab('플러그인 설정 프로필');

    expect(await within(panel).findByRole('alert')).toHaveTextContent(
      '플러그인 설정 프로필을 불러오지 못했습니다. (Corrupt file)',
    );
    expect(tabNames()).toEqual([
      '노드 1',
      '데이터 소스 1',
      '플러그인 설정 프로필',
    ]);
  });

  it('shows panel for the selected tab', async () => {
    setup();
    await loaded('Telegram');

    const panel = await openTab('데이터 소스');
    expect(screen.getByRole('tab', { name: '데이터 소스 1' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(panel).toHaveAccessibleName('데이터 소스 1');
    expect(
      within(panel).getByRole('button', { name: '새 메시지' }),
    ).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: '메시지 전송' })).toBe(
      null,
    );
  });

  it('navigates left and right with arrow keys and jumps to the opposite end when reaching the edge', async () => {
    setup();
    await loaded('Telegram');

    await userEvent.click(screen.getByRole('tab', { name: '노드 1' }));
    const expectSelected = (name: string) => {
      const tab = screen.getByRole('tab', { name });
      expect(tab).toHaveAttribute('aria-selected', 'true');
      expect(tab).toHaveFocus();
      expect(screen.getByRole('tabpanel')).toHaveAccessibleName(name);
    };

    await userEvent.keyboard('{ArrowRight}');
    expectSelected('데이터 소스 1');
    await userEvent.keyboard('{ArrowRight}');
    expectSelected('플러그인 설정 프로필 2');
    await userEvent.keyboard('{ArrowRight}');
    expectSelected('노드 1');
    await userEvent.keyboard('{ArrowLeft}');
    expectSelected('플러그인 설정 프로필 2');
  });

  it('when tabbed in, focus stays only on the selected tab', async () => {
    setup();
    await loaded('Telegram');
    await openTab('데이터 소스');

    // When using Shift+Tab to navigate back to the previous link (list), and then using Tab to return, it will
    // land on the selected tab.
    await userEvent.tab({ shift: true });
    await userEvent.tab();
    expect(screen.getByRole('tab', { name: '데이터 소스 1' })).toHaveFocus();
  });

  it('if no node, data source, or plugin profile is present, shows a single line instead of tabs', async () => {
    setup({ plugins: [corePlugin({ nodes: [] })], id: 'chef-core' });
    await loaded('셰프의 도구');

    expect(
      screen.getByText(
        '이 플러그인은 노드, 데이터 소스, 플러그인 설정 프로필을 제공하지 않습니다.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).toBe(null);
  });

  it('keeps only plugin profiles of unknown types. Leaves all other plugins with a single selected plugin profile tab', async () => {
    setup({
      plugins: [corePlugin({ nodes: [] })],
      id: 'chef-core',
      profiles: [profileInfo({ id: 'p-x', plugin: 'chef-core', type: 'x' })],
    });
    await loaded('셰프의 도구');

    expect(tabNames()).toEqual(['플러그인 설정 프로필 1']);
    expect(
      within(
        screen.getByRole('tabpanel', { name: '플러그인 설정 프로필 1' }),
      ).getByRole('list', { name: '알 수 없는 유형' }),
    ).toHaveTextContent('Personal bot');
  });
});

describe('PluginDetailScreen: node card', () => {
  it('card shows the node name, icon, and description without technical references', async () => {
    setup();
    const panel = await openTab('노드');

    const card = within(panel).getByRole('button', { name: '메시지 전송' });
    expect(card).toHaveAttribute('type', 'button');
    expect(card).toHaveAttribute('aria-haspopup', 'dialog');
    const icon = card.querySelector('img') as HTMLImageElement;
    expect(icon).toHaveAttribute(
      'src',
      '/api/plugins/telegram/icon?node=send-message',
    );
    expect(icon).toHaveAttribute('width', '32');
    expect(icon).toHaveClass('object-cover');
    expect(card).not.toHaveTextContent('telegram/send-message');
    expect(within(card).getByText('채팅방에 텍스트를 보냅니다')).toHaveClass(
      'line-clamp-2',
    );
    expect(within(card).queryByText('봇')).toBeNull();
    // The button name displays only the node name. All other content is read as a description.
    expect(card).toHaveAccessibleDescription('채팅방에 텍스트를 보냅니다');
    expect(within(panel).queryByRole('table')).toBe(null);
  });

  it('node cards without plugin profiles do not display plugin profile indicators', async () => {
    setup({ id: 'chef-core' });
    const panel = await openTab('노드');

    const card = within(panel).getByRole('button', { name: '알림 보내기' });
    expect(card.querySelector('.w-chip')).toBe(null);
    expect(card).toHaveAccessibleDescription(
      'OS 알림과 화면 안 알림을 보냅니다',
    );
  });

  it('returns card details, plugin profile type, input and output formats in the conversation box', async () => {
    setup();
    const panel = await openTab('노드');

    const dialog = await openCard(panel, '메시지 전송');
    expect(dialog.querySelector('img')).toHaveAttribute(
      'src',
      '/api/plugins/telegram/icon?node=send-message',
    );
    expect(dialog).toHaveTextContent('채팅방에 텍스트를 보냅니다');
    expect(dialog).not.toHaveTextContent('telegram/send-message');
    expect(term('플러그인 설정 프로필 유형', dialog)).toHaveTextContent('봇');

    const input = within(dialog).getByRole('table', { name: '입력 스키마' });
    expect(
      within(input)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['이름', '표시 이름', '형식', '필수']);
    expect(cells(input)).toEqual([
      ['chatId', '채팅방 ID', 'string', '필수'],
      ['text', '텍스트', 'string', '필수'],
    ]);
    expect(
      cells(within(dialog).getByRole('table', { name: '출력 스키마' })),
    ).toEqual([['messageId', '', 'number', '']]);
  });

  it('keeps conversation box closed and sets focus to the clicked card', async () => {
    setup();
    const panel = await openTab('노드');

    const dialog = await openCard(panel, '메시지 전송');
    await userEvent.click(within(dialog).getByRole('button', { name: '닫기' }));

    expect(screen.queryByRole('dialog')).toBe(null);
    expect(
      within(panel).getByRole('button', { name: '메시지 전송' }),
    ).toHaveFocus();
  });

  it('closes conversation box with Escape', async () => {
    setup();
    const panel = await openTab('노드');

    await openCard(panel, '메시지 전송');
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).toBe(null);
  });

  it('alerts that a node without output schema produces no result and does not use plugin profile', async () => {
    setup({ id: 'chef-core' });
    const panel = await openTab('노드');

    const dialog = await openCard(panel, '알림 보내기');
    expect(
      cells(within(dialog).getByRole('table', { name: '입력 스키마' })),
    ).toEqual([
      ['title', '제목', 'string', '필수'],
      ['body', '내용', 'string', ''],
    ]);
    expect(within(dialog).queryByRole('table', { name: '출력 스키마' })).toBe(
      null,
    );
    expect(dialog).toHaveTextContent('이 노드는 출력이 없습니다.');
    expect(dialog).not.toHaveTextContent('앞 노드의 결과');
    expect(within(dialog).queryByText('플러그인 설정 프로필 유형')).toBeNull();
  });

  it('alerts that input is missing if no input schema is defined, and that property is missing if no property is defined', async () => {
    const plugin = telegramPlugin({
      nodes: [
        {
          ...telegramPlugin().nodes[0]!,
          input: undefined,
          output: { type: 'object' },
        },
      ],
    });
    setup({ plugins: [plugin] });
    const dialog = await openCard(await openTab('노드'), '메시지 전송');

    expect(within(dialog).queryByRole('table')).toBe(null);
    expect(dialog).toHaveTextContent('이 노드는 입력을 받지 않습니다.');
    expect(dialog).toHaveTextContent('속성이 없습니다.');
  });

  it('alerts the name along with the plugin profile type not declared by the plugin', async () => {
    const plugin = telegramPlugin({
      nodes: [{ ...telegramPlugin().nodes[0]!, profile: 'server' }],
    });
    setup({ plugins: [plugin] });
    const panel = await openTab('노드');

    const card = within(panel).getByRole('button', { name: '메시지 전송' });
    expect(card).toHaveTextContent('server (지원하지 않는 유형)');
    expect(card).toHaveAccessibleDescription(/지원하지 않는 유형/);
    const dialog = await openCard(panel, '메시지 전송');
    expect(term('플러그인 설정 프로필 유형', dialog)).toHaveTextContent(
      'server (지원하지 않는 유형)',
    );
  });

  it('lists all values for properties with unknown format', async () => {
    const plugin = telegramPlugin({
      nodes: [
        {
          ...telegramPlugin().nodes[0]!,
          input: { type: 'object', properties: { data: {} } },
        },
      ],
    });
    setup({ plugins: [plugin] });
    const dialog = await openCard(await openTab('노드'), '메시지 전송');

    expect(
      cells(within(dialog).getByRole('table', { name: '입력 스키마' })),
    ).toEqual([['data', '', '모든 값', '']]);
  });

  it('places a card for each node', async () => {
    const send = telegramPlugin().nodes[0]!;
    const plugin = telegramPlugin({
      nodes: [
        send,
        {
          ...send,
          use: 'telegram/edit-message',
          name: 'edit-message',
          title: '메시지 수정',
          description: undefined,
          profile: undefined,
        },
      ],
    });
    setup({ plugins: [plugin] });
    await loaded('Telegram');

    expect(tabNames()[0]).toBe('노드 2');
    const panel = screen.getByRole('tabpanel');
    expect(
      within(panel)
        .getAllByRole('button')
        .map((card) => card.getAttribute('aria-labelledby'))
        .map((id) => document.getElementById(id!)?.textContent),
    ).toEqual(['메시지 전송', '메시지 수정']);
    expect(
      within(panel).getByRole('button', { name: '메시지 수정' }),
    ).not.toHaveAttribute('aria-describedby');
  });
});

describe('PluginDetailScreen: data source card', () => {
  it('card shows the data source icon and description without technical references', async () => {
    setup();
    const panel = await openTab('데이터 소스');

    const card = within(panel).getByRole('button', { name: '새 메시지' });
    // If no icon is specified in the data source, the plugin's icon is used.
    expect(card.querySelector('img')).toHaveAttribute(
      'src',
      '/api/plugins/telegram/icon',
    );
    expect(card).toHaveAccessibleDescription('봇이 받은 메시지를 가져옵니다');
    expect(within(panel).queryByRole('table')).toBe(null);
  });

  it('when card is tapped, shows description, plugin profile type, settings and items in a dialog box', async () => {
    setup();
    const dialog = await openCard(await openTab('데이터 소스'), '새 메시지');

    expect(dialog).toHaveTextContent('봇이 받은 메시지를 가져옵니다');
    expect(dialog).not.toHaveTextContent('telegram/new-messages');
    expect(term('플러그인 설정 프로필 유형', dialog)).toHaveTextContent('봇');
    expect(cells(within(dialog).getByRole('table', { name: '설정' }))).toEqual([
      ['chatId', '채팅방 ID', 'string', '필수'],
    ]);
    expect(
      cells(
        within(dialog).getByRole('table', {
          name: '항목 하나의 data 형식 · 반환값은 배열',
        }),
      ),
    ).toEqual([
      ['text', '', 'string', ''],
      ['from', '', 'string', ''],
    ]);
    expect(within(dialog).queryByRole('table', { name: '입력 스키마' })).toBe(
      null,
    );

    await userEvent.click(within(dialog).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).toBe(null);
  });

  it('if no settings and items, displays a message indicating none', async () => {
    const plugin = telegramPlugin({
      sources: [
        {
          ...telegramPlugin().sources[0]!,
          params: undefined,
          output: undefined,
        },
      ],
    });
    setup({ plugins: [plugin] });
    const dialog = await openCard(await openTab('데이터 소스'), '새 메시지');

    expect(within(dialog).queryByRole('table')).toBe(null);
    expect(dialog).toHaveTextContent('설정이 없습니다.');
    expect(dialog).toHaveTextContent('목록 항목의 형식이 정의되지 않았습니다.');
  });
});

describe('PluginDetailScreen: plugin profile tab', () => {
  it('shows saved profiles and their values without repeating the setup instructions', async () => {
    setup();
    const profiles = await openTab('플러그인 설정 프로필');

    const list = await within(profiles).findByRole('list', {
      name: '봇 플러그인 설정 프로필',
    });
    expect(profiles).not.toHaveTextContent(
      '토큰, 서버 주소 등 자주 사용하는 설정에 이름을 지정해 저장하세요.',
    );
    // Tab names do not overlap with section titles.
    expect(
      within(profiles).queryByRole('heading', { name: '플러그인 설정 프로필' }),
    ).toBe(null);
    expect(
      within(profiles).getByRole('heading', { level: 2, name: '봇' }),
    ).toBeInTheDocument();
    expect(profiles).not.toHaveTextContent('BotFather에게 받은 봇의 설정');
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText('Personal bot')).toBeInTheDocument();
    expect(within(items[1]!).getByText('Team bot')).toBeInTheDocument();
    expect(
      within(items[0]!).getByText('API 주소 · https://api.telegram.org'),
    ).toBeInTheDocument();
    // Secrets are not displayed on screen. Only the fact that they are saved is
    // shown.
    expect(within(items[0]!).getByText('봇 토큰 · 저장됨')).toBeInTheDocument();
  });

  it('long values are truncated and full values are revealed in a balloon tooltip', async () => {
    const long = `https://api.example.com/${'x'.repeat(60)}`;
    setup({ profiles: [profileInfo({ values: { apiUrl: long } })] });
    const profiles = await openTab('플러그인 설정 프로필');

    const summary = await within(profiles).findByTitle(long);
    expect(summary.textContent).toMatch(
      /^API 주소 · https:\/\/api\.example\.com\/x+…$/,
    );
  });

  it('shows setup guidance and an add button when no profiles are saved', async () => {
    setup({ profiles: [] });
    const profiles = await openTab('플러그인 설정 프로필');

    expect(
      await within(profiles).findByText(
        '저장한 플러그인 설정 프로필이 없습니다.',
      ),
    ).toBeInTheDocument();
    expect(profiles).toHaveTextContent('BotFather에게 받은 봇의 설정');
    expect(
      within(profiles).getByRole('button', {
        name: '봇 플러그인 설정 프로필 추가',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: '플러그인 설정 프로필 0' }),
    ).toBeInTheDocument();
  });

  it('keeps no plugin settings tab when no type is declared and no saved profiles remain', async () => {
    setup({ id: 'chef-core' });
    await loaded('셰프의 도구');

    expect(screen.queryByRole('tab', { name: /^플러그인 설정 프로필/ })).toBe(
      null,
    );
    expect(
      screen.queryByText(
        '이 플러그인은 플러그인 설정 프로필을 사용하지 않습니다.',
      ),
    ).toBe(null);
  });

  it('opens a new plugin profile window for the type, and increases list and tab counts on save', async () => {
    const created = profileInfo({ id: 'p-9', name: 'New bot', values: {} });
    const requests = setup({
      handlers: { 'POST /api/profiles': created },
    });
    const profiles = await openTab('플러그인 설정 프로필');
    await within(profiles).findByRole('list', {
      name: '봇 플러그인 설정 프로필',
    });

    await userEvent.click(
      within(profiles).getByRole('button', {
        name: '봇 플러그인 설정 프로필 추가',
      }),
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

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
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
    expect(
      within(
        within(profiles).getByRole('list', { name: '봇 플러그인 설정 프로필' }),
      ).getAllByRole('listitem'),
    ).toHaveLength(3);
    expect(
      screen.getByRole('tab', { name: '플러그인 설정 프로필 3' }),
    ).toHaveAttribute('aria-selected', 'true');
    // Sent secrets are not visible on the screen.
    expect(screen.queryByText(/secret/)).toBe(null);
  });

  it('sends no data when the window is cancelled', async () => {
    const requests = setup();
    const profiles = await openTab('플러그인 설정 프로필');
    await within(profiles).findByRole('list', {
      name: '봇 플러그인 설정 프로필',
    });

    await userEvent.click(
      within(profiles).getByRole('button', {
        name: '봇 플러그인 설정 프로필 추가',
      }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '취소' }),
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent(requests)).toEqual([]);
  });

  it('shares a single query result between profile count and list', async () => {
    setup();
    await openTab('플러그인 설정 프로필');
    expect(
      client
        .getQueryCache()
        .find({ queryKey: ['profiles'] })
        ?.getObserversCount(),
    ).toBe(1);
  });

  it('opens an edit window for the plugin profile, and updates the list name on save', async () => {
    const requests = setup({
      handlers: {
        'PUT /api/profiles/p-1': profileInfo({ name: 'My bot' }),
      },
    });
    const profiles = await openTab('플러그인 설정 프로필');

    await userEvent.click(
      await within(profiles).findByRole('button', {
        name: 'Personal bot 수정',
      }),
    );
    const dialog = screen.getByRole('dialog', {
      name: '플러그인 설정 프로필 수정 · Telegram / 봇',
    });
    const name = within(dialog).getByLabelText('이름 (필수)');
    expect(name).toHaveValue('Personal bot');
    await userEvent.clear(name);
    await userEvent.type(name, 'My bot');
    await userEvent.click(within(dialog).getByRole('button', { name: '저장' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(sent(requests)).toEqual([
      {
        method: 'PUT',
        url: '/api/profiles/p-1',
        // If a secret field is left blank, the previously saved value is
        // retained.
        body: {
          name: 'My bot',
          values: { apiUrl: 'https://api.telegram.org' },
        },
      },
    ]);
    expect(within(profiles).getByText('My bot')).toBeInTheDocument();
    expect(within(profiles).queryByText('Personal bot')).toBe(null);
  });

  it('deletes the plugin profile name and associated workflow through a confirmation dialog, then reduces tab count', async () => {
    const requests = setup({
      handlers: { 'DELETE /api/profiles/p-1': noContent() },
    });
    const profiles = await openTab('플러그인 설정 프로필');

    await userEvent.click(
      await within(profiles).findByRole('button', {
        name: 'Personal bot 삭제',
      }),
    );
    const dialog = screen.getByRole('dialog', {
      name: '플러그인 설정 프로필 삭제',
    });
    expect(dialog).toHaveTextContent(
      '‘Personal bot’ 플러그인 설정 프로필을 삭제하면 복구할 수 없습니다. 이 설정을 사용하는 워크플로에 경고가 표시됩니다. 다른 플러그인 설정 프로필을 선택할 때까지 해당 노드 실행이나 목록 조회가 실패합니다.',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: '삭제' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(sent(requests)).toEqual([
      { method: 'DELETE', url: '/api/profiles/p-1', body: undefined },
    ]);
    expect(within(profiles).queryByText('Personal bot')).toBe(null);
    expect(within(profiles).getByText('Team bot')).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: '플러그인 설정 프로필 1' }),
    ).toBeInTheDocument();
  });

  it('does not delete when cancellation is selected in the delete confirmation dialog', async () => {
    const requests = setup();
    const profiles = await openTab('플러그인 설정 프로필');

    await userEvent.click(
      await within(profiles).findByRole('button', {
        name: 'Personal bot 삭제',
      }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '취소' }),
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent(requests)).toEqual([]);
    expect(within(profiles).getByText('Personal bot')).toBeInTheDocument();
  });

  it('keeps confirmation dialog showing reason when unable to delete', async () => {
    setup({
      handlers: {
        'DELETE /api/profiles/p-1': apiError(
          'INTERNAL',
          'Cannot write profiles.json',
          500,
        ),
      },
    });
    const profiles = await openTab('플러그인 설정 프로필');

    await userEvent.click(
      await within(profiles).findByRole('button', {
        name: 'Personal bot 삭제',
      }),
    );
    const dialog = screen.getByRole('dialog', {
      name: '플러그인 설정 프로필 삭제',
    });
    await userEvent.click(within(dialog).getByRole('button', { name: '삭제' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      '플러그인 설정 프로필을 삭제하지 못했습니다. (Cannot write profiles.json)',
    );
    expect(dialog).toBeInTheDocument();
    expect(within(profiles).getByText('Personal bot')).toBeInTheDocument();
  });

  it('shows deletion only for plugin profile with unknown type when plugin no longer declares type', async () => {
    const old = profileInfo({
      id: 'p-old',
      type: 'webhook',
      name: 'Old webhook',
      values: { url: 'https://hook' },
      secrets: [],
    });
    const requests = setup({
      profiles: [...profileList(), old],
      handlers: { 'DELETE /api/profiles/p-old': noContent() },
    });
    const profiles = await openTab('플러그인 설정 프로필');

    const list = await within(profiles).findByRole('list', {
      name: '알 수 없는 유형',
    });
    expect(
      within(profiles).getByRole('heading', {
        level: 2,
        name: '알 수 없는 유형',
      }),
    ).toBeInTheDocument();
    expect(list).toHaveTextContent('Old webhook');
    expect(list).toHaveTextContent('유형 webhook');
    expect(list).toHaveTextContent('url · https://hook');
    expect(within(list).queryByRole('button', { name: /수정/ })).toBe(null);
    expect(
      screen.getByRole('tab', { name: '플러그인 설정 프로필 3' }),
    ).toBeInTheDocument();

    await userEvent.click(
      within(list).getByRole('button', { name: 'Old webhook 삭제' }),
    );
    await userEvent.click(
      within(
        screen.getByRole('dialog', { name: '플러그인 설정 프로필 삭제' }),
      ).getByRole('button', { name: '삭제' }),
    );

    await waitFor(() =>
      expect(
        within(profiles).queryByRole('list', { name: '알 수 없는 유형' }),
      ).toBe(null),
    );
    expect(sent(requests)).toEqual([
      { method: 'DELETE', url: '/api/profiles/p-old', body: undefined },
    ]);
  });

  it('shows plugin profile as unknown type in plugin settings tab when plugin has no type declaration', async () => {
    setup({
      id: 'chef-core',
      profiles: [profileInfo({ id: 'p-x', plugin: 'chef-core', type: 'x' })],
    });
    await loaded('셰프의 도구');
    expect(tabNames()).toEqual(['노드 1', '플러그인 설정 프로필 1']);
    const profiles = await openTab('플러그인 설정 프로필');

    expect(profiles).toHaveTextContent(
      '이 플러그인은 플러그인 설정 프로필을 사용하지 않습니다.',
    );
    expect(
      within(profiles).getByRole('list', { name: '알 수 없는 유형' }),
    ).toHaveTextContent('Personal bot');
  });

  it('returns to first tab when plugin settings tab disappears after deleting last plugin profile', async () => {
    setup({
      id: 'chef-core',
      profiles: [profileInfo({ id: 'p-x', plugin: 'chef-core', type: 'x' })],
      handlers: { 'DELETE /api/profiles/p-x': noContent() },
    });
    const profiles = await openTab('플러그인 설정 프로필');

    await userEvent.click(
      await within(profiles).findByRole('button', {
        name: 'Personal bot 삭제',
      }),
    );
    await userEvent.click(
      within(
        screen.getByRole('dialog', { name: '플러그인 설정 프로필 삭제' }),
      ).getByRole('button', { name: '삭제' }),
    );

    await waitFor(() => expect(tabNames()).toEqual(['노드 1']));
    expect(screen.queryByRole('dialog')).toBe(null);
    expect(screen.getByRole('tab', { name: '노드 1' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(
      within(screen.getByRole('tabpanel')).getByRole('button', {
        name: '알림 보내기',
      }),
    ).toBeInTheDocument();
  });
});

describe('returns profile details for plugin', () => {
  const bot = telegramPlugin().profiles[0]!;
  const guide = {
    id: 'guide',
    kind: 'label',
    text: '플러그인이 제공하는 안내',
  } as const;
  const plugin = telegramPlugin({
    profiles: [
      {
        ...bot,
        details: [
          guide,
          {
            id: 'ping',
            kind: 'button',
            text: '연결 확인',
            success: '연결됨',
            failure: '연결 확인 실패',
          },
          {
            id: 'send',
            kind: 'button',
            text: '테스트 전송',
            success: '전송 완료',
            failure: '전송 실패',
          },
        ],
      },
    ],
  });
  const saved = profileInfo({ values: { chatId: '42' } });
  const ping = 'POST /api/profiles/' + saved.id + '/actions/ping';
  const send = 'POST /api/profiles/' + saved.id + '/actions/send';

  it('keeps no test button for plugin with no declaration even if name or profile type matches', async () => {
    const requests = setup({ plugins: [telegramPlugin()], profiles: [saved] });
    await loaded('Telegram');
    await openTab('플러그인 설정 프로필');
    expect(
      screen.queryByRole('button', { name: /테스트|연결 확인/ }),
    ).not.toBeInTheDocument();
    expect(sent(requests)).toEqual([]);
  });

  it('shows only label when profile declares only label', async () => {
    const example = telegramPlugin({
      profiles: [{ ...bot, details: [guide] }],
    });
    const requests = setup({ plugins: [example], profiles: [saved] });
    await loaded('Telegram');
    expect(await screen.findByText(guide.text)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /연결 확인|테스트 전송/ }),
    ).not.toBeInTheDocument();
    expect(sent(requests)).toEqual([]);
  });
  it('requests only the ID without additional input when profile button is clicked', async () => {
    const requests = setup({
      plugins: [plugin],
      profiles: [saved],
      handlers: { [ping]: { ok: true }, [send]: { ok: true } },
    });
    await loaded('Telegram');
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(
      '플러그인 설정 프로필',
    );
    expect(await screen.findByText(guide.text)).toBeInTheDocument();
    const calls = () => requests.filter((r) => r.method === 'POST');
    expect(calls()).toEqual([]);
    await userEvent.click(
      screen.getByRole('button', { name: 'Personal bot 연결 확인' }),
    );
    expect(await screen.findByText('연결됨')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Personal bot 테스트 전송' }),
    );
    expect(await screen.findByText('전송 완료')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calls().map((r) => r.method + ' ' + r.url)).toEqual([ping, send]);
    expect(calls().map((r) => r.body)).toEqual([undefined, undefined]);
  });

  it('returns no action when profile secret is empty', async () => {
    setup({ plugins: [plugin], profiles: [{ ...saved, secrets: [] }] });
    await loaded('Telegram');
    expect(screen.getByText('필수 시크릿 입력 필요')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Personal bot 연결 확인' }),
    ).toBeDisabled();
  });

  it('shows a missing secret on a saved profile even without action buttons', async () => {
    setup({
      plugins: [telegramPlugin()],
      profiles: [{ ...saved, secrets: [] }],
    });
    const panel = await openTab('플러그인 설정 프로필');
    const row = await within(panel).findByRole('listitem');
    expect(row).toHaveTextContent('Personal bot');
    expect(row).toHaveTextContent('필수 시크릿 입력 필요');
  });

  it('shows failure reason as specified by plugin and clears previous result when settings are changed', async () => {
    setup({
      plugins: [plugin],
      profiles: [saved],
      handlers: {
        [ping]: () =>
          Response.json(
            {
              error: {
                code: 'FAILED',
                reason: 'PROFILE_ACTION_FAILED',
                message: 'The plugin action failed.',
              },
            },
            { status: 500 },
          ),
      },
    });
    await loaded('Telegram');
    await userEvent.click(
      screen.getByRole('button', { name: 'Personal bot 연결 확인' }),
    );
    expect(await screen.findByText('연결 확인 실패')).toBeInTheDocument();
    client.setQueryData(
      ['profiles'],
      [{ ...saved, updatedAt: '2026-12-14T10:00:00Z' }],
    );
    await waitFor(() =>
      expect(screen.queryByText('연결 확인 실패')).not.toBeInTheDocument(),
    );
  });

  it("keeps results visible only within the selected profile when another profile's button is pressed", async () => {
    const second = profileInfo({ id: 'team', name: 'Team bot' });
    const requests = setup({
      plugins: [plugin],
      profiles: [saved, second],
      handlers: { 'POST /api/profiles/team/actions/ping': { ok: true } },
    });
    await loaded('Telegram');
    const team = await screen.findByRole('button', {
      name: 'Team bot 연결 확인',
    });
    await userEvent.click(team);
    const item = team.closest('li')!;
    expect(await within(item).findByText('연결됨')).toBeInTheDocument();
    expect(screen.getAllByText('연결됨')).toHaveLength(1);
    expect(requests.filter((r) => r.method === 'POST')).toHaveLength(1);
  });
});
