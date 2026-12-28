import type { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  AgentInfo,
  ChatEvent,
  ChatRecord,
  ProfileInfo,
} from '@yes-chef/core/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { queryKeys } from '../../api/keys';
import { createQueryClient } from '../../api/query-client';
import { applyStreamEvent } from '../../api/sync';
import { RouteView } from '../../app/RouteView';
import {
  apiError,
  chatRoutes,
  noContent,
  stubFetch,
  type FakeRequest,
} from '../../test/fetch';
import { renderWithClient } from '../../test/query';
import {
  agentInfo,
  brokenPlugin,
  chat,
  chatEvent,
  config,
  pluginList,
  profileInfo,
  telegramPlugin,
  workflowSummary,
} from '../../test/records';

const CLAUDE = agentInfo({
  models: [
    { id: 'sonnet', label: 'Sonnet' },
    { id: 'opus', label: 'Opus' },
  ],
  permissionModes: [
    { id: 'auto', label: 'Auto', default: true },
    { id: 'plan', label: 'Plan' },
  ],
});
const CODEX = agentInfo({
  id: 'codex',
  name: 'Codex',
  models: [{ id: 'gpt', label: 'GPT', default: true }],
  permissionModes: [{ id: 'safe', label: 'Safe', default: true }],
});
const WITH_EFFORT = {
  ...CLAUDE,
  models: [
    { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'high'] },
    { id: 'opus', label: 'Opus', efforts: ['high', 'xhigh'] },
    { id: 'fast', label: 'Fast' },
  ],
};
const effortBox = () => screen.getByRole('combobox', { name: '추론 강도' });
const BROKEN = agentInfo({
  id: 'gemini',
  name: 'Gemini',
  status: 'error',
  models: [],
  permissionModes: [],
  error: {
    code: 'AGENT_DISCOVERY',
    message: 'gemini not found',
    params: { agent: 'gemini' },
  },
});

const WORKFLOWS = [
  workflowSummary(),
  workflowSummary({ id: 'dev', name: 'Development' }),
];

/** Telegram bot plugin profile missing required secret (bot token) */
const EMPTY_BOT = profileInfo({
  id: 'p-9',
  name: 'Notification bot',
  secrets: [],
});

let client: QueryClient;
let requests: FakeRequest[];

beforeEach(() => {
  client = createQueryClient();
  // The app loads preferences before the screen requests localized plugins.
  client.setQueryData(queryKeys.config, config());
});

const LAST_MODEL = 'yes-chef.assistant.last-model';
afterEach(() => {
  localStorage.removeItem(LAST_MODEL);
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('yes-chef.assistant.effort.'))
      localStorage.removeItem(key);
  }
});

function setup({
  hash = '#/chats',
  chats = [chat()],
  events = {},
  agents = [CLAUDE],
  profiles = [EMPTY_BOT],
  handlers = {},
}: {
  hash?: string;
  chats?: ChatRecord[];
  events?: Record<string, ChatEvent[]>;
  agents?: AgentInfo[];
  profiles?: ProfileInfo[];
  handlers?: Parameters<typeof stubFetch>[0];
} = {}) {
  window.location.hash = hash;
  requests = stubFetch({
    ...chatRoutes(chats, events),
    'GET /api/agents': agents,
    'GET /api/workflows': WORKFLOWS,
    'GET /api/profiles': profiles,
    'GET /api/plugins?language=ko': pluginList(),
    ...handlers,
  });
  return renderWithClient(<RouteView />, client);
}

const box = () =>
  screen.getByPlaceholderText('워크플로 어시스턴트에게 보낼 메시지');
const sendButton = () => screen.getByRole('button', { name: '보내기' });
const chatList = () =>
  screen.getByRole('complementary', { name: '어시스턴트 대화 목록' });
const sent = (method: string, url: string) =>
  requests.filter(
    (request) => request.method === method && request.url === url,
  );

async function send(text: string) {
  await userEvent.type(box(), text);
  await userEvent.click(sendButton());
}

