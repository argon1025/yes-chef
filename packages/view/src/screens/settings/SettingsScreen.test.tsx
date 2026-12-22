import { Preferences } from '../../app/Preferences';
import type { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  AgentInfo,
  AppConfig,
  CliLinkStatus,
  PluginFolder,
  UpdateInfo,
} from '@yes-chef/core/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../api';
import { apiError, json, stubFetch, type FakeRequest } from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import { agentInfo, config, updateInfo } from '../../test/records';
import { THEMES } from '../../theme';
import { LANGUAGES, createT } from '../../i18n';
import { SettingsScreen } from './SettingsScreen';

const TARGET = '/usr/local/bin/yes-chef';
const FOLDER = '/Users/me/.yes-chef/plugins';

let client: QueryClient;

beforeEach(() => {
  client = createQueryClient();
});

interface Setup {
  appConfig?: AppConfig;
  currentPort?: number;
  agents?: AgentInfo[] | Response;
  cli?: CliLinkStatus;
  linked?: CliLinkStatus;
  update?: UpdateInfo;
  /** Response to the plugin directory request. */
  folder?: PluginFolder | Response | (() => Promise<never>);
  /** Response to a settings update. By default, merge the submitted fields into the current settings. */
  put?: Response | ((request: FakeRequest) => Promise<AppConfig>);
}

function setup(options: Setup = {}) {
  let current = options.appConfig ?? config();
  const requests = stubFetch({
    'GET /api/config': () => current,
    'GET /api/health': {
      ok: true,
      name: 'yes-chef',
      version: '1.0.0',
      port: options.currentPort ?? 3000,
    },
    'PUT /api/config': (request: FakeRequest) => {
      if (typeof options.put === 'function') return options.put(request);
      if (options.put) return options.put;
      current = { ...current, ...(request.body as Partial<AppConfig>) };
      return current;
    },
    'GET /api/agents': options.agents ?? [agentInfo()],
    'GET /api/cli-link': options.cli ?? { linked: false, target: TARGET },
    'POST /api/cli-link': options.linked ?? { linked: true, target: TARGET },
    'GET /api/update': options.update ?? updateInfo(),
    'GET /api/plugin-market-settings': { defaults: [], custom: [] },
    'GET /api/plugins/folder': options.folder ?? { path: FOLDER },
  });
  renderWithClient(
    <Preferences>
      <SettingsScreen />
    </Preferences>,
    client,
  );
  return requests;
}

/** Body contents sent to settings save */
const saved = (requests: FakeRequest[]) =>
  requests
    .filter((request) => request.method === 'PUT')
    .map((request) => request.body);

const section = async (name: string) =>
  (await screen.findByRole('heading', { level: 2, name })).closest(
    'section',
  ) as HTMLElement;

describe('SettingsScreen', () => {
  it('shows a loading indicator while fetching settings', () => {
    stubFetch({ 'GET /api/config': () => new Promise(() => {}) });
    renderWithClient(<SettingsScreen />, client);

    expect(
      screen.getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
  });

  it('displays a reason when settings cannot be loaded and allows retry', async () => {
    let fail = true;
    stubFetch({
      'GET /api/config': () =>
        fail
          ? json(
              {
                error: {
                  code: 'INTERNAL',
                  reason: 'TEST_ERROR',
                  message: '읽지 못함',
                },
              },
              500,
            )
          : config(),
      'GET /api/health': {
        ok: true,
        name: 'yes-chef',
        version: '1.0.0',
        port: 3000,
      },
      'GET /api/agents': [],
      'GET /api/cli-link': { linked: true, target: TARGET },
      'GET /api/update': updateInfo(),
      'GET /api/plugin-market-settings': { defaults: [], custom: [] },
      'GET /api/plugins/folder': { path: FOLDER },
    });
    renderWithClient(<SettingsScreen />, client);

    expect(await screen.findByRole('alert')).toHaveTextContent('읽지 못함');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));

    expect(await section('언어')).toBeInTheDocument();
  });

  it('each setting item has a title in a single section', async () => {
    setup();
    await section('언어');

    expect(
      screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
    ).toEqual([
      '테마',
      '언어',
      '에이전트',
      '동시 실행 한도',
      'A2UI',
      'API 포트',
      'CLI 연결',
      '플러그인 스토어',
      '플러그인 폴더',
      '버전과 업데이트',
    ]);
  });

  it('shows the reason next to the item when save fails and returns to the saved value', async () => {
    const message = '선택한 언어를 사용할 수 없습니다.';
    setup({
      put: json(
        { error: { code: 'INVALID', reason: 'TEST_ERROR', message } },
        422,
      ),
    });
    const select = await screen.findByRole('combobox', { name: '언어' });

    await userEvent.selectOptions(select, 'en');

    await waitFor(() =>
      expect(select).toHaveAccessibleDescription(
        expect.stringContaining(message),
      ),
    );
    expect(select).toHaveValue('ko');
  });
});

