import { indexPlugins } from '../plugins/model';
import { render, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { pluginList } from '../test/records';
import { NodePicker } from './NodePicker';

function open(props: Partial<Parameters<typeof NodePicker>[0]> = {}) {
  const onPick = vi.fn();
  const onClose = vi.fn();
  render(
    <NodePicker
      plugins={indexPlugins(pluginList())}
      onPick={onPick}
      onClose={onClose}
      {...props}
    />,
  );
  return { onPick, onClose };
}

const search = () => screen.getByRole('combobox', { name: '노드 검색' });
const activeOption = () => {
  const id = search().getAttribute('aria-activedescendant');
  return id === null ? null : document.getElementById(id);
};
/** Group name and the item name within the group */
const groups = () =>
  within(screen.getByRole('listbox', { name: '노드 종류' }))
    .getAllByRole('group')
    .map((group) => [
      group.getAttribute('aria-labelledby') &&
        document.getElementById(group.getAttribute('aria-labelledby')!)
          ?.textContent,
      within(group)
        .getAllByRole('option')
        .map((option) => option.querySelector('.yc-picker-name')?.textContent),
    ]);

describe('NodePicker', () => {
  it('focuses search input and displays nodes grouped by plugin after the default node', async () => {
    open();

    expect(
      screen.getByRole('dialog', { name: '노드 추가' }),
    ).toBeInTheDocument();
    expect(search()).toHaveFocus();
    await screen.findByRole('option', { name: '메시지 전송' });
    expect(groups()).toEqual([
      ['기본', ['에이전트', '조건', '사용자 입력', '다중 분기', '종료']],
      ['셰프의 도구', ['알림 보내기']],
      ['Telegram', ['메시지 전송']],
    ]);
    expect(
      screen.getByRole('option', { name: '조건' }),
    ).toHaveAccessibleDescription(
      '값을 비교해 결과에 따라 참 또는 거짓 분기로 진행합니다.',
    );
  });

  it('finds by name and description and notifies if no match', async () => {
    open();
    await screen.findByRole('option', { name: '메시지 전송' });

    await userEvent.type(search(), '채팅방');
    expect(groups()).toEqual([['Telegram', ['메시지 전송']]]);

    await userEvent.clear(search());
    await userEvent.type(search(), 'Missing node');
    expect(screen.queryAllByRole('option')).toEqual([]);
    expect(screen.getByRole('status')).toHaveTextContent(
      '검색 조건에 맞는 노드가 없습니다.',
    );
  });

  it('moves selected item with up/down arrows and selects it with Enter', async () => {
    const { onPick } = open();
    await screen.findByRole('option', { name: '메시지 전송' });

    expect(activeOption()).toHaveAccessibleName('에이전트');
    expect(activeOption()).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(activeOption()).toHaveAccessibleName('사용자 입력');
    await userEvent.keyboard('{ArrowUp}');
    expect(activeOption()).toHaveAccessibleName('조건');
    // When moving up from the beginning, it moves down to the end for assistance
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(activeOption()).toHaveAccessibleName('메시지 전송');
    await userEvent.keyboard('{Enter}');

    expect(onPick).toHaveBeenCalledWith({
      type: 'plugin',
      use: 'telegram/send-message',
      title: '메시지 전송',
    });
  });

  it('returns first item when search term changes and selects it with Enter', async () => {
    const { onPick } = open();
    await screen.findByRole('option', { name: '메시지 전송' });

    await userEvent.keyboard('{ArrowDown}');
    await userEvent.type(search(), '조건');
    await userEvent.keyboard('{Enter}');

    expect(onPick).toHaveBeenCalledWith({ type: 'condition' });
  });

  it('selects item when clicked', async () => {
    const { onPick } = open();

    await userEvent.click(screen.getByRole('option', { name: '에이전트' }));

    expect(onPick).toHaveBeenCalledWith({ type: 'agent' });
  });

  it('closes with Escape and Tab', async () => {
    const { onClose } = open();

    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.tab();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('closes when outer area is clicked but does not close when inner area or open button is clicked', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    const ignore = createRef<HTMLElement>();
    (ignore as { current: HTMLElement }).current = trigger;
    const { onClose } = open({ ignore });

    fireEvent.pointerDown(search());
    fireEvent.pointerDown(trigger);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalled();
    trigger.remove();
  });
});
