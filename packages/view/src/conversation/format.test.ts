import { describe, expect, it } from 'vitest';
import { createT } from '../i18n';
import { shortToolName, toolPurpose, toolSummary } from './format';

it('distinguishes inspecting a workflow from running it without exposing the input', () => {
  const purpose = (...args: string[]) =>
    toolPurpose(createT('en'), 'yes_chef', { args });
  expect(purpose('workflow', 'inspect', 'private.json')).toBe(
    'Shared workflow check',
  );
  expect(purpose('workflow', 'summary', 'w')).toBe('Workflow structure');
  expect(purpose('trigger', 'w', '--input', 'private')).toBe('Run workflow');
});

describe('toolSummary', () => {
  it('selects one representative value from tool input in a single line', () => {
    expect(toolSummary({ command: 'pnpm test\n  --run' })).toBe(
      'pnpm test --run',
    );
    expect(toolSummary({ file_path: '/a/b.ts', limit: 10 })).toBe('/a/b.ts');
    expect(toolSummary({ description: 'Review', prompt: 'Long text' })).toBe(
      'Review',
    );
  });

  it('displays JSON in one line if no representative value and shortens if long', () => {
    expect(toolSummary({ a: 1 })).toBe('{"a":1}');
    const long = toolSummary({ text: 'x'.repeat(500) });
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long.endsWith('…')).toBe(true);
    expect(toolSummary(undefined)).toBe('');
    expect(toolSummary('ls')).toBe('ls');
  });
});

describe('shortToolName', () => {
  it('keeps only tool name for MCP tool', () => {
    expect(shortToolName('mcp__tracker__get_issue')).toBe('get_issue');
    expect(shortToolName('Read')).toBe('Read');
  });
});
