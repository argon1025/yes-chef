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
import {
  accepts,
  editValue,
  materialize,
  ready,
  selectionOptions,
  updateDraft,
} from './model';
import { resultItems, sourceAt, sourceItems } from '../results/source';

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
async function openFilters() {
  const toggle = button('결과 필터');
  if (toggle.getAttribute('aria-expanded') === 'false')
    await userEvent.click(toggle);
}
async function filterRound(number: number) {
  await openFilters();
  const rounds = screen.getByRole('combobox', { name: '전체 회차' });
  await userEvent.selectOptions(
    rounds,
    within(rounds).getByRole('option', { name: number + '회차' }),
  );
}

describe('Compose', () => {
  it('opens the chooser and preview in place and restores the filter and focus one level at a time', async () => {
    const requests = open(runs, schema);
    expect(screen.queryByRole('region', { name: '실행 결과' })).toBeNull();
    await userEvent.click(button('caption 선택하기'));
    await filterRound(2);
    expect(
      screen.queryByRole('button', { name: 'Card · card.png 열기' }),
    ).toBeNull();
    await userEvent.click(button('texts[1] → caption'));
    expect(screen.queryByRole('region', { name: '실행 결과' })).toBeNull();
    await userEvent.click(button('photos 선택하기'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'photos 선택' })).toBeVisible();
    expect(button('작업으로 돌아가기')).toHaveFocus();
    expect(screen.queryByRole('button', { name: '결과 확정' })).toBeNull();
    expect(screen.queryByRole('region', { name: '결과 선택' })).toBeNull();
    await filterRound(2);
    await userEvent.click(button('Card · card.png 열기'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Create' })).toBeVisible();
    expect(button('목록으로 돌아가기')).toBeVisible();
    expect(screen.queryByRole('button', { name: '선택 완료' })).toBeNull();
    expect(screen.queryByRole('region', { name: '결과 선택' })).toBeNull();
    const page = within(screen.getByRole('region', { name: '미리보기' }));
    expect(page.getByRole('img', { name: 'Card · card.png' })).toHaveAttribute(
      'src',
      '/api/tasks/t1/workspace/file?path=output%2Ff2%2Fcard.png',
    );
    expect(screen.queryByRole('textbox', { name: '코멘트 작성' })).toBeNull();
    expect(page.queryByText('Copy 2')).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: '미리보기' })).toBeNull();
    expect(button('결과 필터')).toHaveAccessibleDescription('2회차');
    expect(button('Card · card.png 열기')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(button('결과 필터')).toHaveFocus();
    expect(button('결과 필터')).toHaveTextContent('2회차');
    expect(screen.queryByRole('combobox')).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button('photos 선택하기')).toHaveFocus();
    expect(screen.getByDisplayValue('Copy 2')).toBeVisible();
    expect(requests).toHaveLength(0);
  });

  it('combines three rounds with identical filenames and persists the chosen order', async () => {
    const requests = open(runs, schema);
    expect(screen.queryByRole('button', { name: '검토 완료' })).toBeNull();
    expect(screen.queryByText('필수 0 / 2')).toBeNull();
    await userEvent.click(button('caption 선택하기'));
    expect(button('결과 필터')).toHaveAttribute('aria-expanded', 'false');
    await filterRound(3);
    await userEvent.click(button('texts[1] → caption'));
    expect(screen.getByDisplayValue('Copy 3')).toBeVisible();
    expect(button('결과 확정')).toBeDisabled();
    await userEvent.click(button('photos 선택하기'));
    expect(button('결과 필터')).toHaveAttribute('aria-expanded', 'false');
    await filterRound(1);
    await userEvent.click(button('Card · card.png → photos'));
    expect(screen.getByText('1개 선택됨')).toBeVisible();
    expect(screen.getByText('최소 2개')).toBeVisible();
    expect(button('선택 완료')).toBeDisabled();
    await filterRound(2);
    await userEvent.click(button('Card · card.png → photos'));
    expect(screen.getByText('2개 선택됨')).toBeVisible();
    expect(button('선택 완료')).toBeEnabled();
    await filterRound(3);
    expect(button('Card · card.png → photos')).toBeDisabled();
    await userEvent.click(button('선택 완료'));
    await userEvent.click(button('photos [2] 위로 이동'));
    const chosen = within(screen.getByRole('region', { name: '결과 선택' }));
    expect(chosen.getAllByTitle(/회차 · Create/).map((e) => e.title)).toEqual([
      '2회차 · Create',
      '1회차 · Create',
    ]);
    await userEvent.click(
      chosen.getAllByRole('button', { name: 'Card · card.png 열기' })[0]!,
    );
    const preview = within(screen.getByRole('region', { name: '미리보기' }));
    expect(
      preview.getByRole('navigation', { name: '결과물 2개' }),
    ).toBeVisible();
    expect(preview.queryByText('Copy 2')).toBeNull();
    expect(
      preview.getByRole('img', { name: 'Card · card.png' }),
    ).toHaveAttribute('src', expect.stringContaining('f2%2Fcard.png'));
    await userEvent.click(preview.getByRole('button', { name: '다음 결과물' }));
    expect(
      screen.getByText('1회차', { selector: 'header > span' }),
    ).toBeVisible();
    expect(
      preview.getByRole('img', { name: 'Card · card.png' }),
    ).toHaveAttribute('src', expect.stringContaining('f1%2Fcard.png'));
    await userEvent.click(button('작업으로 돌아가기'));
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
    await userEvent.click(button('photos 선택하기'));
    const picker = within(screen.getByRole('region', { name: '실행 결과' }));
    expect(picker.queryByRole('combobox')).toBeNull();
    await openFilters();
    const nodes = picker.getByRole('combobox', { name: '전체 노드' });
    const candidates = () =>
      picker.getAllByRole('button', { name: 'Card · card.png → photos' });
    expect(candidates()).toHaveLength(4);
    await filterRound(2);
    expect(candidates()).toHaveLength(2);
    await userEvent.selectOptions(nodes, 'Body');
    await userEvent.click(button('결과 필터'));
    expect(button('결과 필터')).toHaveTextContent('2회차 · Body');
    expect(candidates()).toHaveLength(1);
    await userEvent.click(button('Card · card.png → photos'));
    await openFilters();
    await userEvent.click(button('필터 해제'));
    expect(button('결과 필터')).toHaveAttribute('aria-expanded', 'false');
    expect(candidates()).toHaveLength(4);
    expect(screen.getByText('1개 선택됨')).toBeVisible();
    await filterRound(2);
    await userEvent.selectOptions(
      picker.getByRole('combobox', { name: '전체 노드' }),
      'Cover',
    );
    expect(button('Card · card.png → photos')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await filterRound(1);
    await userEvent.click(button('Card · card.png → photos'));
    await userEvent.click(button('선택 완료'));
    const chosen = within(screen.getByRole('region', { name: '결과 선택' }));
    expect(chosen.getAllByTitle(/회차 · /).map((e) => e.title)).toEqual([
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

  it('hides the filter when there is only one round and one node', async () => {
    open([record(1)], photos);
    await userEvent.click(button('선택하기'));
    expect(screen.queryByRole('button', { name: '결과 필터' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(button('Card · card.png → 결과 선택')).toBeVisible();
  });

  it('keeps a pre-loop selection when the active filters have no matching runs', async () => {
    open(
      [
        { ...record(1), round: undefined, node: 'upload', nodeName: 'Upload' },
        record(2),
      ],
      photos,
    );
    await userEvent.click(button('선택하기'));
    await openFilters();
    const rounds = screen.getByRole('combobox', { name: '전체 회차' });
    await userEvent.selectOptions(rounds, '반복 전');
    await userEvent.click(button('Card · card.png → 결과 선택'));
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '전체 노드' }),
      'Create',
    );
    expect(
      screen.getByText('선택한 회차와 노드에 해당하는 결과가 없습니다.'),
    ).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(button('결과 필터')).toHaveAccessibleDescription('반복 전 · Create');
    await openFilters();
    await userEvent.click(button('필터 해제'));
    expect(
      screen.getAllByRole('button', { name: 'Card · card.png → 결과 선택' }),
    ).toHaveLength(2);
    expect(
      screen.getByRole('button', {
        name: 'Card · card.png → 결과 선택',
        pressed: true,
      }),
    ).toHaveAccessibleDescription('선택 순서 1번');
  });

  it('uses a compact round selector for long histories and preserves the draft between rounds', async () => {
    open([...runs, record(4), record(5)], photos);
    await userEvent.click(button('선택하기'));
    await openFilters();
    const filter = screen.getByRole('combobox', { name: '전체 회차' });
    await userEvent.selectOptions(
      filter,
      screen.getByRole('option', { name: '5회차' }),
    );
    await userEvent.click(button('Card · card.png → 결과 선택'));
    await userEvent.selectOptions(
      filter,
      screen.getByRole('option', { name: '1회차' }),
    );
    await userEvent.click(button('Card · card.png → 결과 선택'));
    await userEvent.click(button('선택 완료'));
    expect(
      screen.getAllByTitle(/회차 · Create/).map((item) => item.title),
    ).toEqual(['5회차 · Create', '1회차 · Create']);
  });

  it('keeps pending changes local across rounds and preview, then discards them on back', async () => {
    const requests = open(runs, photos);
    const choose = () => button('선택하기');
    await userEvent.click(choose());
    await filterRound(1);
    await userEvent.click(button('Card · card.png → 결과 선택'));
    await filterRound(2);
    await userEvent.click(button('Card · card.png 열기'));
    await userEvent.click(button('이 항목 선택'));
    await userEvent.click(button('선택 완료'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button('결과 확정')).toBeEnabled();
    await userEvent.click(choose());
    const picker = within(screen.getByRole('region', { name: '실행 결과' }));
    expect(picker.queryByRole('searchbox')).toBeNull();
    expect(picker.queryByRole('button', { name: '선택한 항목만' })).toBeNull();
    expect(
      picker.getAllByRole('button', {
        pressed: true,
        name: 'Card · card.png → 결과 선택',
      }),
    ).toHaveLength(2);
    await filterRound(2);
    expect(button('Card · card.png → 결과 선택')).toHaveAccessibleDescription(
      '선택 순서 2번',
    );
    await userEvent.click(button('Card · card.png → 결과 선택'));
    expect(screen.getByText('1개 선택됨')).toBeVisible();
    await userEvent.click(button('작업으로 돌아가기'));
    await waitFor(() => expect(choose()).toHaveFocus());
    expect(requests).toHaveLength(0);
    await userEvent.click(button('결과 확정'));
    await waitFor(() =>
      expect(requests[0]?.body).toEqual({
        run: 'pick',
        draft: { items: [photo(1), photo(2)] },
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
    await userEvent.click(button('선택하기'));
    await filterRound(1);
    await userEvent.click(button('words[2] → 결과 선택'));
    await filterRound(2);
    await userEvent.click(button('words[2] → 결과 선택'));
    await userEvent.click(button('words → 결과 선택'));
    expect(screen.getByText('3개 선택됨')).toBeVisible();
    expect(button('words → 결과 선택')).toHaveTextContent('모두 해제');
    await filterRound(3);
    expect(button('words[1] → 결과 선택')).toBeDisabled();
    expect(button('words → 결과 선택')).toBeDisabled();
    await filterRound(2);
    await userEvent.click(button('words → 결과 선택'));
    expect(screen.getByText('1개 선택됨')).toBeVisible();
    await filterRound(3);
    await userEvent.click(button('words → 결과 선택'));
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

  it('chooses each field separately even when one result could replace the entire form', async () => {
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
    await userEvent.click(button('caption 선택하기'));
    expect(
      screen.queryByRole('button', { name: /cover.*→ caption/ }),
    ).toBeNull();
    expect(button('details / caption → caption')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: '실행 결과' })).toBeNull();
    const header = screen
      .getByRole('region', { name: '결과 선택' })
      .querySelector('header')!;
    expect(within(header).getAllByRole('button')).toEqual([
      button('JSON 보기'),
    ]);
    await userEvent.click(button('caption 선택하기'));
    await userEvent.click(button('details / caption → caption'));
    expect(screen.getByText('선택한 파일 없음')).toBeVisible();
    await userEvent.click(button('cover 선택하기'));
    await userEvent.click(button('Card · card.png → cover'));
    expect(button('cover 선택하기')).toHaveFocus();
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

  it('keeps each field action by its label before and after choosing a file', async () => {
    const single = {
      type: 'object',
      properties: { cover: file },
      required: ['cover'],
    };
    open(
      [
        {
          ...record(1),
          result: { cover: image('f1') },
          files: record(1).files!.map((f) => ({ ...f, pointer: '/cover' })),
        },
      ],
      single,
    );
    const field = screen
      .getByText('cover', { selector: 'dt span' })
      .closest('dt')!.parentElement!;
    const trigger = within(field).getByRole('button', {
      name: 'cover 선택하기',
    });
    expect(trigger).toHaveTextContent('선택하기');
    expect(within(field).getByText('선택한 파일 없음')).toBeVisible();
    expect(button('JSON 보기')).toBeVisible();
    await userEvent.click(trigger);
    await userEvent.click(button('Card · card.png → cover'));
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveTextContent('선택하기');
    expect(within(field).getByText('Card · card.png')).toBeVisible();
    expect(within(field).queryByText('선택한 파일 없음')).toBeNull();
    expect(button('결과 확정')).toBeEnabled();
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
    await userEvent.click(button('title 선택하기'));
    await openFilters();
    expect(screen.queryByRole('combobox', { name: '전체 회차' })).toBeNull();
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: '전체 노드' }),
      'Title',
    );
    expect(screen.queryByText('Body suggestion')).toBeNull();
    await userEvent.click(button('Title → title'));
    await userEvent.click(button('body 선택하기'));
    await openFilters();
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
  it('keeps escaped file paths distinct from siblings when choosing an entire group', () => {
    const entry = record(1);
    const data = {
      ...entry,
      result: { 'art/cover~': [image('f1')], art: 'Other' },
      files: [{ ...entry.files![0]!, pointer: '/art~1cover~0/0' }],
    };
    const sources = resultItems([data], 'all');
    expect(sources.map((source) => source.ref.path)).toEqual([
      '',
      '/art~1cover~0',
      '/art~1cover~0/0',
      '/art',
    ]);
    const group = sources[1]!;
    const photo = sources[2]!;
    expect(sourceItems(group)).toEqual([photo]);
    const dest = { schema: photos, label: 'Photos', trail: [], required: true };
    const other = { ref: { runID: 'r2', path: photo.ref.path } };
    const [add] = selectionOptions(dest, [other], [group]);
    expect(add!.next()).toEqual({ items: [other, { ref: photo.ref }] });
    const [remove] = selectionOptions(
      dest,
      [other, { ref: photo.ref }],
      [group],
    );
    expect(remove!.next()).toEqual({ items: [other] });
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
