import type {
  AgentInfo,
  AppConfig,
  TaskDetail,
  TaskEvent,
  TaskRecord,
  UpdateInfo,
  WorkflowSummary,
} from '@yes-chef/core/api';

/** Build a task with optional field overrides. */
export function task(patch: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    workflow: 'pr-review',
    title: 'PR 123',
    trigger: { id: 'manual', on: 'manual' },
    input: 'PR 123',
    status: 'running',
    current: null,
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
    ...patch,
  };
}

export function taskDetail(patch: Partial<TaskRecord> = {}): TaskDetail {
  return { task: task(patch), results: {}, runs: [] };
}

/** One message record sent by the user. */
export function userEvent(seq: number): TaskEvent {
  return {
    seq,
    at: '2026-12-11T00:00:00.000Z',
    kind: 'user',
    text: `Event ${seq}`,
  };
}

export function config(patch: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 4720,
    language: 'ko',
    theme: 'dark',
    workflowGroups: [],
    workflowOrder: [],
    maxConcurrentAgents: 3,
    ...patch,
  };
}

export function workflowSummary(
  patch: Partial<WorkflowSummary> = {},
): WorkflowSummary {
  return {
    id: 'pr-review',
    name: 'PR review',
    triggers: [{ id: 'manual', on: 'manual' }],
    counts: { active: 0, attention: 0, finished: 0 },
    ...patch,
  };
}

/** Agent information from the Claude adapter. */
export function agentInfo(patch: Partial<AgentInfo> = {}): AgentInfo {
  return {
    id: 'claude',
    name: 'Claude',
    supports: { compact: true, stopHook: true },
    status: 'available',
    models: [
      { id: 'sonnet', label: 'Sonnet' },
      { id: 'opus', label: 'Opus' },
    ],
    permissionModes: [{ id: 'auto', label: 'Auto', default: true }],
    ...patch,
  };
}

/** Result of update check when no new version is available. */
export function updateInfo(patch: Partial<UpdateInfo> = {}): UpdateInfo {
  return {
    current: '0.1.0',
    latest: '0.1.0',
    available: false,
    url: null,
    checkedAt: '2026-12-11T00:00:00.000Z',
    ...patch,
  };
}

// Used by the task conversation (screens/task).
type CurrentRun = import('@yes-chef/core/api').CurrentRun;
type TaskEventBody = import('@yes-chef/core/api').TaskEventBody;

/** Current run for a task paused at an agent node. */
export function agentRun(patch: Partial<CurrentRun> = {}): CurrentRun {
  return {
    run: 'r1',
    node: 'n1',
    nodeName: 'Review',
    type: 'agent',
    agent: 'claude',
    startedAt: '2026-12-11T00:00:00.000Z',
    ...patch,
  };
}

export function pollingRun(patch: Partial<CurrentRun> = {}): CurrentRun {
  return {
    run: 'r1',
    node: 'n1',
    nodeName: 'Wait',
    type: 'plugin',
    use: 'example/poll',
    state: { job: 'sample' },
    startedAt: '2026-12-11T00:00:00.000Z',
    ...patch,
  };
}

/** Build an event with optional run and node IDs. Use the sequence number as the seconds field. */
export function taskEvent(
  seq: number,
  body: TaskEventBody,
  envelope: { run?: string; node?: string; session?: string } = {},
): TaskEvent {
  return {
    seq,
    at: new Date(Date.UTC(2026, 11, 11, 0, 0, seq)).toISOString(),
    ...envelope,
    ...body,
  } as TaskEvent;
}

// Used by the workflow editor (screens/workflow-editor).
type WorkflowDetail = import('@yes-chef/core/api').WorkflowDetail;
type WorkflowDefinition = import('@yes-chef/core/api').WorkflowDefinition;
type TriggerDefinition = import('@yes-chef/core/api').TriggerDefinition;

/** One workflow definition with one agent node and one direct trigger. Only updates the passed items. */
export function workflowDefinition(
  patch: Partial<WorkflowDefinition> = {},
): WorkflowDefinition {
  return {
    version: 1,
    ui: { icon: { name: 'workflow', color: 'grey' } },
    name: 'PR review',
    triggers: [{ id: 'manual', on: 'manual' }],
    start: 'n1',
    nodes: [
      {
        id: 'n1',
        type: 'agent',
        name: 'Review',
        agent: 'claude',
        model: 'sonnet',
        prompt: 'Review the PR',
      },
    ],
    edges: [],
    ...patch,
  };
}