describe('SettingsScreen: theme', () => {
  it('each skin has a unique ID and a preview rendered in its color mode', async () => {
    setup();
    const choices = await screen.findAllByRole('radio');
    expect(choices).toHaveLength(THEMES.length);
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
    for (const { id, label, scheme } of THEMES) {
      const choice = screen.getByRole('radio', { name: createT('ko')(label) });
      expect(choice).toHaveAttribute('value', id);
      const preview = choice.closest('label')?.querySelector('[data-theme]');
      expect(preview).toHaveAttribute('data-theme', id);
      expect(preview).toHaveAttribute('data-scheme', scheme);
    }
  });

  it('switches theme with click or arrow keys and saves only the theme ID', async () => {
    const requests = setup();
    const dark = await screen.findByRole('radio', { name: '다크' });
    const light = screen.getByRole('radio', { name: '화이트' });
    expect(dark).toBeChecked();
    await userEvent.click(light);
    await waitFor(() => expect(saved(requests)).toEqual([{ theme: 'light' }]));
    expect(light).toBeChecked();
    await userEvent.keyboard('{ArrowLeft}');
    await waitFor(() =>
      expect(saved(requests)).toEqual([{ theme: 'light' }, { theme: 'dark' }]),
    );
    expect(dark).toBeChecked();
  });

  it('displays the previous theme and error on save failure', async () => {
    setup({
      appConfig: config({ theme: 'light' }),
      put: json(
        {
          error: {
            code: 'INTERNAL',
            reason: 'TEST_ERROR',
            message: 'Write failed',
          },
        },
        500,
      ),
    });
    await userEvent.click(await screen.findByRole('radio', { name: '다크' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Write failed');
    expect(screen.getByRole('radio', { name: '화이트' })).toBeChecked();
  });
});

describe('SettingsScreen: language', () => {
  it('returns language options labeled with language names', async () => {
    setup();
    const select = await screen.findByRole('combobox', { name: '언어' });
    for (const lang of LANGUAGES)
      expect(
        within(select).getByRole('option', {
          name: createT(lang)('language.name'),
        }),
      ).toHaveValue(lang);
  });
  it('keeps screen updated in selected language immediately after selection', async () => {
    const requests = setup();

    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: '언어' }),
      'English',
    );

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Language' }),
    ).toBeInTheDocument();
    expect(saved(requests)).toEqual([{ language: 'en' }]);
  });
});

