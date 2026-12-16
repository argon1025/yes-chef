import { describe, expect, it } from 'vitest';
import { START_BLOCK_ID } from '../../workflow';
import { createT } from '../../i18n';
import { reviewDefinition } from '../../test/records';
import type { Issue } from '@yes-chef/core/api';
import { locateIssues, marksOf, issuePlace } from '../../workflow';

function issueMarks(result: { errors: Issue[]; warnings: Issue[] }) {
  return marksOf(
    locateIssues(
      result,
      reviewDefinition({ triggers: [{ id: 't1', on: 'manual' }] }),
    ),
  );
}

const t = createT('ko');

const issue = (
  patch: {
    code?: string;
    path?: string[];
    message?: string;
    node?: string;
    trigger?: string;
  } = {},
) => ({
  code: 'diagnostic',
  message: 'Reported issue.',
  ...patch,
});

describe('issueMarks', () => {
  it('returns error or warning for faulty nodes and shows error if both exist', () => {
    expect(
      issueMarks({
        errors: [issue({ node: 'n1' }), issue()],
        warnings: [issue({ node: 'n1' }), issue({ node: 'n3' })],
      }),
    ).toEqual({ n1: 'error', n3: 'warning' });
  });

  it('shows trigger, no trigger, first node, or input schema issues in the start block', () => {
    expect(
      issueMarks({
        errors: [],
        warnings: [
          issue({
            code: 'no-trigger',
            path: ['triggers'],
            message: 'Add a trigger before creating tasks.',
          }),
        ],
      }),
    ).toEqual({ [START_BLOCK_ID]: 'warning' });
    expect(
      issueMarks({
        errors: [issue({ trigger: 't1' })],
        warnings: [
          issue({
            code: 'no-trigger',
            path: ['triggers'],
            message: 'Add a trigger before creating tasks.',
          }),
        ],
      }),
    ).toEqual({ [START_BLOCK_ID]: 'warning', '@trigger:t1': 'error' });
    for (const item of [
      issue({
        code: 'start-missing',
        path: ['start'],
        message: 'Missing start node',
      }),
      issue({
        code: 'shape',
        path: ['input'],
        message: 'input: Expected an object.',
      }),
      issue({
        code: 'shape',
        path: ['ui', 'start', 'x'],
        message: 'ui.start.x: Expected a number.',
      }),
    ]) {
      expect(issueMarks({ errors: [item], warnings: [] })).toEqual({
        [START_BLOCK_ID]: 'error',
      });
    }
    expect(
      issueMarks({
        errors: [
          issue({
            code: 'shape',
            path: ['name'],
            message: 'name: Expected a string.',
          }),
        ],
        warnings: [],
      }),
    ).toEqual({});
  });
});

describe('issuePlace', () => {
  it('returns the name of the faulty node or trigger', () => {
    const definition = reviewDefinition({
      triggers: [
        { id: 'manual', on: 'manual', name: '직접' },
        { id: 'trigger_abcd1234', on: 'cron', cron: '0 9 * * *' },
      ],
    });

    expect(issuePlace(definition, issue({ node: 'n2' }), t)).toEqual({
      node: 'Is it mine',
    });
    expect(issuePlace(definition, issue({ trigger: 'manual' }), t)).toEqual({
      trigger: '트리거 직접',
    });
    expect(issuePlace(definition, issue({ node: 'gone' }), t)).toEqual({
      node: 'gone',
    });
    expect(issuePlace(definition, issue(), t)).toEqual({});
  });

  it('uses the start method name instead of ID for triggers without names', () => {
    const definition = reviewDefinition({
      triggers: [{ id: 'trigger_abcd1234', on: 'cron', cron: '0 9 * * *' }],
    });

    expect(
      issuePlace(definition, issue({ trigger: 'trigger_abcd1234' }), t),
    ).toEqual({ trigger: '트리거 Cron' });
  });
});
