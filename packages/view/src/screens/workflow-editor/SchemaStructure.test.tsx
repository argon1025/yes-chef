import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import SchemaStructure from './SchemaStructure';

vi.mock('./SchemaFields', () => {
  throw new Error('Schema editor failed to load');
});

it('keeps popup open and continues editing current draft as JSON even if editor cannot be loaded', async () => {
  const apply = vi.fn();
  const cancel = vi.fn();
  const previous = {
    type: 'object',
    properties: { score: { type: 'integer', minimum: 1 } },
  };
  render(
    <SchemaStructure
      label="출력 스키마"
      value={previous}
      isNew={false}
      onApply={apply}
      onCancel={cancel}
    />,
    { onCaughtError: () => {} },
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('JSON으로 편집');
  expect(apply).not.toHaveBeenCalled();
  expect(cancel).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'JSON으로 편집' }));
  const raw = screen.getByRole('textbox', { name: '출력 스키마 JSON' });
  expect(raw).toHaveValue(JSON.stringify(previous, null, 2));
  const next = { ...previous, required: ['score'] };
  await userEvent.clear(raw);
  await userEvent.paste(JSON.stringify(next));
  await userEvent.click(screen.getByRole('button', { name: '적용' }));
  expect(apply).toHaveBeenCalledWith(next);
});
