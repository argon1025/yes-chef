import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { Menu, type MenuItem } from './Menu';

let manual: Mock<() => void>;
let list: Mock<() => void>;
let cron: Mock<() => void>;
let items: MenuItem[];

beforeEach(() => {
  manual = vi.fn<() => void>();
  list = vi.fn<() => void>();
  cron = vi.fn<() => void>();
  items = [
    { label: '직접 입력', onSelect: manual },
    { label: 'Cron', onSelect: cron, disabled: true },
    { label: '목록 선택', onSelect: list },
  ];
});

function setup() {
  render(
    <>
      <Menu label="트리거" items={items} />
      <button type="button">바깥</button>
    </>,
  );
  return screen.getByRole('button', { name: '트리거' });
}

describe('Menu', () => {
  it('describes the menu with a visible caption and focuses the first command', async () => {
    render(
      <Menu label="Actions" caption="Current step · Check" items={items} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }));
    const menu = screen.getByRole('menu', { name: 'Actions' });
    expect(menu).toHaveAccessibleDescription('Current step · Check');
    expect(menu).toHaveTextContent('Current step · Check');
    expect(
      screen.getByRole('menuitem', { name: items[0]!.label }),
    ).toHaveFocus();
  });

  it('shows a separate description without changing the item name or click target', async () => {
    items[0]!.description = 'Run with the input you provide.';
    await userEvent.click(setup());
    const item = screen.getByRole('menuitem', { name: items[0]!.label });
    expect(item).toHaveAccessibleDescription(items[0]!.description);
    const description = screen.getByText(items[0]!.description);
    expect(description).toBeVisible();
    await userEvent.click(description);
    expect(manual).toHaveBeenCalledOnce();
  });

  it('keeps list empty when closed and indicates expanded state', () => {
    const trigger = setup();

    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('returns expanded list and sets focus to first item', async () => {
    const trigger = setup();

    await userEvent.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menu', { name: '트리거' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '직접 입력' })).toHaveFocus();
  });

  it('keeps skipping closed items with arrow keys and navigates to end with Home and End', async () => {
    await userEvent.click(setup());

    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: '목록 선택' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: '직접 입력' })).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: '목록 선택' })).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(screen.getByRole('menuitem', { name: '직접 입력' })).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('menuitem', { name: '목록 선택' })).toHaveFocus();
  });

  it('returns onSelect callback on Enter press and closes then sets focus to button', async () => {
    const trigger = setup();
    await userEvent.click(trigger);

    await userEvent.keyboard('{ArrowDown}{Enter}');

    expect(list).toHaveBeenCalledTimes(1);
    expect(manual).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('keeps item selected on click and prevents selection of closed items', async () => {
    await userEvent.click(setup());

    await userEvent.click(screen.getByRole('menuitem', { name: 'Cron' }));
    expect(cron).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('menuitem', { name: '직접 입력' }));

    expect(manual).toHaveBeenCalledTimes(1);
  });

  it('keeps list closed and sets focus to button on Escape', async () => {
    const trigger = setup();
    await userEvent.click(trigger);

    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('keeps list expanded when pressing down arrow from button', async () => {
    const trigger = setup();
    trigger.focus();

    await userEvent.keyboard('{ArrowDown}');

    expect(screen.getByRole('menuitem', { name: '직접 입력' })).toHaveFocus();
  });

  it('keeps list closed on outside click', async () => {
    await userEvent.click(setup());

    await userEvent.click(screen.getByRole('button', { name: '바깥' }));

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('keeps usable with icon button', () => {
    render(<Menu label="더 보기" icon={<svg />} items={items} />);

    expect(screen.getByRole('button', { name: '더 보기' })).toHaveClass(
      'w-btn-icon',
    );
  });

  it('keeps usable with button showing both icon and name', () => {
    render(
      <Menu
        label="워크플로"
        labelIcon={<svg data-testid="plus" />}
        items={items}
      />,
    );

    const trigger = screen.getByRole('button', { name: '워크플로' });
    expect(trigger).not.toHaveClass('w-btn-icon');
    expect(screen.getByTestId('plus')).toBeInTheDocument();
  });

  it('expands upward', async () => {
    render(<Menu label="트리거" side="above" items={items} />);

    await userEvent.click(screen.getByRole('button', { name: '트리거' }));

    expect(screen.getByRole('menu')).toHaveClass('bottom-full');
    expect(screen.getByRole('menu')).not.toHaveClass('top-full');
  });

  it('items with the same name are distinguished by id', async () => {
    const first = vi.fn<() => void>();
    const second = vi.fn<() => void>();
    render(
      <Menu
        label="워크플로"
        items={[
          { id: 'a', label: 'Review', onSelect: first },
          { id: 'b', label: 'Review', onSelect: second },
        ]}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: '워크플로' }));
    await userEvent.click(
      screen.getAllByRole('menuitem', { name: 'Review' })[1]!,
    );

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });
});
