import { useId, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cx } from './cx';
import './choice-card.css';

interface CardOption<T> {
  value: T;
  title: string;
  description: string;
  icon: ReactNode;
  disabled?: boolean;
}

interface Props<T extends string> {
  id?: string;
  label: string;
  options: readonly CardOption<T>[];
  value: NoInfer<T>;
  onChange(value: NoInfer<T>): void;
  layout?: 'tiles' | 'rows';
  hint?: ReactNode;
  error?: ReactNode;
}

export function ChoiceCardGroup<const T extends string>({
  id: fieldId,
  label,
  options,
  value,
  onChange,
  layout = 'tiles',
  hint,
  error,
}: Props<T>) {
  const id = useId();
  const hintId = hint ? id + '-hint' : undefined;
  const errorId = error ? id + '-error' : undefined;
  return (
    <fieldset
      id={fieldId}
      role="radiogroup"
      aria-labelledby={id}
      aria-invalid={!!error}
      aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
      className="w-choices min-w-0"
    >
      <legend id={id} className="w-label mb-1.5">
        {label}
      </legend>
      <div
        className={cx(
          'grid gap-2',
          layout === 'tiles' && (options.length === 3 ? 'grid-cols-3' : options.length > 1 && 'grid-cols-2'),
        )}
      >
        {options.map(({ value: key, title, description, icon, disabled }, index) => {
          const name = id + '-' + index;
          return (
            <label key={key} className="w-choice" data-layout={layout}>
              <input
                type="radio"
                name={id}
                value={key}
                checked={value === key}
                disabled={disabled}
                aria-labelledby={name}
                aria-describedby={name + '-description'}
                onChange={() => onChange(key)}
                className="sr-only"
              />
              <span aria-hidden>{icon}</span>
              <span className="w-choice-copy">
                <span id={name} className="block font-semibold">
                  {title}
                </span>
                <span id={name + '-description'} className="w-hint mt-0.5 block">
                  {description}
                </span>
              </span>
              <span className="w-choice-mark" aria-hidden>
                {value === key && <Check size={11} strokeWidth={3} />}
              </span>
            </label>
          );
        })}
      </div>
      {hint && (
        <p id={hintId} className="w-hint mt-1.5">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="w-field-error mt-1.5">
          {error}
        </p>
      )}
    </fieldset>
  );
}
