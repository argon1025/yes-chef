import { useId, type ReactNode } from 'react';
import { cx } from './cx';

interface SwitchProps {
  label: string;
  labelAction?: ReactNode;
  hideLabel?: boolean;
  hint?: ReactNode;
  checked: boolean;
  onChange(checked: boolean): void;
  disabled?: boolean;
  id?: string;
  className?: string;
}

/** Toggle setting. Can be triggered by space or Enter key since it's a button. */
export function Switch({
  label,
  labelAction,
  hideLabel,
  hint,
  checked,
  onChange,
  disabled,
  id,
  className,
}: SwitchProps) {
  const generated = useId();
  const switchId = id ?? generated;
  const hintId = hint ? `${switchId}-hint` : undefined;

  return (
    <div className={cx('flex items-start gap-2.5', className)}>
      <button
        type="button"
        role="switch"
        id={switchId}
        aria-checked={checked}
        aria-describedby={hintId}
        disabled={disabled}
        className="w-switch mt-px"
        onClick={() => onChange(!checked)}
      />
      <div className="flex min-w-0 flex-col">
        <label htmlFor={switchId} className={hideLabel ? 'sr-only' : 'cursor-pointer'}>
          {label}
        </label>
        {hint ? (
          <p id={hintId} className="w-hint">
            {hint}
          </p>
        ) : null}
      </div>
      {labelAction && <div className="ml-auto">{labelAction}</div>}
    </div>
  );
}
