import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';

/** A button that opens a dialog box */
function Opener({
  children,
  onClose,
}: {
  children?: ReactNode;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        열기
      </button>
      <Dialog
        open={open}
        title="작업 대화"
        onClose={() => {
          setOpen(false);
          onClose?.();
        }}
        footer={<button type="button">진행</button>}
      >
        {children ?? (
          <>
            <input aria-label="First" />
            <input aria-label="Second" />
          </>
        )}
      </Dialog>
    </>
  );
}

/** A button that disappears upon click. Loses focus and shifts to the body element */
function Vanishing() {
  const [shown, setShown] = useState(true);
  return shown ? (
    <button type="button" onClick={() => setShown(false)}>
      고르기
    </button>
  ) : (
    <p>만들었습니다</p>
  );
}

describe('when focus leaves the conversation box', () => {
  it('closes with Escape even when button is removed', async () => {
    const onClose = vi.fn();
    render(
      <Opener onClose={onClose}>
        <Vanishing />
      </Opener>,
    );
    await userEvent.click(screen.getByRole('button', { name: '열기' }));
    await userEvent.click(screen.getByRole('button', { name: '고르기' }));
    // When the button is removed, focus is restored to the panel. Also verifies the case where focus is completely
    // lost
    expect(screen.getByRole('dialog')).toHaveFocus();
    screen.getByRole('dialog').blur();
    expect(document.body).toHaveFocus();

    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('returns focus to within the conversation box on Tab', async () => {
    render(
      <Opener>
        <Vanishing />
      </Opener>,
    );
    await userEvent.click(screen.getByRole('button', { name: '열기' }));
    await userEvent.click(screen.getByRole('button', { name: '고르기' }));

    await userEvent.tab();

    expect(screen.getByRole('dialog')).toContainElement(
      document.activeElement as HTMLElement,
    );
  });

  it('closes only the topmost open conversation box when overlapping', async () => {
    const onOuterClose = vi.fn();
    const onInnerClose = vi.fn();
    render(
      <Dialog open title="바깥" onClose={onOuterClose}>
        <Opener onClose={onInnerClose}>
          <Vanishing />
        </Opener>
      </Dialog>,
    );
    await userEvent.click(screen.getByRole('button', { name: '열기' }));
    await userEvent.click(screen.getByRole('button', { name: '고르기' }));

    await userEvent.keyboard('{Escape}');

    expect(onInnerClose).toHaveBeenCalledTimes(1);
    expect(onOuterClose).not.toHaveBeenCalled();
  });
});

describe('Dialog', () => {
  it('includes expand title in tab cycling instead of collapsed task button', async () => {
    render(
      <Dialog open title="작업 대화" onClose={() => {}}>
        {/* jsdom lacks browser default styles for collapsed details and has no checkVisibility method */}
        <style>{'details:not([open]) > :not(summary) {display:none}'}</style>
        <details>
          <summary>실행 기록</summary>
          <div>
            <button type="button">복사</button>
          </div>
        </details>
      </Dialog>,
    );
    expect(screen.getByText('실행 기록')).toHaveFocus();
    await userEvent.tab();
    const close = screen.getByRole('button', { name: '닫기' });
    expect(close).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByText('실행 기록')).toHaveFocus();
  });

  it('renders nothing when closed', () => {
    render(
      <Dialog open={false} title="작업" onClose={() => {}}>
        내용
      </Dialog>,
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('has a title that matches the name', async () => {
    render(<Opener />);

    await userEvent.click(screen.getByRole('button', { name: '열기' }));

    const dialog = screen.getByRole('dialog', { name: '작업 대화' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
  });

  it('hides the background in accessibility tree while open and focuses inside', async () => {
    render(<Opener />);
    const opener = screen.getByRole('button', { name: '열기' });
    await userEvent.click(opener);
    expect(screen.queryByRole('button', { name: '열기' })).toBeNull();
    opener.focus();
    expect(screen.getByRole('dialog')).toContainElement(
      document.activeElement as HTMLElement,
    );
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: '열기' })).toBe(opener);
  });

  it('returns to the open button when closed, even if a child has autoFocus', async () => {
    render(
      <Opener>
        <input aria-label="이름" autoFocus />
      </Opener>,
    );
    const opener = screen.getByRole('button', { name: '열기' });
    await userEvent.click(opener);
    expect(screen.getByRole('textbox')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it('focuses on the first input in content when opened, and returns to the close button when closed', async () => {
    render(<Opener />);
    const opener = screen.getByRole('button', { name: '열기' });

    await userEvent.click(opener);
    expect(screen.getByRole('textbox', { name: 'First' })).toHaveFocus();

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('keeps focus if content self-assigns focus', async () => {
    render(
      <Opener>
        <input aria-label="First" />
        <textarea aria-label="답" autoFocus />
      </Opener>,
    );

    await userEvent.click(screen.getByRole('button', { name: '열기' }));

    expect(screen.getByRole('textbox', { name: '답' })).toHaveFocus();
  });

  it('triggers onClose on Escape key press', async () => {
    const onClose = vi.fn();
    render(<Opener onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: '열기' }));

    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cycles only within the conversation box on Tab', async () => {
    render(<Opener />);
    await userEvent.click(screen.getByRole('button', { name: '열기' }));
    const close = screen.getByRole('button', { name: '닫기' });
    const first = screen.getByRole('textbox', { name: 'First' });
    const last = screen.getByRole('button', { name: '진행' });

    await userEvent.tab();
    expect(screen.getByRole('textbox', { name: 'Second' })).toHaveFocus();
    await userEvent.tab();
    expect(last).toHaveFocus();
    await userEvent.tab();
    expect(close).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(last).toHaveFocus();

    first.focus();
    await userEvent.tab({ shift: true });
    expect(close).toHaveFocus();
  });

  it('closes on click of close button or outside, but does not close on click inside', async () => {
    const onClose = vi.fn();
    render(<Opener onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: '열기' }));

    await userEvent.click(screen.getByRole('textbox', { name: 'Second' }));
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: '열기' }));
    await userEvent.click(screen.getByRole('dialog').parentElement!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
