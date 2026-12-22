import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ConversationLog } from './ConversationLog';

function log(count: number, follow = true) {
  return (
    <ConversationLog
      label="대화"
      contentClassName="content"
      count={count}
      follow={follow}
    >
      <details>
        <summary>기록</summary>상세
      </details>
    </ConversationLog>
  );
}

// jsdom lacks layout, so it simulates the browser's behavior of adjusting scroll position when height is reduced.
function setup(follow = true) {
  let resize: (() => void) | undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const result = render(log(1, follow));
  const view = screen.getByRole('log');
  let height = 499;
  let visible = 499;
  let top = 0;
  Object.defineProperties(view, {
    clientHeight: { get: () => visible },
    scrollHeight: { get: () => height },
    scrollTop: {
      get: () => top,
      set: (next: number) =>
        (top = Math.max(0, Math.min(next, height - view.clientHeight))),
    },
  });
  return {
    view,
    resize(next: number, lateScroll = false) {
      height = next;
      view.scrollTop = top;
      if (lateScroll) fireEvent.scroll(view);
      act(() => resize?.());
    },
    /** The message box shrinks after sending, just as the new message appears. */
    send(viewport: number, content: number) {
      visible = viewport;
      view.scrollTop = top;
      height = content;
      fireEvent.scroll(view);
      act(() => resize?.());
    },
    append() {
      result.rerender(log(2, follow));
    },
  };
}

it('keeps loading indicator gone but follows last message on scroll event', () => {
  const { view, resize } = setup();
  resize(511);
  fireEvent.scroll(view);
  expect(view.scrollTop).toBe(12);
  resize(499);
  expect(view.scrollTop).toBe(0);
  resize(595, true);
  expect(view.scrollTop).toBe(96);
});

it('keeps following when the message box shrinks after sending', () => {
  const { view, resize, send } = setup();
  resize(600);
  fireEvent.scroll(view);
  expect(view.scrollTop).toBe(101);
  send(560, 700);
  expect(view.scrollTop).toBe(140);
});

it('keeps position when scrolling up while reading and returns to new record', () => {
  const { view, resize, append } = setup();
  resize(900);
  fireEvent.scroll(view);
  view.scrollTop = 100;
  fireEvent.scroll(view);
  resize(950);
  append();
  expect(view.scrollTop).toBe(100);
  fireEvent.click(screen.getByRole('button', { name: '새 기록으로 이동' }));
  expect(view.scrollTop).toBe(451);
  expect(screen.queryByRole('button', { name: '새 기록으로 이동' })).toBeNull();
  resize(1000);
  expect(view.scrollTop).toBe(501);
});

it('does not automatically follow latest message from previous run', () => {
  const { view, resize, append } = setup(false);
  resize(900);
  append();
  expect(view.scrollTop).toBe(0);
  expect(screen.queryByRole('button', { name: '새 기록으로 이동' })).toBeNull();
});
