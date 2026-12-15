import { Preferences } from '../app/Preferences';
import { renderHook, waitFor } from '@testing-library/react';
import type { Language, NodeType, TriggerOn } from '@yes-chef/core/api';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ApiRequestError, type TaskAction } from '../api/client';
import { queryKeys } from '../api/keys';
import { createQueryClient } from '../api/query-client';
import { TASK_REASONS, TASK_STATUSES } from '../test/statuses';
import { stubFetch } from '../test/fetch';
import { withClient } from '../test/query';
import { config } from '../test/records';
import { ko, type TextKey } from './ko';
import {
  LANGUAGES,
  createT,
  errorText,
  issueText,
  useLanguage,
  useT,
} from './index';

describe('createT', () => {
  it.each(LANGUAGES)(
    'uses the same placeholders as the base dictionary for %s',
    (code) => {
      const t = createT(code);
      const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
      for (const key of Object.keys(ko) as TextKey[]) {
        // Korean forwards the engine message. English uses the message for the error or issue code.
        if (
          ko[key] === '{message}' &&
          (key.startsWith('error.') || key.startsWith('issue.'))
        )
          continue;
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

describe('issueText', () => {
  const cycle = { code: 'cycle', message: '순환 연결은 쓸 수 없습니다.' };

  it('uses the original description from the workflow engine', () => {
    expect(issueText(createT('ko'), cycle)).toBe(cycle.message);
  });

  it('translates selection errors for list agent and session to the field', () => {
    const issue = {
      code: 'shape',
      trigger: 'daily',
      path: ['from', 'agent', 'model'],
      message: 'triggers[1].from.agent.model: 모델을 선택하세요.',
    };
    expect(issueText(createT('ko'), issue)).toBe('모델을 선택하세요.');
    expect(issueText(createT('en'), issue)).toBe('Select a model.');
    expect(
      issueText(createT('ko'), {
        code: 'shape',
        node: 'n1',
        path: ['session', 'from'],
        message: 'nodes[0].session.from: 세션을 재사용할 노드를 선택하세요.',
      }),
    ).toBe('세션을 재사용할 노드를 선택하세요.');
    const custom = {
      code: 'shape',
      node: 'p1',
      path: ['inputs', 'model'],
      message: '플러그인 입력 형식 오류',
    };
    expect(issueText(createT('ko'), custom)).toBe(custom.message);
  });

  it('uses a code-selected phrase in English', () => {
    expect(issueText(createT('en'), cycle)).toBe(
      'The workflow cannot contain a cycle.',
    );
  });

  it('returns English code from workflow engine', () => {
    // This code handles validation and trigger type checks in packages/core/src/workflow. Additional code is
    // appended here along with the two dictionaries.
    const codes = [
      'condition-branch-missing',
      'cron',
      'cron-input',
      'cycle',
      'duplicate-id',
      'edge-count',
      'edge-unknown-node',
      'edge-when',
      'fixed-items',
      'no-trigger',
      'plugin-input-missing',
      'plugin-input-unknown',
      'profile-mismatch',
      'profile-missing',
      'profile-secret-missing',
      'profile-unused',
      'ref-maybe-missing',
      'ref-never-before',
      'ref-no-result',
      'ref-syntax',
      'ref-unknown-builtin',
      'ref-unknown-node',
      'ref-unknown-property',
      'reserved-id',
      'session-from',
      'shape',
      'start-missing',
      'template-not-text',
      'trigger-fields',
      'trigger-input-missing',
      'trigger-input-ref',
      'trigger-input-unknown',
      'trigger-params',
      'unknown-agent',
      'unknown-plugin',
      'unreachable',
    ];
    const t = createT('en');

    const untranslated = codes.filter(
      (code) =>
        issueText(t, { code, message: '한국어 설명' }) === '한국어 설명',
    );

    expect(untranslated).toEqual([]);
  });

  it('keeps original description from workflow engine', () => {
    const issue = { code: 'brand-new', message: '새로 생긴 문제입니다.' };

    expect(issueText(createT('en'), issue)).toBe('새로 생긴 문제입니다.');
  });
});

describe('errorText', () => {
  const conflict = new ApiRequestError({
    code: 'CONFLICT',
    message: '이미 진행한 작업입니다.',
    status: 409,
  });

  it('keeps custom language from workflow engine', () => {
    expect(errorText(createT('ko'), conflict)).toBe('이미 진행한 작업입니다.');
  });

  it('returns code-selected phrase in English', () => {
    expect(errorText(createT('en'), conflict)).toBe(
      'The current state does not allow this action.',
    );
  });

  it('keeps connection failure if no reach to workflow engine', () => {
    const unavailable = new ApiRequestError({
      code: 'UNAVAILABLE',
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
