import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button, IconButton } from './Button';

describe('Button', () => {
  it('returns default type as button', () => {
    render(<Button>저장</Button>);

    expect(screen.getByRole('button', { name: '저장' })).toHaveAttribute(
      'type',
      'button',
    );
  });

  it('can be used as submit button', () => {
    render(<Button type="submit">저장</Button>);

    expect(screen.getByRole('button')).toHaveAttribute('type', 'submit');
  });

  it('calls onClick when pressed and not when not active', async () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>진행</Button>);

    await userEvent.click(screen.getByRole('button'));
    rerender(
      <Button onClick={onClick} disabled>
        진행
      </Button>,
    );
    await userEvent.click(screen.getByRole('button'));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('represents type and size as classes', () => {
    render(
      <Button variant="danger" size="lg" className="ml-2">
        삭제
      </Button>,
    );

    expect(screen.getByRole('button')).toHaveClass(
      'w-btn',
      'w-btn-danger',
      'w-btn-lg',
      'ml-2',
    );
  });
});

describe('IconButton', () => {
  it('shows label as name and tooltip when icon only', () => {
    render(
      <IconButton label="새로고침">
        <svg />
      </IconButton>,
    );

    const button = screen.getByRole('button', { name: '새로고침' });
    expect(button).toHaveAttribute('title', '새로고침');
    expect(button).toHaveClass('w-btn-icon', 'w-btn-quiet');
  });
});
