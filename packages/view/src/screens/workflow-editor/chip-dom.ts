import { normalizeParts, unitsOf, type ValuePart } from './value';

const BLOCKS = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'PRE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
type Piece = { node: Node; index: number; part: ValuePart; start: number; end: number; implicit: boolean };
const newline: ValuePart = { kind: 'text', text: '\n' };

// The text, chip, and line breaks in the DOM are read at the same coordinate. A chip occupies one unit, while each
// character matches the DOM's UTF-16 units.
function scan(root: HTMLElement) {
  const pieces: Piece[] = [];
  let afterBlock = false;
  let messy = false;
  function visit(node: Node, index: number) {
    const element = node instanceof HTMLElement ? node : null;
    const ref = element?.dataset.ref;
    const br = element?.tagName === 'BR';
    const block = !!element && BLOCKS.has(element.tagName);
    const text = node instanceof Text ? node.data : '';
    function add(part: ValuePart, implicit = false) {
      const start = pieces.at(-1)?.end ?? 0;
      pieces.push({ node, index, part, start, end: start + unitsOf(part), implicit });
    }
    const last = pieces.at(-1)?.part;
    if (
      (block || (afterBlock && (text || ref !== undefined))) &&
      last &&
      (last.kind === 'ref' || !last.text.endsWith('\n'))
    ) {
      add(newline, true);
    }
    if (text) add({ kind: 'text', text: text.replace(/\u00a0/g, ' ') });
    else if (ref !== undefined) add({ kind: 'ref', ref });
    else if (br) {
      if (element.dataset.filler === undefined) add(newline);
    } else {
      if (!(node instanceof Text)) messy = true;
      element?.childNodes.forEach(visit);
      if (block) afterBlock = true;
      return;
    }
    afterBlock = false;
  }
  root.childNodes.forEach(visit);
  // The line break the browser places at the end of a block is not included in line breaks.
  if (pieces.at(-1)?.node.nodeName === 'BR') pieces.pop();
  return { pieces, messy };
}

function offsetOf(pieces: Piece[], container: Node, offset: number) {
  const point = document.createRange();
  point.setStart(container, offset);
  for (const { node, index, part, start, implicit } of pieces) {
    if (!implicit && node instanceof Text && node === container) return start + offset;
    if (part.kind === 'ref' && node.contains(container)) return start;
    // The line break created by a block ends just before the start of the element.
    if (point.comparePoint(node.parentNode!, implicit ? index : index + 1) > 0) return start;
  }
  return pieces.at(-1)?.end ?? 0;
}

export function selectionRange(root: HTMLElement, pieces = scan(root).pieces) {
  const selection = root.ownerDocument.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const start = offsetOf(pieces, range.startContainer, range.startOffset);
  return { start, end: range.collapsed ? start : offsetOf(pieces, range.endContainer, range.endOffset) };
}

export function readEditor(root: HTMLElement) {
  const { pieces, messy } = scan(root);
  return { parts: normalizeParts(pieces.map((piece) => piece.part)), range: selectionRange(root, pieces), messy };
}

export function placeCaret(root: HTMLElement, offset: number) {
  const selection = root.ownerDocument.getSelection();
  if (!selection) return;
  for (const { node, index, start, end, implicit } of scan(root).pieces) {
    if (!implicit && node instanceof Text && offset <= end) return selection.collapse(node, offset - start);
    if (offset === start) return selection.collapse(node.parentNode, index);
  }
  const end = root.childNodes.length;
  selection.collapse(root, root.lastChild?.nodeName === 'BR' ? end - 1 : end);
}

export function createChip(ref: string) {
  const chip = document.createElement('span');
  chip.dataset.ref = ref;
  chip.setAttribute('contenteditable', 'false');
  chip.className = 'vf-chip';
  return chip;
}

export function writeParts(
  root: HTMLElement,
  parts: readonly ValuePart[],
  decorate: (chip: HTMLElement, ref: string) => void,
) {
  root.replaceChildren(
    ...parts.map((part) => {
      if (part.kind === 'text') return part.text;
      const chip = createChip(part.ref);
      decorate(chip, part.ref);
      return chip;
    }),
  );
  syncFiller(root, parts);
}

export function syncFiller(root: HTMLElement, parts: readonly ValuePart[]) {
  const last = parts.at(-1);
  const end = root.lastChild;
  if (last && (last.kind === 'ref' || last.text.endsWith('\n'))) {
    if (end?.nodeName === 'BR') return;
    const br = document.createElement('br');
    br.dataset.filler = '';
    root.append(br);
  } else if (end instanceof HTMLElement && end.hasAttribute('data-filler')) end.remove();
}