describe('workflow assistant: screen', () => {
  it('renders individual manual install actions and refreshes the card without resuming the conversation', async () => {
    const official = {
      id: 'official',
      name: 'Official',
      url: 'https://example.org/plugins.git',
    };
    const label = { en: 'Telegram', ko: '텔레그램' };
    const plugin = {
      id: 'telegram',
      name: label,
      description: label,
      version: '1.1.0',
      supported: true,
      icon: '',
    };
    setup({
      hash: '#/chats/c-1',
      events: {
        'c-1': [
          chatEvent(1, {
            kind: 'plugins-required',
            plugins: ['telegram', 'second'],
          }),
        ],
      },
      handlers: {
        'GET /api/plugins?language=ko': [],
        'GET /api/plugin-markets': [official],
        'GET /api/plugin-markets/official': {
          revision: 'head',
          plugins: [plugin, { ...plugin, id: 'second' }],
        },
        'POST /api/plugins/change?language=ko': [
          telegramPlugin({ market: 'official', version: '1.1.0' }),
        ],
      },
    });
    const log = within(await screen.findByRole('log'));
    await log.findByText('필요한 플러그인');
    const buttons = await log.findAllByRole('button', { name: '설치' });
    expect(buttons).toHaveLength(2);
    await userEvent.click(buttons[0]!);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(official.url);
    expect(requests.filter((r) => r.method === 'POST')).toEqual([]);
    await userEvent.click(within(dialog).getByRole('button', { name: '설치' }));
    await screen.findByText('설치됨');
    expect(screen.getAllByRole('button', { name: '설치' })).toHaveLength(1);
    expect(requests.filter((r) => r.method === 'POST')).toMatchObject([
      {
        body: {
          id: 'telegram',
          version: '1.1.0',
          market: 'official',
          revision: 'head',
          action: 'install',
        },
      },
    ]);
  });

  it('recovers from a failed plugin lookup before offering any action', async () => {
    let failed = true;
    setup({
      hash: '#/chats/c-1',
      events: {
        'c-1': [
          chatEvent(1, { kind: 'plugins-required', plugins: ['telegram'] }),
        ],
      },
      handlers: {
        'GET /api/plugins?language=ko': () =>
          failed
            ? apiError('INTERNAL', 'Unavailable', 500)
            : [telegramPlugin({ market: 'official' })],
      },
    });
    const log = within(await screen.findByRole('log'));
    expect(await log.findByRole('alert')).toHaveTextContent('Unavailable');
    expect(log.queryByRole('button', { name: '설치' })).toBeNull();
    failed = false;
    await userEvent.click(log.getByRole('button', { name: '다시 시도' }));
    expect(await log.findByText('설치됨')).toBeVisible();
    expect(requests.some((r) => r.url.includes('/plugin-markets'))).toBe(false);
  });

  it('distinguishes a broken official plugin from an install conflict', async () => {
    setup({
      hash: '#/chats/c-1',
      events: {
        'c-1': [
          chatEvent(1, { kind: 'plugins-required', plugins: ['telegram'] }),
        ],
      },
      handlers: {
        'GET /api/plugins?language=ko': [
          brokenPlugin({ id: 'telegram', market: 'official' }),
        ],
      },
    });
    const log = within(await screen.findByRole('log'));
    expect(await log.findByText('불러오기 실패')).toBeVisible();
    expect(log.queryByRole('button', { name: '설치' })).toBeNull();
    expect(sent('GET', '/api/plugin-markets/official')).toHaveLength(0);
  });

  it('does not offer to install over an existing plugin from a different store', async () => {
    setup({
      hash: '#/chats/c-1',
      events: {
        'c-1': [
          chatEvent(1, { kind: 'plugins-required', plugins: ['telegram'] }),
        ],
      },
      handlers: {
        'GET /api/plugins?language=ko': [telegramPlugin({ market: 'other' })],
        'GET /api/plugin-markets': [],
      },
    });
    expect(
      await screen.findByText('다른 출처에서 설치한 플러그인입니다.'),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: '설치' })).toBeNull();
    expect(sent('GET', '/api/plugin-markets/official')).toHaveLength(0);
  });
  it('shows list of new conversations on left in order of recency, and responses in progress and approval pending', async () => {
    setup({
      chats: [
        chat({ id: 'c-3', title: 'Notification setup', status: 'approval' }),
        chat({ id: 'c-2', title: 'Improve development', status: 'running' }),
        chat({ id: 'c-1', title: 'PR review setup' }),
      ],
    });

    expect(
      within(chatList()).getByRole('heading', {
        level: 1,
        name: '워크플로 어시스턴트',
      }),
    ).toHaveClass('sr-only');
    const list = await within(chatList()).findByRole('list');
    expect(within(list).getByText('승인 대기')).toBeVisible();
    expect(within(list).getByText('응답 중')).toBeVisible();
    expect(
      within(list)
        .getAllByRole('link')
        .map((link) => link.getAttribute('aria-label')),
    ).toEqual([
      'Notification setup, 승인 대기',
      'Improve development, 응답 중',
      'PR review setup',
    ]);
    expect(
      within(chatList()).getByRole('link', { name: '새 대화' }),
    ).toHaveAttribute('aria-current', 'page');
  });

  it('selects a chat by its title without revealing costs or adding a second visible header', async () => {
    setup({
      hash: '#/chats/c-1',
      chats: [
        chat({ costUsd: 0.42 }),
        chat({ id: 'c-2', title: 'Improve development', costUsd: 0.16 }),
      ],
    });

    expect(
      await screen.findByRole('heading', { level: 2, name: 'PR review setup' }),
    ).toHaveClass('sr-only');
    const panel = within(chatList());
    expect(panel.getByRole('heading', { name: '최근 대화' })).toBeVisible();
    const selected = panel.getByRole('link', { name: 'PR review setup' });
    expect(selected).toHaveAttribute('aria-current', 'page');
    expect(selected).toHaveTextContent(/^PR review setup$/);
    expect(screen.queryByText(/비용|\$0\.42/)).not.toBeInTheDocument();

    await userEvent.click(
      within(chatList()).getByRole('link', { name: 'Improve development' }),
    );

    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: 'Improve development',
      }),
    ).toBeInTheDocument();
    const next = panel.getByRole('link', { name: 'Improve development' });
    expect(next).toHaveAttribute('aria-current', 'page');
    expect(next).toHaveTextContent(/^Improve development$/);
    expect(screen.queryByText(/비용|\$0\.16/)).not.toBeInTheDocument();
  });

  it('keeps a single chat list visible alongside the new chat action', async () => {
    const user = userEvent.setup();
    setup({ hash: '#/chats/c-1' });
    const panel = within(chatList());
    const selected = await panel.findByRole('link', {
      name: 'PR review setup',
    });
    const list = panel.getByRole('list');
    expect(chatList().querySelector('[aria-expanded]')).toBeNull();
    selected.focus();
    await user.keyboard('{Escape}');
    expect(list).toBeVisible();
    expect(selected).toHaveFocus();
    await user.click(panel.getByRole('link', { name: '새 대화' }));
    await screen.findByText('워크플로 생성·수정');
    expect(list).toBeVisible();
    expect(selected).not.toHaveAttribute('aria-current');
  });

  it('states conversation not found and directs to new conversation', async () => {
    setup({ hash: '#/chats/nope' });

    expect(
      await screen.findByRole('heading', { name: '대화를 찾을 수 없습니다' }),
    ).toBeInTheDocument();
    // There is a new conversation in the left list and a new conversation in the guidance
    await userEvent.click(
      screen.getAllByRole('link', { name: '새 대화' }).at(-1)!,
    );

    expect(window.location.hash).toBe('#/chats');
  });

  it('states no conversation exists', async () => {
    setup({ chats: [] });

    expect(
      await within(chatList()).findByText('아직 대화가 없습니다'),
    ).toBeInTheDocument();
  });
});

