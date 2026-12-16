import { Preferences } from '../app/Preferences';
import { renderHook, waitFor } from '@testing-library/react';
import type {
  Diagnostic,
  Language,
  NodeType,
  TriggerOn,
} from '@yes-chef/core/api';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ApiRequestError, type TaskAction } from '../api/client';
import { queryKeys } from '../api/keys';
import { createQueryClient } from '../api/query-client';
import { TASK_REASONS, TASK_STATUSES } from '../test/statuses';
import { stubFetch } from '../test/fetch';
import { withClient } from '../test/query';
import { config } from '../test/records';
import { enDiagnostics, koDiagnostics } from './diagnostics';
import { ko, type TextKey } from './ko';
import { LANGUAGES, createT, errorText, useLanguage, useT } from './index';

describe('createT', () => {
  it.each(LANGUAGES)(
    'uses the same placeholders as the base dictionary for %s',
    (code) => {
      const t = createT(code);
      const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
      for (const key of Object.keys(ko) as TextKey[]) {
        expect(slots(t(key)), key).toEqual(slots(ko[key]));
      }
    },
  );

  it.each([
    ['ko', '실행 중', '진행 중', '확인 필요', '열린 작업', '작업 히스토리'],
    [
      'en',
      'Running',
      'Active',
      'Needs attention',
      'Open tasks',
      'Task history',
    ],
  ] as const)(
    'distinguishes task state, aggregation, and list name in %s',
    (language, running, active, attention, open, history) => {
      const t = createT(language);
      expect(t('status.running')).toBe(running);
      expect(t('screen.dashboard.active')).toBe(active);
      expect(t('screen.dashboard.attention')).toBe(attention);
      expect(t('tasks.running')).toBe(open);
      expect(t('tasks.history')).toBe(history);
    },
  );

  it('returns the phrase in the language itself', () => {
    expect(createT('ko')('nav.workflows')).toBe('워크플로');
    expect(createT('en')('nav.workflows')).toBe('Workflows');
  });

  it('fills the {name} placeholder with the provided value', () => {
    expect(createT('ko')('update.available', { version: '0.2.0' })).toBe(
      '새 버전 0.2.0',
    );
  });

  it('leaves unpassed placeholders unchanged', () => {
    expect(createT('en')('update.available')).toBe('New version {version}');
  });

  it('returns the same function for the same language', () => {
    expect(createT('ko')).toBe(createT('ko'));
  });

  it.each(LANGUAGES)('includes the shared UI vocabulary for %s', (language) => {
    const t = createT(language);
    const nodeTypes: NodeType[] = ['agent', 'condition', 'plugin'];
    // The screen shows triggers triggered by start mode (`on`), and only lists with direct triggers are shown
    // separately in list selection.
    const triggerTypes: (TriggerOn | 'list')[] = [
      'manual',
      'list',
      'cli',
      'cron',
    ];
    const actions: TaskAction[] = [
      'proceed',
      'rerun',
      'close',
      'resume',
      'interrupt',
    ];
    const statuses = TASK_STATUSES.map((status) => t(`status.${status}`));
    const reasons = TASK_REASONS.map((reason) => t(`reason.${reason}`));
    const texts = [
      ...statuses,
      ...reasons,
      ...nodeTypes.map((type) => t(`nodeType.${type}`)),
      ...triggerTypes.map((type) => t(`triggerType.${type}`)),
      ...actions.map((action) => t(`action.${action}`)),
    ];

    for (const text of texts) {
      expect(text).not.toMatch(/^[a-zA-Z]+\.[a-z-]+$/);
    }
    expect(new Set(statuses).size).toBe(TASK_STATUSES.length);
    expect(new Set(reasons).size).toBe(TASK_REASONS.length);
  });
});

