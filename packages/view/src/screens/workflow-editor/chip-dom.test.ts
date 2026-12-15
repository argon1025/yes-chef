import { describe, expect, it } from 'vitest';
import {
  createChip,
  placeCaret,
  readEditor,
  selectionRange,
  syncFiller,
  writeParts,
} from './chip-dom';
import type { ValuePart } from './value';

const text = (value: string): ValuePart => ({ kind: 'text', text: value });
const chip = (ref: string): ValuePart => ({ kind: 'ref', ref });

function editor(html = ''): HTMLElement {
  const root = document.createElement('div');
  root.setAttribute('contenteditable', 'true');
  root.innerHTML = html;
  document.body.replaceChildren(root);
  return root;
}

const decorate = (element: HTMLElement, ref: string) => {
  element.textContent = `[${ref}]`;
};

const readParts = (root: HTMLElement) => readEditor(root).parts;

describe('readEditor', () => {
  it('reads text node and chip sequentially', () => {
    const root = editor();
    root.append('Result: ', createChip('n1.summary'), ' 끝');
    expect(readParts(root)).toEqual([
      text('Result: '),
      chip('n1.summary'),
      text(' 끝'),
    ]);
  });

  it('end <br> is not a line break, middle <br> is a line break', () => {
    expect(readParts(editor('<br>'))).toEqual([]);
    expect(readParts(editor('a<br>'))).toEqual([text('a')]);
    expect(readParts(editor('a<br><br>'))).toEqual([text('a\n')]);
    expect(readParts(editor('a<br>b'))).toEqual([text('a\nb')]);
  });

  it('reads block and styling as browser displays them', () => {
    expect(readParts(editor('a<div>b</div><div>c</div>'))).toEqual([
      text('a\nb\nc'),
    ]);
    expect(readParts(editor('<div>a</div><div><br></div>'))).toEqual([
      text('a\n'),
    ]);
    expect(readParts(editor('<b>굵</b>게'))).toEqual([text('굵게')]);
  });

  it('whitespace without line break is read as normal whitespace', () => {
    expect(readParts(editor('a b'))).toEqual([text('a b')]);
  });

  it('ignores trailing <br>', () => {
    const root = editor();
    writeParts(root, [text('a'), chip('n1')], decorate);
    expect(root.lastChild?.nodeName).toBe('BR');
    expect(readParts(root)).toEqual([text('a'), chip('n1')]);
  });
});

describe('writeParts', () => {
  it('writes flat, appends trailing <br> if end is chip or line break', () => {
    const root = editor();
    writeParts(root, [text('a\n')], decorate);
    expect(root.innerHTML).toBe('a\n<br data-filler="">');
    writeParts(root, [chip('n1'), text('b')], decorate);
    expect(root.innerHTML).toBe(
      '<span data-ref="n1" contenteditable="false" class="vf-chip">[n1]</span>b',
    );
    expect(readEditor(root).messy).toBe(false);
    expect(readEditor(editor('a<div>b</div>')).messy).toBe(true);
  });

  it('matches padding: adds if needed, removes if not needed', () => {
    const root = editor();
    writeParts(root, [chip('n1')], decorate);
    // When typing text before a chip (before the base), the need for a base is eliminated.
    root.insertBefore(document.createTextNode('x'), root.lastChild);
    expect(readParts(root)).toEqual([chip('n1'), text('x')]);
    syncFiller(root, readParts(root));
    expect(root.lastChild?.nodeName).toBe('#text');
    // If a line ends with a line break, it is reattached.
    (root.lastChild as Text).data = 'x\n';
    syncFiller(root, readParts(root));
    expect(root.lastChild?.nodeName).toBe('BR');
    // The line break inserted by the browser is also considered a base, so no additional one is added.
    const browser = editor('a\n<br>');
    syncFiller(browser, readParts(browser));
    expect(browser.querySelectorAll('br')).toHaveLength(1);
    expect(readParts(browser)).toEqual([text('a\n')]);
  });
});

describe('positions cursor', () => {
  it('reads reverse selection spanning style and block as same document coordinate', () => {
    const root = editor(
      '가<b>나</b><div><span data-ref="k">이름</span>다라</div><br>',
    );
    document
      .getSelection()!
      .setBaseAndExtent(
        root.querySelector('div')!.lastChild!,
        1,
        root.querySelector('b')!.firstChild!,
        0,
      );
    expect(readEditor(root)).toEqual({
      parts: [text('가나\n'), chip('k'), text('다라')],
      range: { start: 1, end: 5 },
      messy: true,
    });
  });

  it('counts characters and chips one by one to determine cursor position', () => {
    const root = editor();
    writeParts(root, [text('ab'), chip('n1'), text('cd')], decorate);
    for (const offset of [0, 1, 2, 3, 4, 5]) {
      placeCaret(root, offset);
      expect(selectionRange(root)).toEqual({ start: offset, end: offset });
    }
  });

  it('keeps input outside of the field unreads', () => {
    const root = editor('ab');
    const outside = document.createElement('p');
    outside.textContent = 'x';
    document.body.append(outside);
    document.getSelection()!.collapse(outside.firstChild, 0);
    expect(selectionRange(root)).toBeNull();
  });

  it('senses spacing between elements like chips and ends', () => {
    const root = editor();
    writeParts(root, [chip('a'), chip('b')], decorate);
    document.getSelection()!.collapse(root, 1);
    expect(selectionRange(root)).toEqual({ start: 1, end: 1 });
    placeCaret(root, 2);
    expect(selectionRange(root)).toEqual({ start: 2, end: 2 });
  });
});
