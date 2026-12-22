import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';

export function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches('input,textarea,select'));
}

// Nested views handle Escape before it reaches the enclosing workflow.
export function useEscape(handler: (event: KeyboardEvent) => void | false, { enabled = true, capture = false } = {}) {
  const onEscape = useEffectEvent(handler);
  useEffect(() => {
    if (!enabled) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (event.target instanceof Element && event.target.closest('[role="menu"], [role="dialog"]')) return;
      if (onEscape(event) !== false) event.preventDefault();
    }
    document.addEventListener('keydown', escape, capture);
    return () => document.removeEventListener('keydown', escape, capture);
  }, [enabled, capture]);
}

export function useOutside(open: boolean, dismiss: () => void, ignore?: RefObject<HTMLElement | null>) {
  const root = useRef<HTMLDivElement>(null);
  const outside = useEffectEvent((event: PointerEvent) => {
    const target = event.target;
    if (target instanceof Node && !root.current?.contains(target) && !ignore?.current?.contains(target)) dismiss();
  });
  useEffect(() => {
    if (!open) return;
    const listener = (event: PointerEvent) => outside(event);
    window.addEventListener('pointerdown', listener);
    return () => window.removeEventListener('pointerdown', listener);
  }, [open]);
  return root;
}

// Clicking outside or using Tab moves focus to the next element, while pressing Escape or selecting an item
// returns focus to the button.
export function usePopup(role: 'menu' | 'dialog') {
  const [open, setOpen] = useState(false);
  const root = useOutside(open, () => setOpen(false));
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    const node = panel.current;
    if (open && node) (node.querySelector<HTMLButtonElement>('button:enabled') ?? node).focus();
  }, [open]);
  const close = (focus = true) => {
    setOpen(false);
    if (focus) button.current?.focus();
  };
  function onKeyDown(e: ReactKeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      close();
    }
  }
  const trigger = {
    ref: button,
    'aria-haspopup': role,
    'aria-expanded': open,
    'aria-controls': open ? id : undefined,
    onClick: () => setOpen(!open),
    onKeyDown: (e: ReactKeyboardEvent) => {
      if (role === 'menu' && e.key === 'ArrowDown' && !open) {
        e.preventDefault();
        setOpen(true);
      }
    },
  };
  const container = {
    ref: root,
    onBlur(event: FocusEvent<HTMLDivElement>) {
      if (role === 'dialog' && !event.currentTarget.contains(event.relatedTarget)) close(false);
    },
  };
  return { container, open, close, trigger, panel: { id, role, ref: panel, tabIndex: -1, onKeyDown } };
}