describe('displays agent settings in SettingsScreen', () => {
  it('keeps a list refresh action when one provider still needs login', async () => {
    const requests = setup({
      agents: [
        agentInfo(),
        agentInfo({
          id: 'other',
          name: 'Other',
          status: 'login-required',
          models: [],
        }),
      ],
    });
    const agents = within(await section('에이전트'));
    expect(await agents.findByText('모델 2개')).toBeInTheDocument();
    expect(agents.getByText('로그인 필요')).toBeInTheDocument();
    expect(agents.queryByRole('combobox')).not.toBeInTheDocument();
    await userEvent.click(
      agents.getByRole('button', { name: '에이전트 상태 새로고침' }),
    );
    expect(saved(requests)).toEqual([]);
  });

  it('shows why each unavailable agent failed', async () => {
    const error = (message: string) => ({ code: 'AGENT_DISCOVERY', message });
    setup({
      agents: [
        agentInfo({
          status: 'login-required',
          models: [],
          error: error('Sign in to Claude Code. (tokenSource: none)'),
        }),
        agentInfo({
          id: 'other',
          name: 'Other',
          status: 'error',
          models: [],
          error: error('Process exited with code 1'),
        }),
      ],
    });
    const agents = within(await section('에이전트'));
    expect(await agents.findByText('로그인 필요')).toBeInTheDocument();
    expect(
      agents.getByText('Sign in to Claude Code. (tokenSource: none)'),
    ).toBeInTheDocument();
    expect(agents.getByText('모델 조회 실패')).toBeInTheDocument();
    expect(agents.getByText('Process exited with code 1')).toBeInTheDocument();
  });

  it('hides refresh when every agent is usable', async () => {
    setup();
    const agents = within(await section('에이전트'));
    await agents.findByText('모델 2개');
    expect(
      agents.queryByRole('button', { name: '에이전트 상태 새로고침' }),
    ).toBeNull();
  });

  it('shows error message in the area when agent list fails to load', async () => {
    setup({
      agents: json(
        {
          error: {
            code: 'INTERNAL',
            reason: 'TEST_ERROR',
            message: 'Adapter error',
          },
        },
        500,
      ),
    });

    const agents = await section('에이전트');

    expect(await within(agents).findByRole('alert')).toHaveTextContent(
      'Adapter error',
    );
    expect(within(agents).getAllByRole('button')).toHaveLength(1);
  });
});

describe('displays concurrent execution limit in SettingsScreen', () => {
  it('stores only integers greater than or equal to 1', async () => {
    const requests = setup();
    const input = await screen.findByRole('spinbutton', {
      name: '동시 실행 한도',
    });
    expect(input).toHaveValue(3);

    await userEvent.clear(input);
    await userEvent.type(input, '0');
    await userEvent.tab();

    expect(input).toHaveAccessibleDescription(
      expect.stringContaining('1 이상의 정수를 입력하세요.'),
    );
    expect(saved(requests)).toEqual([]);

    await userEvent.clear(input);
    await userEvent.type(input, '5{Enter}');

    await waitFor(() =>
      expect(saved(requests)).toEqual([{ maxConcurrentAgents: 5 }]),
    );
    expect(input).toHaveValue(5);
    expect(input).not.toHaveAccessibleDescription(
      expect.stringContaining('1 이상의 정수를 입력하세요.'),
    );
  });

  it('notifies nodes exceeding the limit they are queued for waiting', async () => {
    setup();

    expect(
      await screen.findByRole('spinbutton', { name: '동시 실행 한도' }),
    ).toHaveAccessibleDescription(
      expect.stringContaining(
        '한도를 초과한 노드는 실행 중인 노드가 끝나는 대로 순서대로 실행합니다.',
      ),
    );
  });

  it('does not save values when leaving the field without changes', async () => {
    const requests = setup();
    const input = await screen.findByRole('spinbutton', {
      name: '동시 실행 한도',
    });

    await userEvent.clear(input);
    await userEvent.type(input, '3');
    await userEvent.tab();

    expect(saved(requests)).toEqual([]);
  });
});

describe('SettingsScreen: A2UI', () => {
  it('saves immediately and explains changes when A2UI is disabled', async () => {
    const requests = setup();
    const toggle = await screen.findByRole('switch', {
      name: 'A2UI 사용',
    });
    expect(toggle).toBeChecked();
    expect(toggle).toHaveAccessibleDescription(
      expect.stringContaining('Markdown'),
    );

    await userEvent.click(toggle);

    await waitFor(() => expect(saved(requests)).toEqual([{ a2ui: false }]));
    expect(toggle).not.toBeChecked();
  });
});

