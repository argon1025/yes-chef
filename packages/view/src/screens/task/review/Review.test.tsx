import { useState } from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RunRecord } from '@yes-chef/core/api';
import { describe, it, expect, vi } from 'vitest';
import { createQueryClient } from '../../../api';
import { stubFetch } from '../../../test/fetch';
import { renderWithClient } from '../../../test/query';
import { task } from '../../../test/records';
import { Review, type FeedbackDraft } from './Review';

const round = { loop: 'review', number: 2 };
const current: RunRecord = {
  run: 'r2',
  node: 'make',
  nodeName: 'Create',
  round,
  type: 'agent',
  status: 'done',
  result: { caption: 'Today at noon' },
  startedAt: '',
  endedAt: '',
};
const file = {
  id: 'image',
  name: 'Artwork',
  filename: 'poster.png',
  pointer: '/poster',
  mediaType: 'image/png',
  size: 123,
  path: 'output/r2-1/image',
};
const runs: RunRecord[] = [
  {
    ...current,
    run: 'other',
    round: { loop: 'other', number: 2 },
    result: 'Other loop',
  },
  {
    ...current,
    run: 'r1',
    round: { ...round, number: 1 },
    result: { caption: 'Earlier caption' },
  },
  current,
];
const button = (name: string) => screen.getByRole('button', { name });
const field = () => screen.getByRole('textbox', { name: '코멘트 작성' });
const viewer = () => within(screen.getByRole('region', { name: '미리보기' }));
const send = () => userEvent.click(button('피드백 보내고 다시 실행'));
function whole(message: string, save = true) {
  fireEvent.click(button('항목에 코멘트 남기기'));
  note(message, save);
}
function note(message: string, save = true) {
  fireEvent.change(field(), { target: { value: message } });
  if (save) fireEvent.keyDown(field(), { key: 'Enter' });
}

function open(records = runs, handlers: Parameters<typeof stubFetch>[0] = {}) {
  const requests = stubFetch({
    'POST /api/tasks/t1/review': task(),
    ...handlers,
  });
  function Fixture() {
    const [draft, change] = useState<FeedbackDraft>({
      run: 'inspect',
      targets: [],
      instruction: '',
    });
    return (
      <Review
        task="t1"
        round={round}
        request={{ start: 'make', question: 'Try again?' }}
        runs={records}
        draft={draft}
        change={change}
      />
    );
  }
  renderWithClient(<Fixture />, createQueryClient());
  return () => requests.find((r) => r.method === 'POST')?.body;
}

function selectText(start: Node, from: number, end: Node, to: number) {
  const range = document.createRange();
  range.setStart(start, from);
  range.setEnd(end, to);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent.mouseUp(start.parentElement!);
}

