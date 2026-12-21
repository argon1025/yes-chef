import { describe, expect, it } from 'vitest';
import { createT } from '../i18n';
import { pluginList } from '../test/records';
import { agent, condition, definitionOf, edges } from './fixtures';
import { connectionChoices, nodeChoices } from './choices';
import { filterChoices } from '../ui/filter';

const t = createT('ko');
const groups = nodeChoices(pluginList(), t);
const names = (list: ReturnType<typeof nodeChoices>) =>
  list.map((group) => [group.label, group.items.map((item) => item.name)]);

it('keeps earlier steps out of normal connection choices', () => {
  const def = definitionOf({
    nodes: [
      agent('Make'),
      { id: 'choose', type: 'compose', question: 'Decide', name: 'Choose' },
      condition('check'),
      agent('Send'),
    ],
    edges: [
      ...edges('Make>choose', 'choose>check', 'check>Send:match'),
      { from: 'choose', to: 'Make', repeat: { session: 'new' } },
    ],
  });
  expect(
    connectionChoices(def, 'choose', t).map((item) => item.connectTo),
  ).toEqual(['check', 'Send']);
});
describe('nodeChoices', () => {
  it('lists built-ins before plugin groups', () => {
    expect(names(groups)).toEqual([
      ['기본', ['에이전트', '회차 검토', '결과 구성', '분기', '종료']],
      ['셰프의 도구', ['알림 보내기']],
      ['Telegram', ['메시지 전송']],
    ]);
  });

  it('holds the type of selected node and stores the name of the plugin node along with the current language name', () => {
    expect(
      groups.flatMap((group) => group.items.map((item) => item.choice)),
    ).toEqual([
      { type: 'agent' },
      { type: 'review' },
      { type: 'compose' },
      { type: 'switch' },
      { type: 'end' },
      { type: 'plugin', use: 'chef-core/notify', title: '알림 보내기' },
      { type: 'plugin', use: 'telegram/send-message', title: '메시지 전송' },
    ]);
  });

  it('adds a one-line description for each item', () => {
    expect(groups[0]?.items.map((item) => item.description)).toEqual([
      '에이전트가 프롬프트에 따라 작업을 실행합니다.',
      '결과를 확인하고 피드백을 보내거나 다음 단계로 넘어갑니다.',
      '이전 결과를 선택하거나 직접 입력해 다음 단계에 전달합니다.',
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
      ['기본', ['에이전트', '회차 검토', '결과 구성', '분기', '종료']],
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
    expect(names(filterChoices(groups, '일치 경로'))).toEqual([
      ['기본', ['분기']],
    ]);
  });

  it('shows all items when search term is empty, returns empty list if no matches found', () => {
    expect(filterChoices(groups, '  ')).toBe(groups);
    expect(filterChoices(groups, 'Missing node')).toEqual([]);
  });
});