describe('returns port value from API settings', () => {
  it('keeps only integers between 1024 and 65535 and notifies after restart that the port is applied', async () => {
    const requests = setup({ appConfig: config({ port: 3000 }) });
    const input = await screen.findByRole('spinbutton', { name: 'API 포트' });
    expect(input).toHaveAccessibleDescription(
      expect.stringContaining('포트 변경 사항은 앱을 재시작하면 적용됩니다.'),
    );
    // Terminal CLI reads the new port from the settings file, but the app still uses the old port
    expect(input).toHaveAccessibleDescription(
      expect.stringMatching(/터미널.*yes-chef.*앱에 연결할 수 없습니다/),
    );

    await userEvent.clear(input);
    await userEvent.type(input, '80{Enter}');
    expect(input).toHaveAccessibleDescription(
      expect.stringContaining('1024 이상 65535 이하의 정수를 입력하세요.'),
    );
    expect(saved(requests)).toEqual([]);

    await userEvent.clear(input);
    await userEvent.type(input, '4800');
    await userEvent.tab();

    await waitFor(() => expect(saved(requests)).toEqual([{ port: 4800 }]));
  });

  it('recovers with Escape on invalid input and notifies after saving the result', async () => {
    const requests = setup({ appConfig: config({ port: 4720 }) });
    const input = await screen.findByRole('spinbutton', { name: 'API 포트' });
    await userEvent.clear(input);
    await userEvent.type(input, '79{Enter}');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    await userEvent.keyboard('{Escape}');
    expect(input).toHaveValue(4720);
    expect(saved(requests)).toEqual([]);
    await userEvent.clear(input);
    await userEvent.type(input, '4721{Enter}');
    expect(await screen.findByText(/저장됨/)).toBeInTheDocument();
    expect(saved(requests)).toEqual([{ port: 4721 }]);
  });

  it('shows current port if it differs from saved port', async () => {
    // Browser address (localhost:3000), settings for next start, and current API port are all different
    setup({ appConfig: config({ port: 4720 }), currentPort: 4799 });
    const input = await screen.findByRole('spinbutton', { name: 'API 포트' });
    await waitFor(() =>
      expect(input).toHaveAccessibleDescription(
        expect.stringContaining('현재 사용 중인 포트는 4799번입니다.'),
      ),
    );
    expect(input).not.toHaveAccessibleDescription(
      expect.stringContaining('3000번'),
    );
  });

  it('does not notify if current port matches saved port', async () => {
    setup({ appConfig: config({ port: 3000 }) });

    expect(
      await screen.findByRole('spinbutton', { name: 'API 포트' }),
    ).not.toHaveAccessibleDescription(
      expect.stringContaining('현재 사용 중인 포트는'),
    );
  });
});

describe('SettingsScreen: CLI connection', () => {
  it('displays connection status and location, and connects to PATH on tap', async () => {
    const requests = setup();
    const cli = await section('CLI 연결');

    expect(await within(cli).findByText('연결되지 않음')).toBeInTheDocument();
    expect(within(cli).getByText(TARGET)).toBeInTheDocument();
    await userEvent.click(
      within(cli).getByRole('button', { name: 'PATH에 연결' }),
    );

    expect(await within(cli).findByText('연결됨')).toBeInTheDocument();
    expect(
      within(cli).queryByRole('button', { name: 'PATH에 연결' }),
    ).not.toBeInTheDocument();
    expect(
      requests.filter((request) => request.method === 'POST'),
    ).toHaveLength(1);
  });

  it('shows error reason and allows copying direct execution command if connection fails', async () => {
    const user = userEvent.setup();
    const manual = `sudo mkdir -p "/usr/local/bin" && sudo ln -sf "/app/bin/yes-chef" "${TARGET}"`;
    setup({
      linked: {
        linked: false,
        target: TARGET,
        manual,
        error: {
          code: 'CLI_LINK_FAILED',
          message: 'EACCES: permission denied',
          params: { target: TARGET },
        },
      },
    });
    const cli = await section('CLI 연결');

    await user.click(
      await within(cli).findByRole('button', { name: 'PATH에 연결' }),
    );

    expect(await within(cli).findByRole('alert')).toHaveTextContent(
      'EACCES: permission denied',
    );
    expect(within(cli).getByText(manual)).toBeInTheDocument();
    await user.click(within(cli).getByRole('button', { name: '복사' }));
    expect(await navigator.clipboard.readText()).toBe(manual);
    expect(
      within(cli).getByRole('button', { name: '복사했습니다' }),
    ).toBeInTheDocument();
  });
});

