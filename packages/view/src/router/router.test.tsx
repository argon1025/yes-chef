import { render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Link, navigate, useRoute } from './router';

describe('useRoute', () => {
  it('returns the screen for current address', () => {
    window.location.hash = '#/settings';

    const { result } = renderHook(() => useRoute());

    expect(result.current).toEqual({ name: 'settings' });
  });

  it('redraws when address changes', async () => {
    const { result } = renderHook(() => useRoute());
    expect(result.current).toEqual({ name: 'home' });

    navigate({ name: 'task', list: 'tasks', id: 'pr-review', task: 't1' });

    // Hash change events are handled on the next tick, similar to a browser.
    await waitFor(() =>
      expect(result.current).toEqual({
        name: 'task',
        list: 'tasks',
        id: 'pr-review',
        task: 't1',
      }),
    );
  });

  it('returns the same object when address is unchanged', () => {
    window.location.hash = '#/workflows/a';
    const { result, rerender } = renderHook(() => useRoute());
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });
});

describe('navigate', () => {
  it('updates the hash', () => {
    navigate({ name: 'workflow-edit', id: 'pr-review' });

    expect(window.location.hash).toBe('#/workflows/pr-review/edit');
  });

  it('opens the filtered task list using its own address', async () => {
    const { result } = renderHook(() => useRoute());
    const to = {
      name: 'workflow-tasks',
      id: 'test',
      list: 'tasks',
      node: '@entry',
    } as const;
    navigate(to);
    expect(window.location.hash).toBe('#/workflows/test/tasks?node=%40entry');
    await waitFor(() => expect(result.current).toEqual(to));
    const selected = { ...to, name: 'task', task: 'task-17' } as const;
    navigate(selected);
    expect(window.location.hash).toBe(
      '#/workflows/test/tasks/task-17?node=%40entry',
    );
    await waitFor(() => expect(result.current).toEqual(selected));
  });

  it('encodes ID when navigating to plugin details', async () => {
    const { result } = renderHook(() => useRoute());

    navigate({ name: 'plugin', id: 'my plugin' });

    expect(window.location.hash).toBe('#/plugins/my%20plugin');
    await waitFor(() =>
      expect(result.current).toEqual({ name: 'plugin', id: 'my plugin' }),
    );
  });
});

describe('Link', () => {
  it('returns a link with href as the screen address', () => {
    render(<Link to={{ name: 'settings' }}>설정</Link>);

    expect(screen.getByRole('link', { name: '설정' })).toHaveAttribute(
      'href',
      '#/settings',
    );
  });

  it('runs to the screen when clicked', async () => {
    function Here() {
      return <p>{useRoute().name}</p>;
    }
    render(
      <>
        <Link to={{ name: 'workflow-new' }}>새 워크플로</Link>
        <Here />
      </>,
    );

    await userEvent.click(screen.getByRole('link', { name: '새 워크플로' }));

    expect(screen.getByText('workflow-new')).toBeInTheDocument();
  });
});