describe('workflow assistant: new conversation', () => {
  it('keeps recovery as an unsent draft even without a readable workflow name', async () => {
    setup({ hash: '#/chats?recover=broken', chats: [] });
    await screen.findByRole('button', { name: 'broken 선택 해제' });
    expect(box()).toHaveProperty(
      'value',
      expect.stringContaining('원본을 읽을 수 없거나'),
    );
    expect(await screen.findByRole('combobox', { name: '모델' })).toBeEnabled();
    expect(sent('POST', '/api/chats')).toEqual([]);
    await userEvent.clear(box());
    expect(box()).toHaveValue('');
  });

  it('loads an editable, unsent improvement request and submits an ordinary chat only on send', async () => {
    setup({
      hash: '#/chats?improve=dev',
      chats: [],
      handlers: { 'POST /api/chats': chat() },
    });
    await screen.findByRole('button', { name: 'Development 선택 해제' });
    expect(box()).toHaveValue(
      '이 워크플로의 실행 기록을 살펴보고, 더 편하고 효율적으로 사용할 수 있는 방법이 있는지 검토해 줘.',
    );
    await userEvent.clear(box());
    await userEvent.type(box(), 'Review the handoff');
    expect(sent('POST', '/api/chats')).toEqual([]);
    await userEvent.click(sendButton());
    await waitFor(() => expect(sent('POST', '/api/chats')).toHaveLength(1));
    expect(sent('POST', '/api/chats')[0]?.body).toMatchObject({
      text: 'Review the handoff',
      workflows: ['dev'],
    });
  });

  it('prefills a removable workflow and editable repair prompt, sending only after model selection and submit', async () => {
    setup({
      hash: '#/chats?repair=dev',
      chats: [],
      handlers: { 'POST /api/chats': chat({ model: 'opus' }) },
    });
    await screen.findByRole('button', { name: 'Development 선택 해제' });
    expect(box()).toHaveProperty(
      'value',
      expect.stringContaining('오류와 경고'),
    );
    const model = await screen.findByRole('combobox', { name: '모델' });
    await userEvent.selectOptions(model, 'opus');
    await userEvent.clear(box());
    await userEvent.type(box(), 'Only explain this issue');
    expect(sent('POST', '/api/chats')).toEqual([]);
    await userEvent.click(sendButton());
    await waitFor(() => expect(sent('POST', '/api/chats')).toHaveLength(1));
    expect(sent('POST', '/api/chats')[0]?.body).toMatchObject({
      agent: 'claude',
      model: 'opus',
      text: 'Only explain this issue',
      workflows: ['dev'],
    });
  });
  it('does not restore deleted repair content or affect ordinary new conversations', async () => {
    setup({ hash: '#/chats?repair=dev', chats: [] });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Development 선택 해제' }),
    );
    await userEvent.clear(box());
    await userEvent.type(box(), 'Draft note');
    expect(
      screen.queryByRole('list', { name: '대상 워크플로' }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: '새 대화' }));
    await waitFor(() => expect(box()).toHaveValue(''));
    expect(sent('POST', '/api/chats')).toEqual([]);
  });

  it('shows guidance and empty input field but does not create an empty conversation', async () => {
    setup();

    expect(screen.getByText('워크플로 생성·수정')).toBeInTheDocument();
    expect(
      screen.getByText('플러그인 설정 프로필 생성·수정'),
    ).toBeInTheDocument();
    expect(screen.getByText('작업 히스토리 분석')).toBeInTheDocument();
    expect(box()).toHaveValue('');
    await screen.findByRole('combobox', { name: '에이전트' });
    expect(sent('POST', '/api/chats')).toEqual([]);
  });

  it('appends example to draft and does not create conversation before user sends', async () => {
    setup({ handlers: { 'GET /api/workflows': [] } });
    await screen.findByRole('combobox', { name: '에이전트' });
    await userEvent.type(box(), 'Existing draft');
    await userEvent.click(
      screen.getByRole('button', { name: '워크플로 생성·수정 예시 넣기' }),
    );
    expect(box()).toHaveProperty(
      'value',
      expect.stringContaining('Existing draft\n매일 오전 9시'),
    );
    expect(box()).toHaveFocus();
    expect(
      screen.queryByRole('button', { name: '워크플로' }),
    ).not.toBeInTheDocument();
    expect(sent('POST', '/api/chats')).toEqual([]);
  });

  it('returns a conversation after sending the first message and navigates to its address', async () => {
    const created = chat({
      id: 'c-new',
      title: '새 워크플로',
      status: 'running',
      updatedAt: '2026-12-11T00:00:09.000Z',
    });
    setup({
      chats: [],
      handlers: {
        'POST /api/chats': created,
        'GET /api/chats/c-new/events': [
          chatEvent(1, { kind: 'user', text: 'Create a PR review workflow' }),
        ],
      },
    });
    await screen.findByRole('option', { name: 'Claude' });

    await send('Create a PR review workflow');

    await waitFor(() => expect(window.location.hash).toBe('#/chats/c-new'));
    expect(sent('POST', '/api/chats')[0]?.body).toEqual({
      agent: 'claude',
      model: 'sonnet',
      text: 'Create a PR review workflow',
    });
    expect(
      await screen.findByRole('heading', { level: 2, name: '새 워크플로' }),
    ).toBeInTheDocument();
    expect(
      within(chatList()).getByRole('link', { name: '새 워크플로, 응답 중' }),
    ).toHaveAttribute('aria-current', 'page');
    // The created conversation is directly inserted into the response, so it is not received again
    expect(sent('GET', '/api/chats/c-new')).toEqual([]);
  });

  it('preselects the first available built-in without inferring a preference from conversation history', async () => {
    setup({
      agents: [CLAUDE, CODEX],
      chats: [chat({ agent: 'codex', model: 'gpt', permission: 'safe' })],
    });
    await screen.findByRole('option', { name: 'Codex' });
    await userEvent.type(box(), 'Create it');
    const agent = screen.getByRole('combobox', { name: '에이전트' });
    expect(agent).toHaveValue('claude');
    expect(screen.getByRole('combobox', { name: '모델' })).toHaveValue(
      'sonnet',
    );
    expect(sendButton()).toBeEnabled();
    expect(sent('POST', '/api/chats')).toEqual([]);
    expect(localStorage.getItem(LAST_MODEL)).toBeNull();
    expect(screen.getByRole('combobox', { name: '권한 모드' })).toHaveValue('');
  });

  it('shows only the current model’s levels and remembers selections separately', async () => {
    const first = setup({ agents: [WITH_EFFORT, CODEX] });
    const model = await screen.findByRole('combobox', { name: '모델' });
    expect(effortBox()).toHaveDisplayValue('기본값');
    expect(
      within(effortBox())
        .getAllByRole('option')
        .map((item) => item.textContent),
    ).toEqual(['기본값', 'Low', 'High']);
    await userEvent.selectOptions(effortBox(), 'low');
    await userEvent.selectOptions(model, 'opus');
    expect(effortBox()).toHaveValue('');
    await userEvent.selectOptions(effortBox(), 'xhigh');
    await userEvent.selectOptions(model, 'fast');
    expect(
      screen.queryByRole('combobox', { name: '추론 강도' }),
    ).not.toBeInTheDocument();
    await userEvent.selectOptions(model, 'sonnet');
    expect(effortBox()).toHaveValue('low');
    first.unmount();
    setup({
      agents: [WITH_EFFORT],
      handlers: { 'POST /api/chats': chat({ model: 'opus', effort: 'xhigh' }) },
    });
    await screen.findByRole('option', { name: 'Low' });
    expect(effortBox()).toHaveValue('low');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '모델' }),
      'opus',
    );
    expect(effortBox()).toHaveValue('xhigh');
    await send('Start');
    await waitFor(() =>
      expect(sent('POST', '/api/chats')[0]?.body).toEqual({
        agent: 'claude',
        model: 'opus',
        effort: 'xhigh',
        text: 'Start',
      }),
    );
  });

  it('ignores a cached level the current model no longer supports and omits the default', async () => {
    localStorage.setItem(
      'yes-chef.assistant.effort.["claude","sonnet"]',
      'max',
    );
    setup({ agents: [WITH_EFFORT], handlers: { 'POST /api/chats': chat() } });
    await screen.findByRole('option', { name: 'Low' });
    expect(effortBox()).toHaveDisplayValue('기본값');
    await send('Start');
    await waitFor(() =>
      expect(sent('POST', '/api/chats')[0]?.body).toEqual({
        agent: 'claude',
        model: 'sonnet',
        text: 'Start',
      }),
    );
  });

  it('remembers the user-selected agent and model without carrying permissions into new chats', async () => {
    const first = setup({ agents: [CLAUDE, CODEX] });
    await screen.findByRole('option', { name: 'Codex' });
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '에이전트' }),
      'codex',
    );
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '권한 모드' }),
      'safe',
    );
    expect(JSON.parse(localStorage.getItem(LAST_MODEL)!)).toEqual({
      agent: 'codex',
      model: 'gpt',
    });
    expect(requests.filter(({ method }) => method !== 'GET')).toEqual([]);
    first.unmount();
    setup({ agents: [CLAUDE, CODEX] });
    await screen.findByRole('option', { name: 'Codex' });
    expect(screen.getByRole('combobox', { name: '에이전트' })).toHaveValue(
      'codex',
    );
    expect(screen.getByRole('combobox', { name: '모델' })).toHaveValue('gpt');
    expect(screen.getByRole('combobox', { name: '권한 모드' })).toHaveValue('');
  });

  it('restores a non-default model and ignores a saved permission mode', async () => {
    localStorage.setItem(
      LAST_MODEL,
      JSON.stringify({ agent: 'claude', model: 'opus', permission: 'plan' }),
    );
    setup({ agents: [CODEX, CLAUDE] });
    await screen.findByRole('option', { name: 'Claude' });
    const model = screen.getByRole('combobox', { name: '모델' });
    expect(model).toHaveValue('opus');
    expect(screen.getByRole('combobox', { name: '권한 모드' })).toHaveValue('');
    await userEvent.selectOptions(model, 'sonnet');
    expect(JSON.parse(localStorage.getItem(LAST_MODEL)!)).toEqual({
      agent: 'claude',
      model: 'sonnet',
    });
  });

  it.each([
    'invalid JSON',
    '{"agent":"claude","model":"retired"}',
    '{"agent":"offline","model":"gpt"}',
  ])('falls back safely for a stale local choice %s', async (saved) => {
    localStorage.setItem(LAST_MODEL, saved);
    setup({ agents: [CLAUDE, CODEX] });
    await screen.findByRole('option', { name: 'Claude' });
    expect(screen.getByRole('combobox', { name: '모델' })).toHaveValue(
      'sonnet',
    );
    expect(localStorage.getItem(LAST_MODEL)).toBe(saved);
  });

  it('skips unusable agents and prefers the recommended model over the first one', async () => {
    setup({
      agents: [
        BROKEN,
        { ...CLAUDE, status: 'login-required' },
        {
          ...CODEX,
          models: [{ id: 'another', label: 'Another' }, ...CODEX.models],
        },
      ],
      chats: [],
    });

    const agent = await screen.findByRole('combobox', { name: '에이전트' });
    await screen.findByRole('option', { name: 'Codex' });
    expect(agent).toHaveValue('codex');
    expect(screen.getByRole('combobox', { name: '모델' })).toHaveValue('gpt');
    expect(
      screen.queryByRole('button', { name: '에이전트 상태 새로고침' }),
    ).toBeNull();
    expect(
      screen.getByRole('combobox', { name: '권한 모드' }),
    ).toHaveDisplayValue('Safe · 기본 권한 모드');
    expect(screen.getByRole('option', { name: /Gemini/ })).toBeDisabled();
  });

  it('selects the new model and clears the previous permission mode when switching agents', async () => {
    setup({ agents: [CLAUDE, CODEX], chats: [] });
    const agent = await screen.findByRole('combobox', { name: '에이전트' });
    await screen.findByRole('option', { name: 'Claude' });
    expect(agent).toHaveValue('claude');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '모델' }),
      'opus',
    );
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '권한 모드' }),
      'plan',
    );

    await userEvent.selectOptions(agent, 'codex');

    expect(screen.getByRole('combobox', { name: '모델' })).toHaveValue('gpt');
    expect(screen.getByRole('combobox', { name: '권한 모드' })).toHaveValue('');
    expect(
      within(screen.getByRole('combobox', { name: '모델' })).getByRole(
        'option',
        { name: 'GPT' },
      ),
    ).toBeInTheDocument();
  });

  it('retains valid manual choices on refresh and falls back when the selected agent becomes unavailable', async () => {
    let agents = [CLAUDE, CODEX];
    setup({ chats: [], handlers: { 'GET /api/agents': () => agents } });
    await screen.findByRole('option', { name: 'Claude' });
    const model = screen.getByRole('combobox', { name: '모델' });
    const permission = screen.getByRole('combobox', { name: '권한 모드' });
    const refresh = () => client.refetchQueries({ queryKey: queryKeys.agents });
    await userEvent.selectOptions(model, 'opus');
    await userEvent.selectOptions(permission, 'plan');
    agents = [CODEX, CLAUDE];
    await act(refresh);
    const select = screen.getByRole('combobox', { name: '에이전트' });
    await waitFor(() =>
      expect(within(select).getAllByRole('option')[0]).toHaveValue('codex'),
    );
    expect(model).toHaveValue('opus');
    expect(permission).toHaveValue('plan');
    agents = [CODEX];
    await act(refresh);
    await waitFor(() => expect(model).toHaveValue('gpt'));
    expect(permission).toHaveValue('');
  });

  it('keeps only refresh available and shows the empty state in the disabled composer', async () => {
    setup({ agents: [BROKEN], chats: [] });
    const input =
      await screen.findByPlaceholderText('사용 가능한 에이전트가 없습니다.');
    expect(input).toBeDisabled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/gemini not found/)).toBeNull();
    expect(
      screen.getByRole('button', { name: '글머리 기호 목록' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: '워크플로 생성·수정 예시 넣기' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: '에이전트 상태 새로고침' }),
    ).toBeEnabled();
    expect(screen.queryByRole('button', { name: '워크플로' })).toBeNull();
    expect(sendButton()).toBeDisabled();
  });

  it('restores the draft and agent options when an agent becomes available again', async () => {
    let agents = [CLAUDE];
    setup({ chats: [], handlers: { 'GET /api/agents': () => agents } });
    await screen.findByRole('option', { name: 'Claude' });
    await userEvent.type(box(), 'Create it');
    agents = [];
    await act(() => client.refetchQueries({ queryKey: queryKeys.agents }));
    const input =
      await screen.findByPlaceholderText('사용 가능한 에이전트가 없습니다.');
    expect(input).toBeDisabled();
    expect(input).toHaveValue('');
    expect(sendButton()).toBeDisabled();
    expect(screen.queryByRole('combobox', { name: '에이전트' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: '모델' })).toBeNull();
    const refresh = screen.getByRole('button', {
      name: '에이전트 상태 새로고침',
    });
    agents = [BROKEN, CODEX];
    await userEvent.click(refresh);
    expect(await screen.findByRole('combobox', { name: '모델' })).toHaveValue(
      'gpt',
    );
    expect(refresh).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(box()).toBeEnabled();
    expect(box()).toHaveValue('Create it');
    expect(sendButton()).toBeEnabled();
    expect(sent('POST', '/api/chats')).toHaveLength(0);
  });

  it('offers refresh when the initial agent request fails', async () => {
    setup({
      handlers: {
        'GET /api/agents': apiError('INTERNAL', 'Agent query failed', 500),
      },
    });
    expect(
      await screen.findByPlaceholderText(
        '에이전트 정보를 불러오지 못했습니다.',
      ),
    ).toBeDisabled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      screen.getByRole('button', { name: '에이전트 상태 새로고침' }),
    ).toBeEnabled();
    expect(sendButton()).toBeDisabled();
  });

  it('retains the original text when sending fails and displays the error', async () => {
    setup({
      chats: [],
      handlers: {
        'POST /api/chats': apiError(
          'INVALID',
          'Target workflow dev not found',
          422,
        ),
      },
    });
    await screen.findByRole('option', { name: 'Claude' });
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '에이전트' }),
      'claude',
    );
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '모델' }),
      'sonnet',
    );

    await send('Fix it');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Target workflow dev not found',
    );
    expect(box()).toHaveValue('Fix it');
    expect(window.location.hash).toBe('#/chats');
  });
});

