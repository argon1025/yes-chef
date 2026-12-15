import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type KeyboardEvent, type Ref } from 'react';
import { cx } from '../../ui';
import { placeCaret, readEditor, selectionRange, syncFiller, writeParts } from './chip-dom';
import { chipAt, partsKey, partsLength, spliceParts, type ValuePart } from './value';

export interface ChipTextInputHandle {
  /**
   * Place a chip at the end of the cursor position (the end of the input field if no input has been typed), then
   * move the cursor to the position right after the chip.
   */
  insertRef(ref: string, replaceAt?: boolean): void;
  focus(): void;
}

interface ChipTextInputProps {
  ref?: Ref<ChipTextInputHandle>;
  id?: string;
  labelledBy: string;
  describedBy?: string;
  invalid?: boolean;
  placeholder?: string;
  onMention?(): void;
  parts: readonly ValuePart[];
  onChange(parts: ValuePart[]): void;
  chipLabel(ref: string): string;
  chipProblem(ref: string): boolean;
  problemTitle: string;
  className?: string;
}

// Text input that shows variables as chips. The browser handles IME composition and DOM editing. Only chip, line
// break, and paste operations work on tokens.
export function ChipTextInput({ ref, parts, onMention, ...props }: ChipTextInputProps) {
  const root = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const caret = useRef<ReturnType<typeof selectionRange>>(null);
  // Invalid drafts remain in the DOM until the parent value changes.
  const shown = useRef<string | null>(null);
  const given = useRef<string | null>(null);

  function decorate(chip: HTMLElement, id: string) {
    const label = props.chipLabel(id);
    if (chip.textContent !== label) chip.textContent = label;
    if (chip.toggleAttribute('data-problem', props.chipProblem(id))) chip.title = props.problemTitle;
    else chip.removeAttribute('title');
  }

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || composing.current) return;
    const key = partsKey(parts);
    const changed = key !== given.current && key !== shown.current;
    given.current = key;
    if (changed) {
      const at = el.ownerDocument.activeElement === el ? selectionRange(el) : null;
      writeParts(el, parts, decorate);
      shown.current = key;
      el.toggleAttribute('data-empty', parts.length === 0);
      if (at) placeCaret(el, Math.min(at.end, partsLength(parts)));
    } else {
      el.querySelectorAll<HTMLElement>('[data-ref]').forEach((chip) => decorate(chip, chip.dataset.ref!));
    }
  });

  function remember() {
    if (root.current && !composing.current) caret.current = selectionRange(root.current) ?? caret.current;
  }

  function publish(el: HTMLElement, next: ValuePart[], at?: number) {
    if (at !== undefined) {
      placeCaret(el, at);
      caret.current = { start: at, end: at };
    }
    el.toggleAttribute('data-empty', next.length === 0);
    const key = partsKey(next);
    if (shown.current === key) return;
    shown.current = key;
    props.onChange(next);
  }

  function commit(el: HTMLElement, input?: InputEvent) {
    const { parts: next, range, messy } = readEditor(el);
    if (messy) writeParts(el, next, decorate);
    else syncFiller(el, next);
    if (range) caret.current = range;
    publish(el, next, messy ? range?.end : undefined);
    // Typing @ at the beginning of a word directly opens the value selector.
    if (!onMention || input?.inputType !== 'insertText' || input.isComposing || (input.data && input.data !== '@'))
      return;
    const at = caret.current?.end;
    const text = next.map((part) => (part.kind === 'text' ? part.text : '\uFFFC')).join('');
    if (at !== undefined && /(?:^|\s)@$/u.test(text.slice(0, at))) onMention();
  }

  function replace(el: HTMLElement, current: ValuePart[], start: number, end: number, insert: ValuePart[] = []) {
    const next = spliceParts(current, start, end, insert);
    writeParts(el, next, decorate);
    publish(el, next, start + partsLength(insert));
  }

  function insert(part: ValuePart, replaceAt = false) {
    const el = root.current;
    if (!el || composing.current) return;
    const { parts: current, range } = readEditor(el);
    const length = partsLength(current);
    const at = part.kind === 'ref' ? caret.current : range;
    const start = Math.min(at?.start ?? length, length);
    if (part.kind === 'ref') el.focus();
    replace(el, current, replaceAt ? Math.max(0, start - 1) : start, Math.min(at?.end ?? length, length), [part]);
  }

  useImperativeHandle(ref, () => ({
    insertRef: (ref, replaceAt) => insert({ kind: 'ref', ref }, replaceAt),
    focus() {
      const el = root.current;
      const at = caret.current?.end;
      el?.focus();
      if (el && at !== undefined) placeCaret(el, at);
    },
  }));

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onBeforeInput = (event: InputEvent) => {
      if (event.inputType.startsWith('format')) event.preventDefault();
    };
    el.addEventListener('beforeinput', onBeforeInput);
    return () => el.removeEventListener('beforeinput', onBeforeInput);
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const { key, currentTarget: el } = event;
    if (key === 'Enter') {
      event.preventDefault();
      return insert({ kind: 'text', text: '\n' });
    }
    if (key !== 'Backspace' && key !== 'Delete') return;
    const { parts: current, range } = readEditor(el);
    if (!range) return;
    let { start, end } = range;
    if (start === end) {
      if (key === 'Backspace') start--;
      if (start < 0 || chipAt(current, start) === undefined) return;
      end = start + 1;
    }
    event.preventDefault();
    replace(el, current, start, end);
  }

  return (
    <div
      ref={root}
      id={props.id}
      role="textbox"
      aria-multiline="true"
      aria-labelledby={props.labelledBy}
      aria-describedby={props.describedBy}
      aria-invalid={props.invalid ? true : undefined}
      aria-placeholder={props.placeholder}
      data-placeholder={props.placeholder}
      contentEditable
      suppressContentEditableWarning
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
      className={cx('w-input vf-editor', props.className)}
      onInput={(event) => {
        if (!composing.current) commit(event.currentTarget, event.nativeEvent as InputEvent);
      }}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={(event) => {
        composing.current = false;
        commit(event.currentTarget);
      }}
      onKeyDown={onKeyDown}
      onKeyUp={remember}
      onMouseUp={remember}
      onSelect={remember}
      onFocus={remember}
      onBlur={remember}
      onPaste={(event) => {
        event.preventDefault();
        if (composing.current) return;
        const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
        if (text !== '') insert({ kind: 'text', text });
      }}
      onDrop={(event) => event.preventDefault()}
    />
  );
}