describe('diagnostics', () => {
  const ko = createT('ko');
  const en = createT('en');

  it('uses the same parameters for both locales', () => {
    const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const code of Object.keys(
      enDiagnostics,
    ) as (keyof typeof enDiagnostics)[]) {
      expect(slots(koDiagnostics[code]), code).toEqual(
        slots(enDiagnostics[code]),
      );
    }
  });

  it('uses codes independently of wording and field locations', () => {
    const cycle = {
      code: 'cycle',
      message: 'Workflows cannot contain cycles.',
    };
    expect(ko(cycle)).toBe('워크플로에 순환 연결을 만들 수 없습니다.');
    expect(en(cycle)).toBe('The workflow cannot contain a cycle.');
    const issue = {
      code: 'select-model',
      message: 'triggers[1].from.agent.model: Select a model.',
    };
    expect(ko(issue)).toBe('모델을 선택하세요.');
    expect(en(issue)).toBe('Select a model.');
    const plugin = {
      code: 'shape',
      path: ['inputs', 'model'],
      message: 'Invalid input.',
    };
    expect(ko(plugin)).toContain(plugin.message);
  });

  it.each([
    'brand-new',
    'toString',
    'constructor',
    '__proto__',
    'OUTPUT_SCHEMA',
  ])(
    'keeps the original message for unknown codes and incomplete parameters (%s)',
    (code) => {
      const diagnostic = { code, message: 'Original {message}.' };
      expect(ko(diagnostic)).toBe(diagnostic.message);
      expect(en(diagnostic)).toBe(diagnostic.message);
    },
  );

  it.each([
    [
      'ko',
      '요청에 실패했습니다.',
      '“릴리스 채널” 프로필에서 필수 항목을 입력하세요.',
    ],
    [
      'en',
      'The request failed.',
      'Complete the required fields in the “릴리스 채널” profile.',
    ],
  ] as const)(
    'shows provider reasons only when present and keeps internal keys out of %s',
    (locale, summary, instruction) => {
      const t = createT(locale);
      const turn = (detail: string) =>
        t({ code: 'TURN_FAILED', message: 'Failed.', params: { detail } });
      expect(turn('Service unavailable')).toBe(
        summary + ' (Service unavailable)',
      );
      expect(turn('   ')).toBe(summary);
      expect(turn('Invalid {reason}')).toBe(summary + ' (Invalid {reason})');
      expect(
        t({
          code: 'PROFILE_SECRET_MISSING',
          message: 'Missing secrets for profile_1: token, password',
          params: {
            id: 'profile_1',
            name: '릴리스 채널',
            keys: ['token', 'password'],
          },
        }),
      ).toBe(instruction);
    },
  );

  it('shows run names and localized field constraints instead of IDs and raw JSON pointers', () => {
    const error: Diagnostic = {
      code: 'OUTPUT_SCHEMA',
      message: '/canShip must be boolean',
      params: {
        node: 'review',
        nodeName: '배포 점검',
        detail: [
          {
            code: 'value-type',
            message: '/canShip must be boolean',
            params: { path: ['canShip'], types: ['boolean'] },
          },
        ],
      },
    };
    expect(ko(error)).toBe(
      '‘배포 점검’ 노드의 결과가 정의된 스키마와 일치하지 않습니다. (canShip 값은 참 또는 거짓이어야 합니다.)',
    );
    expect(en(error)).toBe(
      'The result of “배포 점검” does not match its output schema. (canShip must be true or false.)',
    );
  });

  it('distinguishes the root, literal keys, array indices, and alternative types across nested failures', () => {
    const error: Diagnostic = {
      code: 'INPUT_SCHEMA',
      message: 'Bad input.',
      params: {
        detail: [
          {
            code: 'value-type',
            message: 'Bad input.',
            params: {
              path: ['items', 1, 'is.ready'],
              types: ['integer', 'string'],
            },
          },
          {
            code: 'value-min-length',
            message: 'Bad input.',
            params: { path: ['0'], limit: 2 },
          },
          {
            code: 'value-required',
            message: 'Missing field.',
            params: { path: ['summary'] },
          },
          {
            code: 'value-type',
            message: 'Invalid type.',
            params: { path: [], types: ['object'] },
          },
        ],
      },
    };
    expect(ko(error)).toContain(
      'items[1]["is.ready"] 값은 정수 또는 문자열이어야 합니다. ["0"]에 2자 이상 입력하세요.',
    );
    expect(en(error)).toContain(
      'summary is required. The root must be an object.',
    );
  });

  it('renders nested failures without interpreting interpolated text', () => {
    const cause = {
      code: 'REF_NOT_RUN',
      message: 'Not run.',
      params: { node: '{message}', ref: 'a.x' },
    };
    const detail = {
      code: 'INPUT_BINDING',
      message: 'Input error.',
      params: { field: '{cause}', cause },
    };
    const error = {
      code: 'ITEMS_INPUT',
      message: 'Two failures.',
      params: { failures: [detail, { code: 'EXTERNAL', message: '{field}' }] },
    };
    expect(ko(error)).toBe(
      '입력 “{cause}”에 문제가 있습니다. “{message}” 노드가 실행되지 않아 “a.x” 값을 읽을 수 없습니다.\n{field}',
    );
    expect(en(error)).toBe('Two failures.');
  });
});