describe('workflow assistant: input field', () => {
  it('displays the agent name as unselectable for a newly created conversation', async () => {
    setup({ hash: '#/chats/c-1' });

    const fixed = await screen.findByTitle(
      '에이전트와 모델을 변경하려면 새 대화를 시작하세요.',
    );
    await waitFor(() => expect(fixed).toHaveTextContent('Claude'));
    expect(
      screen.queryByRole('combobox', { name: '에이전트' }),
    ).not.toBeInTheDocument();
  });

  it('sends Markdown source from preview and opens a fresh editor after sending', async () => {
    setup({
      hash: '#/chats/c-1',
      handlers: { 'POST /api/chats/c-1/message': chat() },
    });
    const input = await screen.findByRole('textbox', { name: '메시지' });
    await userEvent.type(input, 'Review{Shift>}{Enter}{/Shift}Changes');
    await userEvent.keyboard('{Control>}a{/Control}');
    await userEvent.click(
      screen.getByRole('button', { name: '글머리 기호 목록' }),
    );
    await userEvent.click(screen.getByRole('button', { name: '미리보기' }));
    const preview = screen.getByRole('region', { name: '미리보기' });
    expect(within(preview).getAllByRole('listitem')).toHaveLength(2);
    expect(sent('POST', '/api/chats/c-1/message')).toEqual([]);
    await userEvent.click(sendButton());
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveValue('');
    expect(sent('POST', '/api/chats/c-1/message')[0]?.body).toEqual({
      text: '- Review\n- Changes',
    });
  });

  it('clears an effort override independently of permission and omits unchanged settings', async () => {
    const key = 'yes-chef.assistant.effort.["claude","sonnet"]';
    localStorage.setItem(key, 'low');
    setup({
      hash: '#/chats/c-1',
      agents: [WITH_EFFORT],
      chats: [chat({ model: 'sonnet', effort: 'high' })],
      handlers: {
        'POST /api/chats/c-1/permission': chat({
          model: 'sonnet',
          effort: 'high',
          permission: 'plan',
        }),
        'POST /api/chats/c-1/message': chat({
          model: 'sonnet',
          permission: 'plan',
          updatedAt: '2026-12-11T00:00:05.000Z',
        }),
      },
    });
    await screen.findByRole('option', { name: 'High' });
    expect(effortBox()).toHaveValue('high');
    await userEvent.selectOptions(effortBox(), '');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '권한 모드' }),
      'plan',
    );
    await send('First');
    await waitFor(() => expect(box()).toHaveValue(''));
    expect(localStorage.getItem(key)).toBeNull();
    expect(effortBox()).toHaveDisplayValue('기본값');
    await send('Second');
    await waitFor(() =>
      expect(
        sent('POST', '/api/chats/c-1/message').map((request) => request.body),
      ).toEqual([{ text: 'First', effort: '' }, { text: 'Second' }]),
    );
  });

  it.each(['running', 'approval'] as const)(
    'locks permission while %s',
    async (status) => {
      setup({ hash: '#/chats/c-1', chats: [chat({ status })] });
      await screen.findByRole('option', { name: 'Plan' });
      expect(
        screen.getByRole('combobox', { name: '권한 모드' }),
      ).toBeDisabled();
    },
  );

  it('keeps the model fixed and saves permission immediately without a message', async () => {
    setup({
      hash: '#/chats/c-1',
      chats: [chat({ model: 'opus' })],
      handlers: {
        'POST /api/chats/c-1/permission': chat({
          model: 'opus',
          permission: 'plan',
          updatedAt: '2026-12-11T00:00:05.000Z',
        }),
      },
    });
    await screen.findByRole('option', { name: 'Plan' });
    const model = screen.getByRole('combobox', { name: '모델' });
    expect(model).toHaveValue('opus');
    expect(model).toBeDisabled();
    const permission = screen.getByRole('combobox', { name: '권한 모드' });
    await userEvent.selectOptions(permission, 'plan');
    await waitFor(() => expect(permission).toHaveValue('plan'));
    expect(sent('POST', '/api/chats/c-1/permission')[0]?.body).toEqual({
      permission: 'plan',
    });
    expect(sent('POST', '/api/chats/c-1/message')).toEqual([]);
  });

  it('+ attaches the target workflow as a chip and removes it with ×, then sends with ID and clears the chip', async () => {
    setup({
      hash: '#/chats/c-1',
      handlers: { 'POST /api/chats/c-1/message': chat() },
    });
    await screen.findByRole('heading', { level: 2, name: 'PR review setup' });
    const picker = screen.getByRole('button', { name: '워크플로' });

    await userEvent.click(picker);
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Development' }),
    );
    await userEvent.click(picker);
    // The attached workflow cannot be selected again
    expect(
      screen.queryByRole('menuitem', { name: 'Development' }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: 'PR review' }));
    const chips = screen.getByRole('list', { name: '대상 워크플로' });
    expect(within(chips).getAllByRole('listitem')).toHaveLength(2);

    await userEvent.click(
      screen.getByRole('button', { name: 'Development 선택 해제' }),
    );
    await send('Fix the review node');

    await waitFor(() =>
      expect(sent('POST', '/api/chats/c-1/message')[0]?.body).toEqual({
        text: 'Fix the review node',
        workflows: ['pr-review'],
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('list', { name: '대상 워크플로' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('shows a pending follow-up across tool calls and clears it when the turn ends', async () => {
    setup({
      hash: '#/chats/c-1',
      chats: [chat({ status: 'running' })],
      events: {
        'c-1': [
          chatEvent(1, { kind: 'user', text: 'First' }),
          chatEvent(2, {
            kind: 'text',
            text: 'Working',
          }),
          chatEvent(3, { kind: 'user', text: 'Second' }),
          chatEvent(4, {
            kind: 'tool',
            name: 'Read',
            input: {},
            startsSubagent: false,
          }),
        ],
      },
    });
    const waiting = await screen.findByText(
      '메시지 전송됨 · 에이전트 응답 대기 중',
    );
    expect(waiting).toBeVisible();
    act(() =>
      applyStreamEvent(client, {
        type: 'chat-event',
        chatId: 'c-1',
        event: chatEvent(5, { kind: 'turn-end', ok: true }),
      }),
    );
    await waitFor(() => expect(waiting).not.toBeInTheDocument());
  });

  it('keeps the next draft if the previous message arrives late', async () => {
    const response = Promise.withResolvers<ChatRecord>();
    setup({
      hash: '#/chats/c-1',
      chats: [chat({ status: 'running' })],
      handlers: { 'POST /api/chats/c-1/message': () => response.promise },
    });
    const input = await screen.findByRole('textbox', { name: '메시지' });
    await userEvent.type(input, 'Review{Enter}');
    expect(sendButton()).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, 'Check tests too');
    response.resolve(
      chat({ status: 'running', updatedAt: '2026-12-11T00:00:05.000Z' }),
    );
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(input).toHaveValue('Check tests too');
  });

  it('returns response even if sending is possible and stops if response is pending or approval is awaited', async () => {
    setup({
      hash: '#/chats/c-1',
      chats: [chat({ status: 'running' })],
      handlers: {
        'POST /api/chats/c-1/interrupt': chat({
          updatedAt: '2026-12-11T00:00:05.000Z',
        }),
      },
    });
    await screen.findByRole('heading', { level: 2, name: 'PR review setup' });
    await userEvent.type(box(), 'Look at this too');
    expect(sendButton()).toBeEnabled();

    await userEvent.click(screen.getByRole('button', { name: '중단' }));

    expect(sent('POST', '/api/chats/c-1/interrupt')).toHaveLength(1);
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: '중단' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('hides the stop action for idle conversations', async () => {
    setup({ hash: '#/chats/c-1' });
    await screen.findByRole('heading', { level: 2, name: 'PR review setup' });

    expect(
      screen.queryByRole('button', { name: '중단' }),
    ).not.toBeInTheDocument();
  });

  it('keeps minimal text unchanged and shows reason if sending fails', async () => {
    setup({
      hash: '#/chats/c-1',
      handlers: {
        'POST /api/chats/c-1/message': apiError(
          'CONFLICT',
          '대화를 이어 갈 수 없습니다',
          409,
        ),
      },
    });
    await screen.findByRole('heading', { level: 2, name: 'PR review setup' });

    await send('다시');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '대화를 이어 갈 수 없습니다',
    );
    expect(box()).toHaveValue('다시');
  });
});

describe('workflow assistant: record', () => {
  const log = () => screen.getByRole('log', { name: '어시스턴트 대화 기록' });

  async function openWith(
    events: ChatEvent[],
    options: Parameters<typeof setup>[0] = {},
  ) {
    setup({ hash: '#/chats/c-1', events: { 'c-1': events }, ...options });
    await screen.findByRole('log', { name: '어시스턴트 대화 기록' });
  }

  const end = chatEvent(3, { kind: 'turn-end', ok: true });
  const messageUrl = '/api/chats/c-1/message';
  const ask = chatEvent(2, {
    kind: 'text',
    text: 'Which format?\n- Bullets\n- Table',
  });
  const answerRoute = { ['POST ' + messageUrl]: chat({ status: 'running' }) };

  it('keeps the draft and allows a retry when submitting a choice fails', async () => {
    await openWith([ask, end], {
      handlers: {
        ['POST ' + messageUrl]: apiError('CONFLICT', 'Try again', 409),
      },
    });
    await userEvent.type(box(), 'Draft');
    await userEvent.click(await screen.findByRole('radio', { name: 'Table' }));
    const submit = screen.getByRole('button', { name: '답변 보내기' });
    await userEvent.click(submit);
    await screen.findByText(/Try again/);
    expect(box()).toHaveValue('Draft');
    expect(submit).toBeEnabled();
  });

  it('renders only the latest plain choice list as a form and sends only on explicit submit', async () => {
    await openWith([ask, end], { handlers: answerRoute });
    const choice = await screen.findByRole('radio', { name: 'Table' });
    const submit = screen.getByRole('button', { name: '답변 보내기' });
    expect(submit).toBeDisabled();
    await userEvent.click(choice);
    expect(sent('POST', messageUrl)).toHaveLength(0);
    await userEvent.click(submit);
    await waitFor(() =>
      expect(sent('POST', messageUrl)[0]?.body).toEqual({
        text: 'Table',
        replyTo: 2,
      }),
    );
  });

  it('lets the user supply a destination alongside another choice in a single reply', async () => {
    const questions = chatEvent(2, {
      kind: 'text',
      text: 'Which access?\n- Read only\n- Write\n\nWhich channel?\n- Default\n- Another channel',
    });
    await openWith(
      [
        questions,
        chatEvent(3, {
          kind: 'text',
          text: '**Proposal**\nSettings are still unchanged.',
        }),
        chatEvent(4, { kind: 'turn-end', ok: true }),
      ],
      { handlers: answerRoute },
    );
    await userEvent.click(
      await screen.findByRole('radio', { name: 'Read only' }),
    );
    await userEvent.click(
      screen.getByRole('radio', { name: 'Another channel' }),
    );
    const inputs = screen.getAllByRole('textbox', { name: '직접 입력' });
    await userEvent.type(inputs[1]!, 'CTEST4567');
    expect(sent('POST', messageUrl)).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: '답변 보내기' }));
    await waitFor(() =>
      expect(sent('POST', messageUrl)[0]?.body).toEqual({
        text: 'Read only\nCTEST4567',
        replyTo: 3,
      }),
    );
  });

  it('applies a pending effort when replying with a choice', async () => {
    await openWith([ask, end], {
      chats: [chat({ model: 'sonnet' })],
      agents: [WITH_EFFORT],
      handlers: answerRoute,
    });
    await screen.findByRole('option', { name: 'High' });
    await userEvent.selectOptions(effortBox(), 'high');
    await userEvent.click(screen.getByRole('radio', { name: 'Table' }));
    await userEvent.click(screen.getByRole('button', { name: '답변 보내기' }));
    await waitFor(() =>
      expect(sent('POST', messageUrl)[0]?.body).toEqual({
        text: 'Table',
        replyTo: 2,
        effort: 'high',
      }),
    );
  });

  it('keeps long model lists usable when tools run after a question', async () => {
    const models = Array.from(
      { length: 26 },
      (_, i) => '- Model ' + (i + 1),
    ).join('\n');
    await openWith(
      [
        chatEvent(1, {
          kind: 'text',
          text: 'Which model?\n' + models + '\n\nWhich scope?\n- All\n- Failed',
        }),
        chatEvent(2, {
          kind: 'tool',
          name: 'yes_chef',
          input: { args: ['help'] },
          startsSubagent: false,
        }),
        end,
      ],
      { handlers: answerRoute },
    );
    const select = await screen.findByRole('combobox', {
      name: 'Which model?',
    });
    expect(select).toHaveValue('');
    await userEvent.selectOptions(select, 'Model 26');
    const submit = screen.getByRole('button', { name: '답변 보내기' });
    expect(submit).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: 'Failed' }));
    await userEvent.click(submit);
    await waitFor(() =>
      expect(sent('POST', messageUrl)[0]?.body).toEqual({
        text: 'Model 26\nFailed',
        replyTo: 1,
      }),
    );
  });

  it('keeps a draft selection across streamed progress and responds only to the latest version', async () => {
    await openWith([ask], {
      chats: [chat({ status: 'running' })],
      handlers: answerRoute,
    });
    const choice = await screen.findByRole('radio', { name: 'Table' });
    await userEvent.click(choice);
    act(() => {
      for (const event of [
        chatEvent(3, {
          kind: 'tool',
          name: 'yes_chef',
          input: { args: ['help'] },
          startsSubagent: false,
        }),
        chatEvent(4, {
          kind: 'text',
          text: 'Reading the settings.',
        }),
        chatEvent(5, {
          kind: 'tool',
          name: 'yes_chef',
          input: { args: ['agents'] },
          startsSubagent: false,
        }),
      ])
        applyStreamEvent(client, { type: 'chat-event', chatId: 'c-1', event });
    });
    await screen.findByText('도구 호출 2회');
    expect(choice).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: '답변 보내기' }));
    await waitFor(() =>
      expect(sent('POST', messageUrl)[0]?.body).toEqual({
        text: 'Table',
        replyTo: 4,
      }),
    );
  });

  it.each([
    chatEvent(4, { kind: 'human', action: 'interrupt' }),
    chatEvent(4, { kind: 'user', text: 'Done' }),
  ])('keeps old choices as plain text after $kind', async (extra) => {
    await openWith([ask, end, extra]);
    expect(await within(log()).findByText('Table')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('copies unmodified Markdown, excluding metadata and tool inputs', async () => {
    const user = userEvent.setup();
    const text = '**Summary**\n\n```ts\nconst x = 42;\n```';
    await openWith([
      chatEvent(1, {
        kind: 'tool',
        name: 'Read',
        input: { file_path: '/private/input' },
        startsSubagent: false,
      }),
      chatEvent(2, { kind: 'text', text }),
    ]);
    await user.click(await screen.findByRole('button', { name: '답변 복사' }));
    expect(await navigator.clipboard.readText()).toBe(text);
  });

  it('keeps the raw command hidden until expanding a group of two calls', async () => {
    const call = (seq: number) =>
      chatEvent(seq, {
        kind: 'tool',
        name: 'Bash',
        input: { command: 'echo ' + seq },
        startsSubagent: false,
      });
    await openWith([call(1), call(2)]);
    const group = await within(log()).findByText('도구 호출 2회');
    expect(log()).not.toHaveTextContent('echo 1');
    await userEvent.click(group);
    expect(await within(log()).findByText('echo 2')).toBeInTheDocument();
    await userEvent.click(group);
    await waitFor(() => expect(log()).not.toHaveTextContent('echo 2'));
  });

  it('keeps no request for profile or plugin list in regular conversations', async () => {
    await openWith([
      chatEvent(1, { kind: 'user', text: 'Regular conversation' }),
    ]);
    await within(log()).findByText('Regular conversation');
    expect(sent('GET', '/api/plugins')).toHaveLength(0);
    expect(sent('GET', '/api/plugins?language=ko')).toHaveLength(0);
    expect(sent('GET', '/api/profiles')).toHaveLength(0);
  });

  it('keeps subscribing to workflow and plugin, profile once each even if records accumulate', async () => {
    const events = Array.from({ length: 20 }, (_, i) => [
      chatEvent(3 * i + 1, {
        kind: 'user',
        text: '작업 ' + i,
        workflows: [{ id: 'dev', name: 'Development' }],
      }),
      chatEvent(3 * i + 2, {
        kind: 'workflow-saved',
        workflow: 'dev',
        name: 'Development',
        created: false,
      }),
      chatEvent(3 * i + 3, {
        kind: 'profile-saved',
        profile: 'p-9',
        plugin: 'telegram',
        type: 'bot',
        name: 'Notification bot',
        created: false,
      }),
    ]).flat();
    await openWith(events);
    expect(
      await within(log()).findAllByText('필수 시크릿 1개 미입력'),
    ).toHaveLength(20);
    for (const queryKey of [
      queryKeys.workflows.list,
      queryKeys.plugins,
      queryKeys.profiles,
    ]) {
      expect
        .soft(
          client
            .getQueryCache()
            .find({ queryKey, exact: false })
            ?.getObserversCount(),
          queryKey[0],
        )
        .toBe(1);
    }
  });

  it('shows selected workflow as a chip alongside user message. Clicking it navigates to that workflow', async () => {
    await openWith([
      chatEvent(1, {
        kind: 'user',
        text: 'Fix both',
        workflows: [
          { id: 'pr-review', name: 'PR review' },
          { id: 'dev', name: 'Development' },
        ],
      }),
      chatEvent(2, {
        kind: 'text',
        text: 'Updated **two workflows**',
      }),
    ]);

    const chips = await within(log()).findByRole('list', {
      name: '대상 워크플로',
    });
    expect(within(log()).getByText('Fix both')).toBeInTheDocument();
    expect(within(log()).getByText('two workflows').tagName).toBe('STRONG');

    await userEvent.click(
      within(chips).getByRole('link', { name: /Development/ }),
    );

    expect(window.location.hash).toBe('#/workflows/dev');
  });

  it('shows workflow card with creation/edit and current name. Clicking open navigates to the workflow', async () => {
    await openWith([
      chatEvent(1, {
        kind: 'workflow-saved',
        workflow: 'dev',
        name: 'Development(옛 이름)',
        created: true,
      }),
      chatEvent(2, {
        kind: 'workflow-saved',
        workflow: 'dev',
        name: 'Development(옛 이름)',
        created: false,
      }),
    ]);

    expect(await within(log()).findByText('워크플로 생성')).toBeInTheDocument();
    expect(within(log()).getByText('워크플로 수정')).toBeInTheDocument();
    const open = await within(log()).findAllByRole('link', {
      name: 'Development 열기',
    });
    expect(open).toHaveLength(2);

    await userEvent.click(open[0]!);

    expect(window.location.hash).toBe('#/workflows/dev');
  });

  it('shows deletion in record name and prevents opening for deleted workflows', async () => {
    await openWith([
      chatEvent(1, {
        kind: 'workflow-saved',
        workflow: 'gone',
        name: '지운 워크플로',
        created: true,
      }),
    ]);

    const card = (await within(log()).findByText('지운 워크플로')).closest(
      'li',
    )!;
    expect(await within(card).findByText('삭제됨')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: '열기' })).toBeDisabled();
  });

  it('returns empty required secret with current plugin profile and updates immediately when plugin profile form is filled', async () => {
    await openWith(
      [
        chatEvent(1, {
          kind: 'profile-saved',
          profile: 'p-9',
          plugin: 'telegram',
          type: 'bot',
          name: 'Notification bot',
          created: true,
        }),
      ],
      {
        handlers: {
          'PUT /api/profiles/p-9': {
            ...EMPTY_BOT,
            secrets: ['botToken'],
            updatedAt: '2026-12-11T00:00:05.000Z',
          },
        },
      },
    );

    const card = (
      await within(log()).findByText('플러그인 설정 프로필 생성')
    ).closest('li')!;
    expect(await within(card).findByText('Telegram · 봇')).toBeInTheDocument();
    expect(
      await within(card).findByText('필수 시크릿 1개 미입력'),
    ).toBeInTheDocument();

    await userEvent.click(
      within(card).getByRole('button', {
        name: 'Notification bot 시크릿 입력',
      }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: '플러그인 설정 프로필 수정 · Telegram / 봇',
    });
    // The card does not include input fields
    expect(within(card).queryByRole('textbox')).not.toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/봇 토큰/), 'secret');
    await userEvent.click(within(dialog).getByRole('button', { name: '저장' }));

    expect(
      await within(card).findByText('필수 시크릿 입력 완료'),
    ).toBeInTheDocument();
    expect(
      within(card).getByRole('button', { name: 'Notification bot 수정' }),
    ).toHaveTextContent('수정');
    expect(sent('PUT', '/api/profiles/p-9')[0]?.body).toMatchObject({
      name: 'Notification bot',
      values: { botToken: 'secret' },
    });
  });

  it('keeps deleted plugin profile visible and disables the button', async () => {
    await openWith(
      [
        chatEvent(1, {
          kind: 'profile-saved',
          profile: 'p-9',
          plugin: 'telegram',
          type: 'bot',
          name: 'Notification bot',
          created: false,
        }),
      ],
      { profiles: [] },
    );

    const card = (
      await within(log()).findByText('플러그인 설정 프로필 수정')
    ).closest('li')!;
    expect(await within(card).findByText('삭제됨')).toBeInTheDocument();
    expect(
      within(card).getByRole('button', { name: 'Notification bot 수정' }),
    ).toBeDisabled();
  });

  it('shows error and interruption in a notification line, failed turn in a conversation line', async () => {
    await openWith([
      chatEvent(1, {
        kind: 'error',
        error: { code: 'EXTERNAL', message: 'Could not start the agent' },
      }),
      chatEvent(2, { kind: 'human', action: 'interrupt' }),
      chatEvent(3, {
        kind: 'turn-end',
        ok: false,
        error: { code: 'EXTERNAL', message: 'Limit exceeded' },
      }),
    ]);

    expect(
      await within(log()).findByText('대화를 계속할 수 없습니다'),
    ).toBeInTheDocument();
    expect(
      within(log()).getByText('Could not start the agent'),
    ).toBeInTheDocument();
    expect(within(log()).getByText(/사용자 동작: 중단/)).toBeInTheDocument();
    expect(
      within(log()).queryByText('턴을 처리하는 중에 오류가 발생했습니다.'),
    ).not.toBeInTheDocument();
    expect(within(log()).getByText('Limit exceeded')).toBeInTheDocument();
  });

  it('appends chat-event from stream to the record', async () => {
    await openWith([chatEvent(1, { kind: 'user', text: '시작' })]);
    await within(log()).findByText('시작');

    act(() =>
      applyStreamEvent(client, {
        type: 'chat-event',
        chatId: 'c-1',
        event: chatEvent(2, {
          kind: 'text',
          text: 'Continuing the answer',
        }),
      }),
    );

    expect(
      await within(log()).findByText('Continuing the answer'),
    ).toBeInTheDocument();
  });

  it('shows conversation as missing when opened conversation is deleted elsewhere', async () => {
    let deleted = false;
    await openWith([], {
      handlers: {
        'GET /api/chats/c-1': () =>
          deleted ? apiError('NOT_FOUND', 'Missing chat', 404) : chat(),
      },
    });
    await screen.findByRole('heading', { level: 2, name: 'PR review setup' });

    deleted = true;
    act(() =>
      applyStreamEvent(client, { type: 'chat-deleted', chatId: 'c-1' }),
    );

    expect(
      await screen.findByRole('heading', { name: '대화를 찾을 수 없습니다' }),
    ).toBeInTheDocument();
  });
});