/** Detailed workflow information with no issues. Only updates the passed items. */
export function workflowDetail(
  patch: Partial<WorkflowDetail> = {},
): WorkflowDetail {
  return {
    id: 'pr-review',
    definition: workflowDefinition(),
    errors: [],
    warnings: [],
    ...patch,
  };
}

/**
 * Triggers that fetch a new Telegram message and select one to execute. The
 * text of the selected message (`item.text`) is passed as input to the
 * workflow. Only the passed item is updated.
 */
export function listTrigger(
  patch: Partial<TriggerDefinition> = {},
): TriggerDefinition {
  return {
    id: 't4',
    name: '새 메시지',
    on: 'list',
    from: {
      use: 'telegram/new-messages',
      profile: 'p-1',
      params: { chatId: '1234' },
    },
    input: 'item.text',
    ...patch,
  };
}

// Used by the workflow detail screen (screens/workflow-detail).
type ListState = import('@yes-chef/core/api').ListState;

/**
 * Review → Is it mine? → Fix → Report. Skip Fix when the condition is false.
 */
export function reviewDefinition(
  patch: Partial<WorkflowDefinition> = {},
): WorkflowDefinition {
  return workflowDefinition({
    nodes: [
      {
        id: 'n1',
        type: 'agent',
        name: 'Review',
        agent: 'claude',
        model: 'sonnet',
        prompt: 'Review the PR',
      },
      {
        id: 'n2',
        type: 'switch',
        name: 'Is it mine',
        left: 'n1.mine',
        cases: [{ id: 'match', op: 'eq', value: true }],
      },
      {
        id: 'n3',
        type: 'agent',
        name: 'Fix',
        agent: 'claude',
        model: 'sonnet',
        prompt: 'Fix it',
      },
      {
        id: 'n4',
        type: 'plugin',
        name: 'Report',
        use: 'telegram/send-message',
        profile: 'p-1',
        inputs: { chatId: { value: '1234' }, text: 'n1' },
      },
    ],
    edges: [
      { from: 'n1', to: 'n2' },
      { from: 'n2', to: 'n3', when: 'match' },
      { from: 'n2', to: 'n4', when: 'default' },
      { from: 'n3', to: 'n4' },
    ],
    ...patch,
  });
}

/** List of triggers that have not been fetched before. Only the passed item is updated. */
export function listState(patch: Partial<ListState> = {}): ListState {
  return {
    status: 'idle',
    items: [],
    fetchedAt: null,
    taken: [],
    ...patch,
  };
}

// Plugins and plugin profiles (src/plugins, used by the editor and settings screen).
type PluginInfo = import('@yes-chef/core/api').PluginInfo;
type ProfileInfo = import('@yes-chef/core/api').ProfileInfo;

/**
 * Mock the built-in `chef-core/notify` node. The server localizes names and
 * descriptions for `GET /api/plugins`. These fixtures use Korean.
 */
export function corePlugin(patch: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: 'chef-core',
    name: '셰프의 도구',
    description: 'yes-chef에서 제공하는 기본 도구 모음',
    version: '0.1.0',
    builtin: true,
    icon: true,
    profiles: [],
    nodes: [
      {
        use: 'chef-core/notify',
        name: 'notify',
        title: '알림 보내기',
        description: 'OS 알림과 화면 안 알림을 보냅니다',
        icon: false,
        input: {
          type: 'object',
          properties: {
            title: { type: 'string', title: '제목' },
            body: { type: 'string', title: '내용' },
          },
          required: ['title'],
        },
      },
    ],
    sources: [],
    ...patch,
  };
}

/**
 * Plugin that handles plugin profile settings. Provides a bot plugin profile type (`bot`), a message sending node
 * (`send-message`), and a new messages data source (`new-messages`). Only updates the passed properties.
 */
