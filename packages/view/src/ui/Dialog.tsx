import * as Modal from '@radix-ui/react-dialog';
import { useRef, useState, type ReactNode } from 'react';
import { cx } from './cx';
import { useT } from '../i18n';
import { Button, IconButton } from './Button';
import * as Icons from 'lucide-react';

type Confirmation = { label: string; cancelLabel?: string; danger?: boolean; disabled?: boolean } & (
  { onClick(): void } | { form: string }
);

interface DialogProps {
  open: boolean;
  onClose(): void;
  title: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  confirm?: Confirmation;
  size?: keyof typeof widths;
  bodyLayout?: 'fit' | 'fill';
  wrapTitle?: boolean;
}

const widths = {
  sm: 'max-w-[400px]',
  md: 'max-w-[520px]',
  lg: 'max-w-[880px]',
  xl: 'w-dialog-xl',
  palette: 'w-dialog-palette',
};

export function Dialog({ open, ...props }: DialogProps) {
  return open ? <DialogPanel {...props} /> : null;
}
function DialogPanel({
  onClose,
  title,
  children,
  actions,
  footer,
  confirm,
  size = 'md',
  bodyLayout,
  wrapTitle,
}: Omit<DialogProps, 'open'>) {
  const t = useT();
  const xl = size === 'xl';
  const palette = size === 'palette';
  const body = useRef<HTMLDivElement>(null);
  // Keeps track of a return element before mounting the main body that has autoFocus.
  const [opener] = useState(() => document.activeElement);
  return (
    <Modal.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Portal>
        <Modal.Overlay
          className={cx(
            'fixed inset-0 z-60 flex items-start justify-center overflow-y-auto',
            palette ? 'w-backdrop-palette' : 'bg-(--w-dim) backdrop-blur-[1.5px]',
            xl ? 'w-backdrop-xl' : !palette && 'px-4 pt-[10vh] pb-6',
          )}
        >
          <Modal.Content
            aria-modal="true"
            className={cx(
              'w-dialog',
              widths[size],
              size === 'lg' && bodyLayout !== 'fit' && 'h-[80vh]',
              xl && bodyLayout === 'fit' && 'h-auto',
            )}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              const fields = body.current!.querySelectorAll<HTMLElement>(
                'a[href],button:enabled,input:enabled,select:enabled,textarea:enabled,summary,[tabindex="0"]',
              );
              const first = Array.from(fields).find(
                (field) => !field.closest('[hidden],[inert]') && field.checkVisibility?.() !== false,
              );
              (first ?? body.current!.parentElement)?.focus();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (document.activeElement === document.body && opener instanceof HTMLElement) opener.focus();
            }}
          >
            {palette ? (
              <Modal.Title className="sr-only">{title}</Modal.Title>
            ) : (
              <header className={cx('w-dialog-head', wrapTitle && 'h-auto min-h-12 py-2.5')}>
                <Modal.Title
                  className={cx(
                    'min-w-0 flex-1 truncate text-[14px] font-semibold',
                    wrapTitle && 'wrap-anywhere whitespace-normal',
                  )}
                >
                  {title}
                </Modal.Title>
                {actions}
                <IconButton label={t('common.close')} onClick={onClose}>
                  <Icons.X />
                </IconButton>
              </header>
            )}
            <div
              ref={body}
              className={cx(
                'w-scroll min-h-0',
                xl && bodyLayout === 'fit' && 'flex flex-col',
                bodyLayout === 'fit' ? 'flex-initial' : 'flex-1',
                palette || bodyLayout === 'fill' ? 'overflow-hidden' : 'overflow-y-auto p-4',
              )}
            >
              {children}
            </div>
            {(footer || confirm) && (
              <footer className="flex shrink-0 justify-end gap-2 border-t border-w-line px-4 py-2.5">
                {footer}
                {confirm && (
                  <>
                    <Button className={footer ? 'ml-auto' : undefined} onClick={() => onClose()}>
                      {confirm.cancelLabel ?? t('action.cancel')}
                    </Button>
                    <Button
                      variant={confirm.danger ? 'danger' : 'primary'}
                      disabled={confirm.disabled}
                      {...('form' in confirm ? { type: 'submit', form: confirm.form } : { onClick: confirm.onClick })}
                    >
                      {confirm.label}
                    </Button>
                  </>
                )}
              </footer>
            )}
          </Modal.Content>
        </Modal.Overlay>
      </Modal.Portal>
    </Modal.Root>
  );
}