describe('workflow assistant: tool usage approval', () => {
  it('replaces the composer with the question card and restores the unsent draft after answering', async () => {
    setup({
      hash: '#/chats/c-1',
      chats: [chat({ status: 'running' })],
      handlers: {
        'POST /api/chats/c-1/approval': chat({
          status: 'running',
          updatedAt: '2026-12-11T00:00:05.000Z',
        }),
      },
    });
    const field = await screen.findByRole('textbox', { name: '메시지' });
    await userEvent.type(field, 'Check the tests too');
    act(() =>
      applyStreamEvent(client, {
        type: 'chat',
        chat: chat({
          status: 'approval',
          updatedAt: '2026-12-11T00:00:02.000Z',
          approval: {
            id: 'q3',
            tool: 'AskUserQuestion',
            questions: [
              {
                header: 'Model',
                question: 'Which model?',
                options: [],
                allowCustom: true,
              },
            ],
          },
        }),
      }),
    );
    const card = within(
      await screen.findByRole('region', { name: '에이전트 질문' }),
    );
    expect(
      screen.queryByRole('textbox', { name: '메시지' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: '보내기' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '중단' })).toBeEnabled();
    await userEvent.type(card.getByRole('textbox'), 'Use Sonnet');
    await userEvent.click(card.getByRole('button', { name: '답변 보내기' }));
    expect(await screen.findByRole('textbox', { name: '메시지' })).toHaveValue(
      'Check the tests too',
    );
    expect(sent('POST', '/api/chats/c-1/approval').map((r) => r.body)).toEqual([
      { id: 'q3', answers: [['Use Sonnet']] },
    ]);
    expect(sent('POST', '/api/chats/c-1/message')).toHaveLength(0);
  });

  it('AskUserQuestion sends a single or multiple selection and direct input without an allow button', async () => {
    const options = [
      { label: 'opus', description: 'Long task' },
      { label: 'sonnet', description: 'Short task' },
    ];
    const approval = {
      id: 'q',
      tool: 'AskUserQuestion',
      questions: [
        {
          header: '모델',
          question: 'Which model?',
          options,
          allowCustom: true,
        },
        {
          header: '대상',
          question: 'Which model should I compare?',
          options,
          multiSelect: true,
          allowCustom: true,
        },
        {
          header: '이름',
          question: 'What is the name?',
          options: [],
          allowCustom: true,
        },
      ],
    };
    setup({
      hash: '#/chats/c-1',
      chats: [chat({ status: 'approval', approval })],
      events: {
        'c-1': [chatEvent(1, { kind: 'approval-request', ...approval })],
      },
      handlers: {
        'POST /api/chats/c-1/approval': chat({
          status: 'running',
          updatedAt: '2026-12-11T00:00:05.000Z',
        }),
      },
    });
    const card = within(
      await screen.findByRole('region', { name: '에이전트 질문' }),
    );
    expect(screen.getAllByText('Which model?')).toHaveLength(1);
    expect(
      screen.queryByRole('textbox', { name: '메시지' }),
    ).not.toBeInTheDocument();
    expect(
      card.queryByRole('button', { name: '허용' }),
    ).not.toBeInTheDocument();
    const submit = card.getByRole('button', { name: '답변 보내기' });
    expect(submit).toBeDisabled();
    await userEvent.click(card.getByRole('radio', { name: 'opus' }));
    await userEvent.click(card.getByRole('radio', { name: 'sonnet' }));
    await userEvent.click(card.getByRole('checkbox', { name: 'opus' }));
    await userEvent.click(card.getByRole('checkbox', { name: 'sonnet' }));
    expect(submit).toBeDisabled();
    await userEvent.type(card.getAllByRole('textbox')[2]!, 'QA');
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    expect(sent('POST', '/api/chats/c-1/approval')[0]?.body).toEqual({
      id: 'q',
      answers: [['sonnet'], ['opus', 'sonnet'], ['QA']],
    });
    act(() =>
      applyStreamEvent(client, {
        type: 'chat-event',
        chatId: 'c-1',
        event: chatEvent(2, {
          kind: 'approval-answer',
          id: 'q',
          allow: true,
          answers: [['sonnet'], ['opus', 'sonnet'], ['QA']],
        }),
      }),
    );
    expect(await screen.findByText('opus, sonnet')).toBeInTheDocument();
    expect(screen.getByText('답변 완료')).toBeInTheDocument();
    expect(
      await screen.findByText('메시지 전송됨 · 에이전트 응답 대기 중'),
    ).toBeVisible();
  });
  it('waits for approval and presents an approval card for allow or deny', async () => {
    setup({
      hash: '#/chats/c-1',
      chats: [
        chat({
          status: 'approval',
          approval: { id: 'a1', tool: 'Bash', input: { command: 'ls' } },
        }),
      ],
      events: {
        'c-1': [
          chatEvent(1, {
            kind: 'approval-request',
            id: 'a1',
            tool: 'Bash',
            input: { command: 'ls' },
          }),
        ],
      },
      handlers: {
        'POST /api/chats/c-1/approval': chat({
          status: 'running',
          updatedAt: '2026-12-11T00:00:05.000Z',
        }),
      },
    });

    const card = await screen.findByRole('region', { name: '도구 사용 승인' });
    expect(within(card).getByText(/"command": "ls"/)).toBeInTheDocument();
    expect(box()).toBeEnabled();

    await userEvent.click(within(card).getByRole('button', { name: '허용' }));

    expect(sent('POST', '/api/chats/c-1/approval')[0]?.body).toEqual({
      id: 'a1',
      allow: true,
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: '도구 사용 승인' }),
      ).not.toBeInTheDocument(),
    );
  });
});