export function telegramPlugin(patch: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: 'telegram',
    name: 'Telegram',
    description: '텔레그램 봇으로 메시지를 보내고 받습니다',
    version: '1.0.0',
    author: 'yes-chef',
    license: 'MIT',
    builtin: false,
    icon: true,
    profiles: [
      {
        name: 'bot',
        title: '봇',
        description: 'BotFather에게 받은 봇의 설정',
        schema: {
          type: 'object',
          properties: {
            botToken: { type: 'string', format: 'password', title: '봇 토큰' },
            apiUrl: {
              type: 'string',
              title: 'API 주소',
              description: '자체 Bot API 서버를 쓸 때만 바꿉니다',
              default: 'https://api.telegram.org',
            },
          },
          required: ['botToken'],
        },
      },
    ],
    nodes: [
      {
        use: 'telegram/send-message',
        name: 'send-message',
        title: '메시지 전송',
        description: '채팅방에 텍스트를 보냅니다',
        icon: true,
        profile: 'bot',
        input: {
          type: 'object',
          properties: {
            chatId: { type: 'string', title: '채팅방 ID' },
            text: { type: 'string', title: '텍스트' },
          },
          required: ['chatId', 'text'],
        },
        output: {
          type: 'object',
          properties: { messageId: { type: 'number' } },
        },
      },
    ],
    sources: [
      {
        use: 'telegram/new-messages',
        name: 'new-messages',
        title: '새 메시지',
        description: '봇이 받은 메시지를 가져옵니다',
        icon: false,
        profile: 'bot',
        params: {
          type: 'object',
          properties: { chatId: { type: 'string', title: '채팅방 ID' } },
          required: ['chatId'],
        },
        output: {
          type: 'object',
          properties: { text: { type: 'string' }, from: { type: 'string' } },
        },
      },
    ],
    ...patch,
  };
}

/** A plugin that failed to load has only metadata and a failure reason. */
export function brokenPlugin(patch: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: 'jira',
    name: 'Jira',
    version: '0.3.0',
    builtin: false,
    icon: false,
    error: {
      code: 'PLUGIN_LOAD_FAILED',
      message: 'Could not read index.js: Unexpected token',
    },
    profiles: [],
    nodes: [],
    sources: [],
    ...patch,
  };
}

/** Match `GET /api/plugins` by listing built-in plugins first and sorting the others by ID. */
export function pluginList(): PluginInfo[] {
  return [corePlugin(), brokenPlugin(), telegramPlugin()];
}

/**
 * Telegram bot plugin profile. Contains the bot token (secret). Only updates
 * the provided fields.
 */
export function profileInfo(patch: Partial<ProfileInfo> = {}): ProfileInfo {
  return {
    id: 'p-1',
    plugin: 'telegram',
    type: 'bot',
    name: 'Personal bot',
    values: { apiUrl: 'https://api.telegram.org' },
    secrets: ['botToken'],
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
    ...patch,
  };
}

/**
 * Two Telegram bot plugin profiles (p-1, p-2) and one unread plugin (Jira) configuration profile (p-3), created
 * in order.
 */
export function profileList(): ProfileInfo[] {
  return [
    profileInfo(),
    profileInfo({ id: 'p-2', name: 'Team bot' }),
    profileInfo({
      id: 'p-3',
      plugin: 'jira',
      type: 'server',
      name: 'Work Jira',
      values: { url: 'https://jira.example.com' },
      secrets: ['token'],
    }),
  ];
}

// Used by workflow assistant (screens/chats).
type ChatRecord = import('@yes-chef/core/api').ChatRecord;
type ChatEvent = import('@yes-chef/core/api').ChatEvent;
type ChatEventBody = import('@yes-chef/core/api').ChatEventBody;

/** Pending assistant conversation created with Claude's Sonnet model (c-1). Only updates provided fields. */
export function chat(patch: Partial<ChatRecord> = {}): ChatRecord {
  return {
    id: 'c-1',
    title: 'PR review setup',
    agent: 'claude',
    model: 'sonnet',
    status: 'idle',
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
    ...patch,
  };
}

/** One entry from assistant conversation history. Timestamp is in seq seconds. */
export function chatEvent(
  seq: number,
  body: ChatEventBody,
  envelope: { session?: string } = {},
): ChatEvent {
  return {
    seq,
    at: new Date(Date.UTC(2026, 11, 11, 0, 0, seq)).toISOString(),
    ...envelope,
    ...body,
  } as ChatEvent;
}
