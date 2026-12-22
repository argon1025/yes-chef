import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { task } from '../../test/records';
import { StepNav } from './StepNav';

function setup(width = 620) {
  const record = task();
  const onSelect = vi.fn();
  render(
    <StepNav
      task={record}
      steps={['Check changes', 'Review', 'Publish'].map((name) => ({
        key: name,
        name,
        rows: [],
      }))}
      active="Publish"
      selected="Publish"
      onSelect={onSelect}
    />,
  );
  const row = screen.getByRole('list');
  Object.defineProperty(screen.getByRole('navigation'), 'clientWidth', {
    value: 320,
  });
  Object.defineProperties(row, {
    clientWidth: { value: 320 },
    scrollWidth: { value: width },
  });
  fireEvent.scroll(row);
  const button = screen.getByRole('button', { name: /Check changes/ });
  return { row, button, onSelect };
}

describe('Task step navigation', () => {
  it('uses vertical wheel ticks for overflow and leaves horizontal scroll and zoom to the browser', () => {
    const { row, onSelect } = setup();
    const previous = screen.getByRole('button', { name: '이전 단계 보기' });
    expect(previous).toBeDisabled();
    expect(fireEvent.wheel(row, { deltaY: 50 })).toBe(false);
    expect(row.scrollLeft).toBe(50);
    fireEvent.scroll(row);
    expect(previous).toBeEnabled();
    expect(fireEvent.wheel(row, { deltaX: 70, deltaY: 2 })).toBe(true);
    expect(fireEvent.wheel(row, { deltaY: 40, ctrlKey: true })).toBe(true);
    expect(row.scrollLeft).toBe(50);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('pans without selecting the pressed step and still accepts the next click', () => {
    const { row, button, onSelect } = setup();
    const press = {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      clientX: 170,
    };
    fireEvent.pointerDown(button, press);
    fireEvent.pointerMove(button, { ...press, clientX: 70 });
    fireEvent.pointerUp(button, { ...press, clientX: 70 });
    fireEvent.click(button, { detail: 1 });
    expect(row.scrollLeft).toBe(100);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.pointerDown(button, press);
    fireEvent.pointerMove(button, { ...press, clientX: 168 });
    fireEvent.pointerUp(button, press);
    fireEvent.click(button, { detail: 1 });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('Check changes');
  });

  it('keeps short lists clickable without capturing scroll or showing arrows', () => {
    const { row, button, onSelect } = setup(300);
    expect(screen.queryByRole('button', { name: '이전 단계 보기' })).toBeNull();
    expect(fireEvent.wheel(row, { deltaY: 60 })).toBe(true);
    fireEvent.click(button);
    expect(row.scrollLeft).toBe(0);
    expect(onSelect).toHaveBeenCalledWith('Check changes');
  });
});