describe('Review', () => {
  it('shows only this pass of this loop and moves on with one action when there is no feedback', async () => {
    const posted = open();
    expect(screen.getByText('Today at noon')).toBeVisible();
    expect(screen.queryByText('Earlier caption')).toBeNull();
    expect(screen.queryByText('Other loop')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: '결과 확정' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: '피드백 보내고 다시 실행' }),
    ).toBeNull();
    expect(screen.queryByRole('textbox', { name: '코멘트 작성' })).toBeNull();
    await userEvent.click(button('검토 완료'));
    await waitFor(() =>
      expect(posted()).toEqual({ run: 'inspect', action: 'finish' }),
    );
  });

  it('starts on content without hiding scalar fields or changing the order', async () => {
    const posted = open([
      {
        ...current,
        result: { round: 1, empty: null, caption: 'A title', enabled: false },
      },
    ]);
    expect(button('caption 열기')).toHaveAttribute('aria-current', 'true');
    const rail = screen.getByRole('navigation', { name: '결과물 4개' });
    expect(
      within(rail)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['round 열기', 'empty 열기', 'caption 열기', 'enabled 열기']);
    await userEvent.click(button('round 열기'));
    whole('Next pass');
    await userEvent.click(button('enabled 열기'));
    whole('Turn it on');
    await send();
    await waitFor(() =>
      expect(posted()).toMatchObject({
        input: {
          targets: [
            { ref: { path: '/round' }, message: 'Next pass' },
            { ref: { path: '/enabled' }, message: 'Turn it on' },
          ],
        },
      }),
    );
  });

  it('supports overlapping quotes, edits and a comment on the entire result without another view', async () => {
    const posted = open();
    const preview = screen.getByText('Today at noon');
    selectText(preview.firstChild!, 9, preview.firstChild!, 13);
    expect(field()).toHaveFocus();
    note('Change time');
    selectText(
      preview.firstChild!,
      6,
      preview.querySelector('mark')!.firstChild!,
      4,
    );
    note('Use the local time');
    expect(preview).toHaveTextContent('Today at noon');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(viewer().queryByText('Change time')).toBeNull();
    await userEvent.click(button('caption · Change time'));
    expect(viewer().getByText('Change time')).toBeVisible();
    expect(viewer().queryByText('Use the local time')).toBeNull();
    await userEvent.click(button('코멘트 1 수정'));
    expect(field()).toHaveValue('Change time');
    note('Use 9 AM', false);
    await userEvent.click(button('저장'));
    whole('Discard');
    await userEvent.click(button('caption · Discard'));
    await userEvent.click(button('코멘트 3 삭제'));
    whole('Keep the tone');
    fireEvent.change(screen.getByRole('textbox', { name: '요청 내용' }), {
      target: { value: 'Update copy' },
    });
    expect(screen.queryByRole('button', { name: '검토 완료' })).toBeNull();
    await send();
    const ref = { runID: 'r2', path: '/caption' };
    await waitFor(() =>
      expect(posted()).toEqual({
        run: 'inspect',
        action: 'repeat',
        input: {
          instruction: 'Update copy',
          targets: [
            {
              ref,
              location: { kind: 'text', start: 9, end: 13, quote: 'noon' },
              message: 'Use 9 AM',
            },
            {
              ref,
              location: { kind: 'text', start: 6, end: 13, quote: 'at noon' },
              message: 'Use the local time',
            },
            { ref, message: 'Keep the tone' },
          ],
        },
      }),
    );
  });

  it('deletes an earlier comment without losing an edit, then clears all feedback before finishing', async () => {
    const posted = open();
    whole('Before');
    whole('After');
    await userEvent.click(button('caption · Before'));
    await userEvent.click(button('이전 코멘트'));
    await userEvent.click(button('코멘트 2 수정'));
    note('Reworded', false);
    await userEvent.click(button('코멘트 삭제 · caption · Before'));
    expect(field()).toHaveValue('Reworded');
    await userEvent.click(button('저장'));
    await userEvent.click(button('caption · Reworded'));
    expect(viewer().getByText('Reworded')).toBeVisible();
    expect(screen.queryByText('After')).toBeNull();
    await userEvent.click(button('코멘트 1 삭제'));
    expect(
      screen.queryByRole('button', { name: '피드백 보내고 다시 실행' }),
    ).toBeNull();
    await userEvent.click(button('검토 완료'));
    await waitFor(() =>
      expect(posted()).toEqual({ run: 'inspect', action: 'finish' }),
    );
  });

  it('keeps pin, region and unanchored comments together on one image and isolates the next file', async () => {
    const posted = open([
      {
        ...current,
        result: { poster: {}, cover: {} },
        files: [file, { ...file, id: 'other', pointer: '/cover' }],
      },
    ]);
    expect(button('Artwork · poster 열기')).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(button('Artwork · cover 열기')).toBeVisible();
    const canvas = screen.getByRole('img', {
      name: 'Artwork · poster',
    }).parentElement!;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(20, 10, 200, 100),
    );
    function pointer(kind: string, x: number, y: number) {
      fireEvent(
        canvas,
        new MouseEvent(kind, {
          clientX: x + 20,
          clientY: y + 10,
          bubbles: true,
          button: 0,
        }),
      );
    }
    pointer('pointerdown', 100, 50);
    pointer('pointerup', 101, 51);
    note('Add sparkle');
    pointer('pointerdown', 150, 75);
    pointer('pointermove', 50, 25);
    pointer('pointerup', 50, 25);
    note('More contrast');
    await userEvent.click(button('코멘트 1 보기'));
    expect(button('코멘트 1 보기')).toHaveAttribute('aria-pressed', 'true');
    expect(viewer().getByText('Add sparkle')).toBeVisible();
    expect(viewer().queryByText('More contrast')).toBeNull();
    whole('Keep the style', false);
    await userEvent.click(button('다음 결과물'));
    expect(viewer().queryByText('More contrast')).toBeNull();
    expect(screen.queryByRole('textbox', { name: '코멘트 작성' })).toBeNull();
    expect(screen.queryByRole('button', { name: '코멘트 1 보기' })).toBeNull();
    whole('Second file');
    await userEvent.click(button('Artwork · cover · Second file'));
    expect(button('코멘트 1 수정')).toBeVisible();
    await userEvent.click(button('Artwork · poster · Keep the style'));
    expect(button('Artwork · poster 열기')).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(viewer().getByText('Keep the style')).toBeVisible();
    expect(viewer().queryByText('Second file')).toBeNull();
    expect(screen.getByRole('group', { name: '코멘트 총 4개' })).toBeVisible();
    expect(screen.getAllByRole('region', { name: '미리보기' })).toHaveLength(1);
    await send();
    const ref = { runID: 'r2', path: '/poster' };
    await waitFor(() =>
      expect(posted()).toMatchObject({
        input: {
          targets: [
            {
              ref,
              location: { kind: 'point', x: 0.5, y: 0.5 },
              message: 'Add sparkle',
            },
            {
              ref,
              location: {
                kind: 'area',
                x: 0.25,
                y: 0.25,
                width: 0.5,
                height: 0.5,
              },
              message: 'More contrast',
            },
            { ref, message: 'Keep the style' },
            { ref: { runID: 'r2', path: '/cover' }, message: 'Second file' },
          ],
        },
      }),
    );
    expect(posted()).not.toHaveProperty('input.data');
  });

  it('allows IME input, multiline text and a final unsaved draft on an exact array pointer', async () => {
    const posted = open([
      {
        ...current,
        result: { rows: [{ '0': 'First label' }, { '0': 'Second label' }] },
      },
    ]);
    await userEvent.click(button('rows[2] / 0 열기'));
    whole('Still editing', false);
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
    fireEvent.keyDown(field(), { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true });
    expect(field()).toHaveValue('Still editing');
    note('First line\nSecond line', false);
    await send();
    await waitFor(() =>
      expect(posted()).toMatchObject({
        input: {
          targets: [
            {
              ref: { runID: 'r2', path: '/rows/1/0' },
              message: 'First line\nSecond line',
            },
          ],
        },
      }),
    );
  });

  it('selects a repeated phrase across formatting without switching from rendered Markdown', async () => {
    const source = '# Noon\n\nNoon at **Noon** today.';
    const posted = open(
      [
        {
          ...current,
          result: { poster: {} },
          files: [
            { ...file, filename: 'draft.md', mediaType: 'text/markdown' },
          ],
        },
      ],
      {
        'GET /api/tasks/t1/workspace/file?path=output%2Fr2-1%2Fimage': () =>
          new Response(source),
      },
    );
    const preview = within(screen.getByRole('region', { name: '미리보기' }));
    const heading = await preview.findByRole('heading', { name: 'Noon' });
    const strong = preview.getByText('Noon', { selector: 'strong span' });
    const last = strong.firstChild!;
    selectText(last, 0, last, 4);
    note('Last occurrence');
    expect(heading.querySelector('mark')).toBeNull();
    expect(strong.querySelector('mark')).toHaveTextContent('Noon');
    const p = strong.closest('p')!;
    selectText(
      p.firstElementChild!.firstChild!,
      5,
      p.lastElementChild!.firstChild!,
      6,
    );
    note('Explain time zone');
    await send();
    await waitFor(() =>
      expect(posted()).toMatchObject({
        input: {
          targets: [
            { location: { kind: 'text', start: 18, end: 22, quote: 'Noon' } },
            {
              location: {
                kind: 'text',
                start: 13,
                end: 30,
                quote: 'at **Noon** today',
              },
            },
          ],
        },
      }),
    );
  });

  it('keeps the word after an entity or a Markdown escape independently selectable', async () => {
    const source = 'Before &amp; after \\* done';
    const posted = open(
      [
        {
          ...current,
          result: { poster: {} },
          files: [
            { ...file, filename: 'draft.md', mediaType: 'text/markdown' },
          ],
        },
      ],
      {
        'GET /api/tasks/t1/workspace/file?path=output%2Fr2-1%2Fimage': () =>
          new Response(source),
      },
    );
    const preview = screen.getByRole('region', { name: '미리보기' });
    await waitFor(() =>
      expect(preview).toHaveTextContent('Before & after * done'),
    );
    function select(word: string) {
      const nodes = document.createTreeWalker(
        preview.querySelector('p')!,
        NodeFilter.SHOW_TEXT,
      );
      for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
        const from = node.textContent!.indexOf(word);
        if (from < 0) continue;
        selectText(node, from, node, from + word.length);
        return;
      }
      throw new Error('Missing text ' + word);
    }
    select('after');
    note('First');
    select('done');
    note('Second');
    select('&');
    note('Entity');
    await send();
    const targets = ['after', 'done', '&amp;'].map((quote) => {
      const start = source.indexOf(quote);
      return {
        location: { kind: 'text', start, end: start + quote.length, quote },
      };
    });
    await waitFor(() => expect(posted()).toMatchObject({ input: { targets } }));
  });

  it('uses one composer for the whole pass and never sends on an empty Enter or during IME input', async () => {
    const posted = open();
    const input = screen.getByRole('textbox', { name: '요청 내용' });
    expect(screen.queryByRole('button', { name: '메모' })).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    whole('Please keep the photo');
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: ' Shorten the copy ' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(posted()).toBeUndefined();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(posted()).toEqual({
        run: 'inspect',
        action: 'repeat',
        input: {
          instruction: 'Shorten the copy',
          targets: [
            {
              ref: { runID: 'r2', path: '/caption' },
              message: 'Please keep the photo',
            },
          ],
        },
      }),
    );
  });

  it('opens a marked cell from a chip and preserves a different draft when deleting that chip', async () => {
    const posted = open(
      [
        {
          ...current,
          result: { poster: {} },
          files: [{ ...file, filename: 'data.csv', mediaType: 'text/csv' }],
        },
      ],
      {
        'GET /api/tasks/t1/workspace/file?path=output%2Fr2-1%2Fimage': () =>
          new Response('day,hour\nFriday,09:00'),
      },
    );
    const cell = await screen.findByRole('button', { name: /2행 2열.*09:00/ });
    await userEvent.click(cell);
    note('Change the hour');
    await userEvent.click(button('Artwork · Change the hour'));
    expect(cell).toHaveAttribute('aria-pressed', 'true');
    expect(viewer().getByText('Change the hour')).toBeVisible();
    await userEvent.click(cell);
    expect(viewer().queryByText('Change the hour')).toBeNull();
    whole('Check all rows', false);
    await userEvent.click(button('코멘트 삭제 · Artwork · Change the hour'));
    expect(field()).toHaveValue('Check all rows');
    await send();
    await waitFor(() =>
      expect(posted()).toMatchObject({
        input: {
          targets: [
            {
              ref: { runID: 'r2', path: '/poster' },
              message: 'Check all rows',
            },
          ],
        },
      }),
    );
  });

  it('previews Markdown in the shared composer and submits the instruction alone', async () => {
    const posted = open([]);
    const tools = within(screen.getByRole('group', { name: '마크다운 서식' }));
    const input = screen.getByRole('textbox', { name: '요청 내용' });
    expect(screen.getAllByRole('textbox')).toEqual([input]);
    expect(tools.queryByRole('button', { name: /JSON/ })).toBeNull();
    fireEvent.change(input, { target: { value: 'Update **the title**' } });
    await userEvent.click(tools.getByRole('button', { name: '미리보기' }));
    expect(
      await screen.findByText('the title', { selector: 'strong' }),
    ).toBeVisible();
    await userEvent.click(tools.getByRole('button', { name: '편집' }));
    expect(input).toHaveValue('Update **the title**');
    await send();
    await waitFor(() =>
      expect(posted()).toEqual({
        run: 'inspect',
        action: 'repeat',
        input: { instruction: 'Update **the title**' },
      }),
    );
  });
});
