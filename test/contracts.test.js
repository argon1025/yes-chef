// Public contracts shared by the editor, host, and task UI.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as core from '../packages/core/src/records.ts';
import { byRecentChat as coreByRecentChat } from '../packages/core/src/order.ts';
import {
  ID_PATTERN,
  splitUse as coreSplitUse,
} from '../packages/workflow/src/identifiers.ts';
import {
  parseTemplate,
  templateRefs,
  BUILTIN_REFS,
  INPUT_REF,
  TRIGGER_KINDS,
  CONDITION_OPS,
  EMPTY_OPS,
} from '../packages/workflow/src/index.ts';
import { TASK_GROUP } from '../packages/view/src/tasks/status.ts';
import { resumeMode, taskActions } from '../packages/view/src/tasks/actions.ts';
import { byRecentChat } from '../packages/view/src/api/cache.ts';
import { splitUse } from '../packages/view/src/plugins/lookup.ts';

test('shares unique reserved references, operators, and trigger kinds', () => {
  for (const keys of [
    [INPUT_REF, ...BUILTIN_REFS],
    CONDITION_OPS,
    TRIGGER_KINDS,
  ])
    assert.equal(new Set(keys).size, keys.length);
  for (const op of EMPTY_OPS) assert.ok(CONDITION_OPS.includes(op));
});

test('reads whitespace, Hangul, incomplete placeholders, and adjacent references identically', () => {
  const samples = [
    '',
    '{{',
    '}}',
    '{{}}',
    '{{input.a.b}}',
    '{{$task.workspace}}',
    '{{ $workflow.shared }}',
    '{{$now}}',
    '{{ n_2.result }}',
    '한글\n',
    '{{{중괄호}}}',
    '{{\n a.b\n}}',
  ];
  for (const left of samples)
    for (const right of samples) {
      const text = left + right;
      const parts = parseTemplate(text);
      assert.equal(
        parts
          .map((part) => (part.kind === 'text' ? part.text : part.written))
          .join(''),
        text,
      );
      assert.deepEqual(
        parts.filter((x) => x.kind === 'ref'),
        templateRefs(text),
      );
    }
});

test('parses plugin and node identifiers consistently in Core and View', () => {
  for (const part of [
    'some-name',
    '_x',
    '__proto__',
    '',
    'x/y',
    'a.b',
    '<>',
    '한글',
  ]) {
    const expected = ID_PATTERN.test(part)
      ? { plugin: 'chef-core', name: part }
      : null;
    assert.deepEqual(coreSplitUse('chef-core/' + part), expected);
    for (const use of ['chef-core/' + part, part + '/notify'])
      assert.deepEqual(splitUse(use), coreSplitUse(use), use);
  }
});

test('matches task groups and interrupt actions between Core and View', () => {
  assert.deepEqual(TASK_GROUP, core.TASK_GROUP);
  for (const status of Object.keys(TASK_GROUP))
    for (const reason of [
      undefined,
      'approval',
      'question',
      'review',
      'interrupted',
      'error',
      'undeclared',
      'done',
      'failed',
      'closed',
    ]) {
      const task = { status, reason };
      assert.equal(
        taskActions(task).includes('interrupt'),
        core.canInterrupt(task),
        JSON.stringify(task),
      );
    }
});

test('matches plugin polling and resume controls between Core and View', () => {
  const plugin = { type: 'plugin', use: 'demo/wait' };
  for (const current of [
    null,
    plugin,
    { ...plugin, state: null },
    { ...plugin, state: false },
    { ...plugin, state: { job: 1 } },
    { ...plugin, state: 0, done: true },
    { type: 'agent', session: 'S' },
    { type: 'review' },
    { type: 'compose' },
  ]) {
    assert.equal(
      resumeMode(current) === 'poll',
      core.hasPollingState(current),
      JSON.stringify(current),
    );
  }
});

test('sorts chats by most recent update and treats identical chats as equal', () => {
  const chats = [
    { id: 'a', createdAt: '1', updatedAt: '3' },
    { id: 'b', createdAt: '1', updatedAt: '3' },
    { id: 'c', createdAt: '2', updatedAt: '3' },
    { id: 'd', createdAt: '1', updatedAt: '2' },
  ];
  for (const a of chats)
    for (const b of chats)
      assert.equal(coreByRecentChat(a, b), byRecentChat(a, b));
  assert.deepEqual(
    chats.toSorted(byRecentChat).map((c) => c.id),
    ['c', 'b', 'a', 'd'],
  );
});
