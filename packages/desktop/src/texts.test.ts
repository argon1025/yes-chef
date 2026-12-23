import { describe, expect, it } from 'vitest';
import { languageFromConfig, notificationText, textsFor } from './texts.js';

describe('textsFor', () => {
  it('selects between Korean and English menu text based on language setting', () => {
    expect(textsFor('ko').close.quit).toBe('종료');
    expect(textsFor('en').close.quit).toBe('Quit');
    expect(textsFor('ko').menu.edit).toBe('편집');
    expect(textsFor('en').menu.edit).toBe('Edit');
  });

  it('shares the same menu item between both language menus', () => {
    expect(Object.keys(textsFor('en').menu).sort()).toEqual(
      Object.keys(textsFor('ko').menu).sort(),
    );
  });

  it('includes the number of tasks to pause in the exit confirmation, using singular in English for one', () => {
    expect(textsFor('ko').close.message(3)).toContain('작업 3개가 일시정지');
    expect(textsFor('en').close.message(1)).toBe(
      '1 task in progress will be paused.',
    );
    expect(textsFor('en').close.message(2)).toBe(
      '2 tasks in progress will be paused.',
    );
  });

  it('explains that the session can be resumed and continued after restart', () => {
    expect(textsFor('ko').close.detail).toContain('작업 재개');
    expect(textsFor('en').close.detail).toContain('Resume task');
  });
});

describe('languageFromConfig', () => {
  it('if the config language is en, it is English', () => {
    expect(languageFromConfig('{"language":"en"}')).toBe('en');
  });

  it('defaults to Korean if file is missing, unreadable, or unknown language', () => {
    expect(languageFromConfig(null)).toBe('ko');
    expect(languageFromConfig('{')).toBe('ko');
    expect(languageFromConfig('null')).toBe('ko');
    expect(languageFromConfig('{"language":"xx"}')).toBe('ko');
  });
});

describe('notificationText', () => {
  it('displays a localized version notice without a download URL', () => {
    const update = { kind: 'update', version: '1.2.3' } as const;
    expect(notificationText('en', update)).toEqual({
      title: 'Yes Chef',
      body: 'Version 1.2.3 is available.',
    });
    expect(notificationText('ko', update).body).toBe(
      '새 버전 1.2.3을 사용할 수 있습니다.',
    );
  });

  const task = {
    task: 'PR 4',
    workflow: 'review',
    workflowName: 'PR',
    taskId: 't1',
    node: 'Check',
  };
  it('formats at delivery time and keeps diagnostic details in the app', () => {
    const notice = {
      ...task,
      kind: 'error' as const,
      error: { code: 'PLUGIN_ERROR', message: 'Private detail' },
    };
    expect(notificationText('ko', notice)).toEqual({
      title: 'PR 4',
      body: 'Check · 오류로 멈췄습니다. 앱에서 원인을 확인하세요.',
    });
    expect(notificationText('en', notice)).toEqual({
      title: 'PR 4',
      body: 'Check · Stopped with an error. Open the app for details.',
    });
  });
  it('distinguishes similarly named workflows and assistant messages', () => {
    expect(
      notificationText('en', {
        ...task,
        task: 'PRD',
        kind: 'approval',
        tool: 'Read',
      }),
    ).toEqual({
      title: '[PR] PRD',
      body: 'Check · Waiting for approval to use Read.',
    });
    expect(
      notificationText('ko', { kind: 'done', chatId: 'c1', chat: 'Demo' }),
    ).toEqual({
      title: 'Demo',
      body: '워크플로 어시스턴트 · 답변을 마쳤습니다.',
    });
  });
  it('preserves text supplied by a notification node', () => {
    const content = { title: 'Plugin {title}', body: 'Original {node}' };
    expect(
      notificationText('ko', { kind: 'node', workflow: 'demo', ...content }),
    ).toEqual(content);
  });
});