describe('assistant: deletes workflow', () => {
  it('keeps confirmation prompt and retains created workflow and plugin profile settings when closing conversation and navigating to new conversation', async () => {
    setup({
      hash: '#/chats/c-1',
      handlers: { 'DELETE /api/chats/c-1': noContent() },
    });
    await screen.findByRole('heading', { level: 2, name: 'PR review setup' });

    await userEvent.click(
      screen.getByRole('button', { name: 'PR review setup 대화 삭제' }),
    );
    const dialog = screen.getByRole('dialog', { name: '대화 삭제' });
    expect(dialog).toHaveTextContent(
      '이 대화에서 만든 워크플로와 플러그인 설정 프로필은 유지됩니다.',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: '삭제' }));

    await waitFor(() => expect(window.location.hash).toBe('#/chats'));
    expect(sent('DELETE', '/api/chats/c-1')).toHaveLength(1);
    expect(
      within(chatList()).queryByRole('link', { name: 'PR review setup' }),
    ).not.toBeInTheDocument();
    expect(client.getQueryData(queryKeys.chats.list)).toEqual([]);
  });

  it('keeps stream chat-deleted before response and redirects to new conversation', async () => {
    let answer: (response: Response) => void = () => {};
    setup({
      hash: '#/chats/c-1',
      handlers: {
        'DELETE /api/chats/c-1': () =>
          new Promise<Response>((resolve) => (answer = resolve)),
      },
    });
    await screen.findByRole('heading', { level: 2, name: 'PR review setup' });
    await userEvent.click(
      screen.getByRole('button', { name: 'PR review setup 대화 삭제' }),
    );
    await userEvent.click(
      within(screen.getByRole('dialog', { name: '대화 삭제' })).getByRole(
        'button',
        { name: '삭제' },
      ),
    );

    act(() =>
      applyStreamEvent(client, { type: 'chat-deleted', chatId: 'c-1' }),
    );
    expect(
      screen.getByRole('dialog', { name: '대화 삭제' }),
    ).toBeInTheDocument();
    answer(noContent());

    await waitFor(() => expect(window.location.hash).toBe('#/chats'));
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: '대화 삭제' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('keeps conversation from being deleted when in response or awaiting approval by showing reason', async () => {
    setup({ chats: [chat({ status: 'running' })] });

    await userEvent.click(
      await screen.findByRole('button', { name: 'PR review setup 대화 삭제' }),
    );

    const dialog = screen.getByRole('dialog', { name: '대화 삭제' });
    expect(dialog).toHaveTextContent(
      '응답 중이거나 승인 대기 중인 대화는 먼저 ‘중단’을 누른 뒤 삭제하세요.',
    );
    expect(within(dialog).getByRole('button', { name: '삭제' })).toBeDisabled();
  });

  it('returns reason when workflow engine rejects and keeps window open', async () => {
    setup({
      handlers: {
        'DELETE /api/chats/c-1': apiError(
          'CONFLICT',
          '응답 중인 대화는 지울 수 없습니다',
          409,
        ),
      },
    });

    await userEvent.click(
      await screen.findByRole('button', { name: 'PR review setup 대화 삭제' }),
    );
    const dialog = screen.getByRole('dialog', { name: '대화 삭제' });
    await userEvent.click(within(dialog).getByRole('button', { name: '삭제' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      '응답 중인 대화는 지울 수 없습니다',
    );
  });
});
