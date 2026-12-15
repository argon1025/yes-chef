import type { ActionPayload } from '@a2ui/web_core';
import { describe, expect, it } from 'vitest';
import { actionDisplay, actionMessage, actionRequest } from './action';

const APPROVE: ActionPayload = {
  name: 'approve',
  surfaceId: 'main',
  sourceComponentId: 'approveBtn',
  timestamp: '2026-12-09T08:00:00.000Z',
  context: { step: 'plan' },
};

describe('actionMessage', () => {
  it('converts the selected option into a single-line A2UI action message JSON', () => {
    const message = actionMessage(
      {
        name: 'approve',
        surfaceId: 'main',
        sourceComponentId: 'approveBtn',
        context: { step: 'plan' },
      },
      '2026-12-09T08:00:00.000Z',
    );

    expect(message).not.toContain('\n');
    expect(message).toBe(
      '{"version":"1.0","action":{"name":"approve","surfaceId":"main","sourceComponentId":"approveBtn","timestamp":"2026-12-09T08:00:00.000Z","context":{"step":"plan"}}}',
    );
  });

  it("sends the renderer's timestamp only once", () => {
    const message = actionMessage(APPROVE, APPROVE.timestamp);

    expect(message).toBe(
      '{"version":"1.0","action":{"name":"approve","surfaceId":"main","sourceComponentId":"approveBtn","timestamp":"2026-12-09T08:00:00.000Z","context":{"step":"plan"}}}',
    );
  });
});

describe('actionDisplay', () => {
  it('uses the user message agent left if available', () => {
    expect(actionDisplay({ ...APPROVE, userMessage: 'Approve' }, '확인')).toBe(
      'Approve',
    );
  });

  it('returns button name and selected value if empty', () => {
    expect(
      actionDisplay(
        { ...APPROVE, context: { name: '김', picks: ['a', 'b'], empty: '' } },
        '보내기',
      ),
    ).toBe('보내기 · name: 김 · picks: a, b');
  });

  it('keeps action name if button name unknown', () => {
    expect(actionDisplay({ ...APPROVE, context: {} }, undefined)).toBe(
      'approve',
    );
  });

  it('returns value as JSON if object', () => {
    expect(
      actionDisplay({ ...APPROVE, context: { range: { from: 1 } } }, '  '),
    ).toBe('approve · range: {"from":1}');
  });
});

describe('actionRequest', () => {
  it('creates message request with text and display', () => {
    expect(
      actionRequest({ ...APPROVE, userMessage: 'Approve' }, 'Approve'),
    ).toEqual({
      text: actionMessage(APPROVE, APPROVE.timestamp),
      display: 'Approve',
    });
  });
});