describe('SettingsScreen: plugin folder', () => {
  it('returns plugin folder path and instruction to read again from {plugin ID}/package/', async () => {
    setup();
    const folder = await section('플러그인 폴더');

    const path = await within(folder).findByText(FOLDER);
    expect(path).toHaveClass('w-mono');
    expect(folder).toHaveTextContent(
      '이 폴더 아래의 {플러그인 ID}/package/ 경로에 플러그인 코드를 복사하거나 git clone으로 내려받으세요.',
    );
    expect(folder).toHaveTextContent(
      '플러그인 화면에서 ‘플러그인 다시 불러오기’를 누르세요.',
    );
  });

  it('keeps loading indicator visible while waiting for path', async () => {
    setup({ folder: () => new Promise<never>(() => {}) });
    const folder = await section('플러그인 폴더');

    expect(
      within(folder).getByRole('status', { name: '불러오는 중' }),
    ).toBeInTheDocument();
    expect(within(folder).queryByRole('button', { name: '복사' })).toBe(null);
  });

  it('keeps clipboard rejection message and direct copy path instruction', async () => {
    const user = userEvent.setup();
    const write = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockRejectedValueOnce(new Error('blocked'));
    try {
      setup();
      const folder = await screen.findByRole('region', {
        name: '플러그인 폴더',
      });
      await user.click(
        await within(folder).findByRole('button', { name: '복사' }),
      );
      expect(await within(folder).findByRole('alert')).toHaveTextContent(
        '직접 선택해 복사하세요',
      );
      expect(folder).toHaveTextContent(FOLDER);
      expect(within(folder).getByRole('link')).toHaveAttribute(
        'href',
        '#/plugins',
      );
    } finally {
      write.mockRestore();
    }
  });

  it('copies path to clipboard when copy is pressed', async () => {
    const user = userEvent.setup();
    setup();
    const folder = await section('플러그인 폴더');
    await within(folder).findByText(FOLDER);

    await user.click(within(folder).getByRole('button', { name: '복사' }));

    expect(await navigator.clipboard.readText()).toBe(FOLDER);
    expect(
      within(folder).getByRole('button', { name: '복사했습니다' }),
    ).toBeInTheDocument();
  });

  it('shows error reason when path cannot be loaded', async () => {
    setup({ folder: apiError('INTERNAL', 'No path', 500) });
    const folder = await section('플러그인 폴더');

    expect(await within(folder).findByRole('alert')).toHaveTextContent(
      '플러그인 폴더 경로를 불러오지 못했습니다. (No path)',
    );
  });

  it('uses English title and instruction when viewed in English', async () => {
    setup({ appConfig: config({ language: 'en' }) });
    const folder = await section('Plugin folder');

    expect(await within(folder).findByText(FOLDER)).toBeInTheDocument();
    expect(folder).toHaveTextContent('open Plugins and select Reload plugins');
    expect(
      within(folder).getByRole('button', { name: 'Copy' }),
    ).toBeInTheDocument();
  });
});

describe('shows version and update info in SettingsScreen', () => {
  it('displays current and latest versions and informs install is manual', async () => {
    setup();
    const version = await section('버전과 업데이트');

    expect(
      await within(version).findByText('최신 버전을 사용 중입니다.'),
    ).toBeInTheDocument();
    expect(within(version).getAllByText('0.1.0')).toHaveLength(2);
    expect(version).toHaveTextContent('자동 업데이트를 지원하지 않습니다.');
    expect(within(version).queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows link to open release page in new window if new version available', async () => {
    const url = 'https://github.com/example/yes-chef/releases/tag/v0.2.0';
    setup({
      update: updateInfo({ latest: '0.2.0', available: true, url }),
    });
    const version = await section('버전과 업데이트');

    expect(
      await within(version).findByText('새 버전 출시 · 0.2.0'),
    ).toBeInTheDocument();
    const link = within(version).getByRole('link', {
      name: /릴리스 페이지 열기/,
    });
    expect(link).toHaveAttribute('href', url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
  });

  it('shows that latest version could not be confirmed', async () => {
    setup({ update: updateInfo({ latest: null, checkedAt: null }) });
    const version = await section('버전과 업데이트');

    expect(await within(version).findByText('확인 불가')).toBeInTheDocument();
  });
});
