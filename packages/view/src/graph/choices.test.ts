import { describe, expect, it } from 'vitest';
import { createT } from '../i18n';
import { pluginList } from '../test/records';
import { nodeChoices } from './choices';
import { filterChoices } from '../ui/filter';

const t = createT('ko');
const groups = nodeChoices(pluginList(), t);
const names = (list: ReturnType<typeof nodeChoices>) =>
  list.map((group) => [group.label, group.items.map((item) => item.name)]);

describe('nodeChoices', () => {
  it('lists built-ins before plugin groups', () => {
    expect(names(groups)).toEqual([
      ['기본', ['에이전트', '조건', '사용자 입력', '다중 분기', '종료']],
      ['셰프의 도구', ['알림 보내기']],
      ['Telegram', ['메시지 전송']],
    ]);
  });

  it('holds the type of selected node and stores the name of the plugin node along with the current language name', () => {
    expect(
      groups.flatMap((group) => group.items.map((item) => item.choice)),
    ).toEqual([
      { type: 'agent' },
      { type: 'condition' },
      { type: 'user-input' },
      { type: 'switch' },
      { type: 'end' },
      { type: 'plugin', use: 'chef-core/notify', title: '알림 보내기' },
      { type: 'plugin', use: 'telegram/send-message', title: '메시지 전송' },
    ]);
  });

  it('adds a one-line description for each item', () => {
    expect(groups[0]?.items.map((item) => item.description)).toEqual([
      '에이전트가 프롬프트에 따라 작업을 실행합니다.',
      '값을 비교해 결과에 따라 참 또는 거짓 분기로 진행합니다.',
      '사용자가 직접 입력하거나 선택지 하나를 고를 때까지 기다립니다.',
      '값이 일치하는 경로 하나를 따라갑니다. 일치하는 값이 없으면 기본 경로로 진행합니다.',
      '작업을 정상 종료하거나 실패로 마칩니다. 메모를 남길 수 있습니다.',
    ]);
    expect(groups[2]?.items[0]?.description).toBe('채팅방에 텍스트를 보냅니다');
  });

  it('searches for plugin name, ID, and node name together', () => {
    expect(names(filterChoices(groups, '셰프 알림'))).toEqual([
      ['셰프의 도구', ['알림 보내기']],
    ]);
    expect(names(filterChoices(groups, 'chef-core'))).toEqual([
      ['셰프의 도구', ['알림 보내기']],
    ]);
    expect(names(filterChoices(groups, 'telegram/send'))).toEqual([
      ['Telegram', ['메시지 전송']],
    ]);
  });

  it('keeps only the default bundle if no plugin is received or if the node does not exist', () => {
    expect(names(nodeChoices([], t))).toEqual([
      ['기본', ['에이전트', '조건', '사용자 입력', '다중 분기', '종료']],
    ]);
  });
});

describe('filterChoices', () => {
  it('searches case-insensitively by name and description, removes bundles with no remaining items', () => {
    expect(names(filterChoices(groups, '메시지'))).toEqual([
      ['Telegram', ['메시지 전송']],
    ]);
    expect(names(filterChoices(groups, 'OS 알림'))).toEqual([
      ['셰프의 도구', ['알림 보내기']],
    ]);
    // Plugin text is selected and sent by the workflow engine based on the configured language, so it follows the
    // default bundle based on the screen language
    expect(
      names(filterChoices(nodeChoices(pluginList(), createT('en')), 'PROMPT')),
    ).toEqual([['Basic', ['Agent']]]);
  });

  it('retains only items that contain all the specified words', () => {
    expect(names(filterChoices(groups, '참 비교'))).toEqual([
      ['기본', ['조건']],
    ]);
  });

  it('shows all items when search term is empty, returns empty list if no matches found', () => {
    expect(filterChoices(groups, '  ')).toBe(groups);
    expect(filterChoices(groups, 'Missing node')).toEqual([]);
  });
});
