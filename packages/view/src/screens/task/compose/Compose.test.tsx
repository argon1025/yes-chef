import { ResultPreviews } from '../results/Inspect';
import { useState } from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JsonSchema, RunRecord } from '@yes-chef/core/api';
import { fileSchema } from '@yes-chef/workflow';
import { describe, it, expect } from 'vitest';
import { createQueryClient } from '../../../api';
import { stubFetch } from '../../../test/fetch';
import { renderWithClient } from '../../../test/query';
import { task } from '../../../test/records';
import { Compose, type CompositionDraft } from './Compose';
import { accepts, editValue, materialize, ready, updateDraft } from './model';
import { sourceAt } from '../results/source';

const text = { type: 'string', minLength: 1 };
const file = fileSchema();
const photos = { type: 'array', items: file, minItems: 2, maxItems: 2 };
const schema = {
  type: 'object',
  properties: { caption: text, photos },
  required: ['caption', 'photos'],
};
const image = (id: string) => ({
  id,
  name: 'Card',
  path: '.results/' + id + '/card.png',
});
function record(number: number): RunRecord {
  const run = 'r' + number;
  const id = 'f' + number;
  return {
    run,
    node: 'make',
    nodeName: 'Create',
    round: { loop: 'inspect', number },
    type: 'agent',
    status: 'done',
    result: { texts: ['Copy ' + number], art: [image(id)] },
    startedAt: '',
    endedAt: '',
    files: [
      {
        id,
        name: 'Card',
        filename: 'card.png',
        path: 'output/' + id + '/card.png',
        size: 20,
        pointer: '/art/0',
        mediaType: 'image/png',
      },
    ],
  };
}
const runs = [record(1), record(2), record(3)];
function open(records: RunRecord[], schema: JsonSchema) {
  const requests = stubFetch({ 'POST /api/tasks/t1/compose': task() });
  function Fixture() {
    const [work, change] = useState<CompositionDraft>({ run: 'pick' });
    return (
      <ResultPreviews task="t1">
        <Compose
          task="t1"
          name="Post"
          request={{ question: 'Build the post', schema }}
          runs={records}
          work={work}
          change={change}
        />
      </ResultPreviews>
    );
  }
  renderWithClient(<Fixture />, createQueryClient());
  return requests;
}
const button = (name: string) => screen.getByRole('button', { name });
const ref = (runID: string, path: string) => ({ ref: { runID, path } });
const photo = (n: number) => ref('r' + n, '/art/0');
describe('Compose', () => {
  it('opens the shared inline viewer without losing the active filter or chosen value', async () => {
    const requests = open(runs, schema);
    expect(screen.queryByRole('region', { name: '실행 결과' })).toBeNull();
    await userEvent.click(button('caption에 넣을 값 선택'));
    await userEvent.click(button('2회차'));
    expect(
      screen.queryByRole('button', { name: 'Card · card.png 열기' }),
    ).toBeNull();
    await userEvent.click(button('texts[1] → caption'));
    expect(screen.queryByRole('region', { name: '실행 결과' })).toBeNull();
    await userEvent.click(button('photos에 넣을 값 선택'));
    await userEvent.click(button('2회차'));
    await userEvent.click(button('Card · card.png 열기'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('region', { name: '최종 결과' })).toBeNull();
    const page = within(screen.getByRole('region', { name: '미리보기' }));
    expect(page.getByRole('img', { name: 'Card · card.png' })).toHaveAttribute(
      'src',
      '/api/tasks/t1/workspace/file?path=output%2Ff2%2Fcard.png',
    );
    expect(screen.queryByRole('textbox', { name: '코멘트 작성' })).toBeNull();
    await userEvent.click(page.getByRole('button', { name: '이전 결과물' }));
    expect(page.getByText('Copy 2', { selector: 'pre' })).toBeVisible();
    await userEvent.click(button('작업으로 돌아가기'));
    expect(screen.getByDisplayValue('Copy 2')).toBeVisible();
    expect(button('2회차')).toHaveAttribute('aria-pressed', 'true');
    expect(requests).toHaveLength(0);
  });

  it('combines three rounds with identical filenames and persists the chosen order', async () => {
    const requests = open(runs, schema);
    expect(screen.queryByRole('button', { name: '검토 완료' })).toBeNull();
    expect(screen.getByText('필수 0 / 2')).toBeVisible();
    await userEvent.click(button('caption에 넣을 값 선택'));
    expect(button('전체 회차')).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(button('3회차'));
    await userEvent.click(button('texts[1] → caption'));
    expect(screen.getByDisplayValue('Copy 3')).toBeVisible();
    expect(button('결과 확정')).toBeDisabled();
    await userEvent.click(button('photos에 넣을 값 선택'));
    expect(button('전체 회차')).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(button('1회차'));
    await userEvent.click(button('Card · card.png → photos'));
    expect(screen.getByText('1개 선택됨')).toBeVisible();
    await userEvent.click(button('2회차'));
    await userEvent.click(button('Card · card.png → photos'));
    expect(screen.getByText('2개 선택됨')).toBeVisible();
    await userEvent.click(button('3회차'));
    expect(button('Card · card.png → photos')).toBeDisabled();
    await userEvent.click(button('선택 완료'));
    await userEvent.click(button('photos [2] 위로 이동'));
    expect(screen.getByText('필수 2 / 2')).toBeVisible();
    const chosen = within(screen.getByRole('region', { name: '최종 결과' }));
    expect(
      chosen.getAllByText(/회차 · Create$/).map((e) => e.textContent),
    ).toEqual(['2회차 · Create', '1회차 · Create']);
    await userEvent.click(button('결과 확정'));
    await waitFor(() =>
      expect(requests).toEqual([
        {
          method: 'POST',
          url: '/api/tasks/t1/compose',
          body: {
            run: 'pick',
            draft: {
              fields: {
                caption: ref('r3', '/texts/0'),
                photos: { items: [photo(2), photo(1)] },
              },
            },
          },
        },
      ]),
    );
  });

  it('filters identically named images by node and round without losing either selection', async () => {
    const imageRun = (run: number, node: string, number: number) => ({
      ...record(run),
      node,
      nodeName: node,
      round: { loop: 'inspect', number },
    });
    const records = [
      imageRun(1, 'Cover', 1),
      imageRun(2, 'Body', 1),
      imageRun(3, 'Cover', 2),
      imageRun(4, 'Body', 2),
    ];
    const requests = open(records, {
      type: 'object',
      properties: { photos },
      required: ['photos'],
    });
    await userEvent.click(button('photos에 넣을 값 선택'));
    const picker = within(screen.getByRole('region', { name: '실행 결과' }));
    const nodes = picker.getByRole('combobox', { name: '전체 노드' });
    const candidates = () =>
      picker.getAllByRole('button', { name: 'Card · card.png → photos' });
    expect(candidates()).toHaveLength(4);
    await userEvent.click(button('2회차'));
    expect(candidates()).toHaveLength(2);
    await userEvent.selectOptions(nodes, 'Body');
    await userEvent.click(button('Card · card.png → photos'));
    await userEvent.selectOptions(nodes, 'Cover');
    expect(button('Card · card.png → photos')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await userEvent.click(button('1회차'));
    await userEvent.click(button('Card · card.png → photos'));
    await userEvent.click(button('선택 완료'));
    const chosen = within(screen.getByRole('region', { name: '최종 결과' }));
    expect(chosen.getAllByText(/회차 · /).map((e) => e.textContent)).toEqual([
      '2회차 · Body',
      '1회차 · Cover',
    ]);
    await userEvent.click(button('결과 확정'));
    await waitFor(() =>
      expect(requests[0]?.body).toEqual({
        run: 'pick',
        draft: { fields: { photos: { items: [photo(4), photo(1)] } } },
      }),
    );
  });

  it('adds only missing items in group order and keeps earlier rounds when the group is removed', async () => {
    const records = runs.map((r) => ({
      ...r,
      files: undefined,
      result: { words: ['A', 'B'] },
    }));
    const requests = open(records, {
      type: 'array',
      items: text,
      minItems: 2,
      maxItems: 3,
    });
    await userEvent.click(button('최종 결과에 넣을 값 선택'));
    await userEvent.click(button('1회차'));
    await userEvent.click(button('words[2] → 최종 결과'));
    await userEvent.click(button('2회차'));
    await userEvent.click(button('words[2] → 최종 결과'));
    await userEvent.click(button('words → 최종 결과'));
    expect(screen.getByText('3개 선택됨')).toBeVisible();
    expect(button('words → 최종 결과')).toHaveTextContent('모두 해제');
    await userEvent.click(button('3회차'));
    expect(button('words[1] → 최종 결과')).toBeDisabled();
    expect(button('words → 최종 결과')).toBeDisabled();
    await userEvent.click(button('2회차'));
    await userEvent.click(button('words → 최종 결과'));
    expect(screen.getByText('1개 선택됨')).toBeVisible();
    await userEvent.click(button('3회차'));
    await userEvent.click(button('words → 최종 결과'));
    await userEvent.click(button('선택 완료'));
    await userEvent.click(button('결과 확정'));
    await waitFor(() =>
      expect(requests[0]?.body).toEqual({
        run: 'pick',
        draft: {
          items: [
            ref('r1', '/words/1'),
            ref('r3', '/words/0'),
            ref('r3', '/words/1'),
          ],
        },
      }),
    );
  });

  it('uses a whole object or one of its fields without exposing file IDs as text candidates', async () => {
    const records = [
      {
        ...record(1),
        result: { details: { caption: 'From the object', cover: image('f1') } },
        files: record(1).files!.map((f) => ({
          ...f,
          pointer: '/details/cover',
        })),
      },
    ];
    const output = {
      type: 'object',
      properties: { caption: text, cover: file },
      required: ['caption', 'cover'],
      additionalProperties: false,
    };
    const requests = open(records, output);
    await userEvent.click(button('caption에 넣을 값 선택'));
    expect(
      screen.queryByRole('button', { name: /cover.*→ caption/ }),
    ).toBeNull();
    expect(button('details / caption → caption')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: '실행 결과' })).toBeNull();
    await userEvent.click(button('최종 결과에 넣을 값 선택'));
    await userEvent.click(button('details → 최종 결과'));
    expect(screen.getByDisplayValue('From the object')).toBeVisible();
    expect(screen.getByText('Card · card.png')).toBeVisible();
    fireEvent.change(screen.getByDisplayValue('From the object'), {
      target: { value: 'Changed' },
    });
    await userEvent.click(button('결과 확정'));
    await waitFor(() =>
      expect(requests[0]?.body).toEqual({
        run: 'pick',
        draft: {
          fields: {
            caption: { value: 'Changed' },
            cover: ref('r1', '/details/cover'),
          },
        },
      }),
    );
  });

  it('works without a loop, filters by node and allows direct overrides', async () => {
    const source = (node: string): RunRecord => ({
      ...record(1),
      nodeName: node,
      run: node,
      node,
      round: undefined,
      files: undefined,
      result: node + ' suggestion',
    });
    const requests = open([source('Title'), source('Body')], {
      type: 'object',
      properties: { title: text, body: text },
      required: ['title', 'body'],
    });
    await userEvent.click(button('title에 넣을 값 선택'));
    expect(screen.queryByRole('button', { name: '전체 회차' })).toBeNull();
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '전체 노드' }),
      'Title',
    );
    expect(screen.queryByText('Body suggestion')).toBeNull();
    await userEvent.click(button('Title → title'));
    await userEvent.click(button('body에 넣을 값 선택'));
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '전체 노드' }),
      'Body',
    );
    await userEvent.click(button('Body → body'));
    fireEvent.change(screen.getByDisplayValue('Body suggestion'), {
      target: { value: 'Edited' },
    });
    await userEvent.click(button('결과 확정'));
    await waitFor(() =>
      expect(requests[0]?.body).toEqual({
        run: 'pick',
        draft: {
          fields: { title: ref('Title', ''), body: { value: 'Edited' } },
        },
      }),
    );
  });
  it('edits nested JSON without detaching archives or treating literals as file references', () => {
    const draft = {
      fields: {
        caption: ref('r3', '/texts/0'),
        photos: { items: [photo(2), photo(1)] },
      },
    };
    const changed = editValue(
      runs,
      schema,
      { caption: 'Edited', photos: [image('f1'), image('f2')] },
      draft,
    );
    expect(changed).toEqual({
      fields: {
        caption: { value: 'Edited' },
        photos: { items: [photo(1), photo(2)] },
      },
    });
    expect(
      materialize(runs, updateDraft(runs, changed, ['photos', 0], undefined)),
    ).toEqual({ caption: 'Edited', photos: [image('f2')] });
    expect(editValue(runs, { type: 'object' }, image('f1'))).not.toHaveProperty(
      'ref',
    );
    expect(
      editValue(runs, file, { ...image('f1'), path: 'wrong.png' }),
    ).not.toHaveProperty('ref');
  });
  it('keeps the editor open when pasted JSON changes a file path', async () => {
    open(runs, schema);
    await userEvent.click(button('JSON 보기'));
    const dialog = within(screen.getByRole('dialog'));
    const field = dialog.getByRole('textbox');
    const json = (path: string) =>
      JSON.stringify({
        caption: 'Copy',
        photos: [{ ...image('f1'), path }, image('f2')],
      });
    fireEvent.change(field, { target: { value: json('new.png') } });
    expect(dialog.getByRole('button', { name: '저장' })).toBeDisabled();
    expect(dialog.getByText(/파일 ID/)).toBeVisible();
    fireEvent.change(field, { target: { value: json(image('f1').path) } });
    await userEvent.click(dialog.getByRole('button', { name: '저장' }));
    expect(button('결과 확정')).toBeEnabled();
  });
  it('checks nested types when selecting whole objects and entering JSON', () => {
    const dest = {
      schema: {
        type: 'object',
        properties: {
          art: { type: 'array', items: file },
          texts: { type: 'array', items: text },
        },
        required: ['art', 'texts'],
      },
      trail: [],
      label: 'post',
      required: true,
    };
    const valid = sourceAt(runs[0]!, '')!;
    expect(accepts(dest, valid)).toBe(true);
    expect(
      accepts(dest, sourceAt({ ...valid.record, files: undefined }, '')!),
    ).toBe(false);
    expect(
      ready(schema, { caption: 2, photos: [image('f1'), image('f2')] }),
    ).toBe(false);
    expect(ready({ type: 'integer' }, 2.5)).toBe(false);
    expect(ready({ enum: [1, 2] }, 3)).toBe(false);
    expect(ready({ type: 'boolean' }, false)).toBe(true);
  });
});
