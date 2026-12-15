import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Badge } from './Badge';

describe('Badge', () => {
  it('applies tone via data-tone', () => {
    render(<Badge tone="green">켜짐</Badge>);

    expect(screen.getByText('켜짐')).toHaveAttribute('data-tone', 'green');
  });
});
