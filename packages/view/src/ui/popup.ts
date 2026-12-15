import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';

export function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches('input,textarea,select'));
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
  function onKeyDown(e: KeyboardEvent) {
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
    onKeyDown: (e: KeyboardEvent) => {
      if (role === 'menu' && e.key === 'ArrowDown' && !open) {
        e.preventDefault();
        setOpen(true);
      }
    },
  };
  return { root, open, close, trigger, panel: { id, role, ref: panel, onKeyDown } };
}