describe('errorText', () => {
  const conflict = new ApiRequestError({
    code: 'CONFLICT',
    reason: 'RUN_NOT_ACTIVE',
    params: { run: 'run-1' },
    message: 'Node run run-1 is no longer active.',
    status: 409,
  });

  it('uses the precise reason and parameters from the workflow engine', () => {
    expect(errorText(createT('ko'), conflict)).toBe(
      '노드 실행이 이미 종료됐습니다. run-1',
    );
  });

  it('returns the precise English diagnostic without replacing it by a generic status', () => {
    expect(errorText(createT('en'), conflict)).toBe(
      'Node run run-1 is no longer active.',
    );
  });

  it('keeps connection failure if no reach to workflow engine', () => {
    const unavailable = new ApiRequestError({
      code: 'UNAVAILABLE',
      reason: 'UNAVAILABLE',
      message: 'x',
      status: 0,
    });

    expect(errorText(createT('ko'), unavailable)).toBe(
      '워크플로 엔진에 연결하지 못했습니다.',
    );
  });

  it('keeps unknown issue if not request error', () => {
    expect(errorText(createT('en'), new Error('boom'))).toBe(
      'An unexpected error occurred.',
    );
  });
});

describe('useT', () => {
  it('keeps Korean as default language', () => {
    const { result } = renderHook(() => useT());

    expect(result.current('nav.settings')).toBe('설정');
  });
});

describe('I18nProvider', () => {
  function setup(language?: Language) {
    const client = createQueryClient();
    if (language) client.setQueryData(queryKeys.config, config({ language }));
    const Query = withClient(client);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Query>
        <Preferences>{children}</Preferences>
      </Query>
    );
    return { client, wrapper };
  }

  it('follows app setting language', () => {
    const { wrapper } = setup('en');

    const { result } = renderHook(() => useT(), { wrapper });

    expect(result.current('nav.settings')).toBe('Settings');
  });

  it('keeps Korean until setting received', () => {
    stubFetch();
    const { wrapper } = setup();

    const { result } = renderHook(() => useLanguage(), { wrapper });

    expect(result.current).toBe('ko');
  });

  it('updates language and document lang on setting change', async () => {
    const { client, wrapper } = setup('ko');
    const { result } = renderHook(() => useT(), { wrapper });
    expect(document.documentElement.lang).toBe('ko');

    client.setQueryData(queryKeys.config, config({ language: 'en' }));

    await waitFor(() =>
      expect(result.current('nav.settings')).toBe('Settings'),
    );
    expect(document.documentElement.lang).toBe('en');
  });
});
