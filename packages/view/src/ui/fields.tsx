import { useId, type ComponentProps, type ReactNode } from 'react';
import { cx } from './cx';
import { MarkdownEditor, type MarkdownEditorProps } from './MarkdownEditor';
import * as Icons from 'lucide-react';

/** Common name, tooltip, and error properties for the input field. */
interface FieldProps {
  /** Input field name, required for accessibility. */
  label: string;
  labelAction?: ReactNode;
  /** Hides the label from view, though remains accessible to screen readers. */
  hideLabel?: boolean;
  hint?: ReactNode;
  /** If present, marks the input as invalid and displays it below. */
  error?: ReactNode;
  /** Class name for the container wrapping name, input, and tooltip. */
  className?: string;
}

type Control = Pick<ComponentProps<'input'>, 'id' | 'aria-describedby' | 'aria-invalid'>;

function useField<P extends FieldProps & Control>(props: P) {
  const { label, labelAction, hideLabel, hint, error, className, ...attrs } = props;
  const generated = useId();
  const id = attrs.id ?? generated;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const control = {
    ...attrs,
    id,
    'aria-describedby': [attrs['aria-describedby'], hintId, errorId].filter(Boolean).join(' ') || undefined,
    'aria-invalid': error ? true : attrs['aria-invalid'],
  };
  const title = (
    <label htmlFor={id} className={hideLabel ? 'sr-only' : 'w-label'}>
      {label}
    </label>
  );
  const wrap = (input: ReactNode) => (
    <div className={cx('flex flex-col gap-1.5', className)}>
      {labelAction ? (
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          {title}
          {labelAction}
        </div>
      ) : (
        title
      )}
      {input}
      {hint ? (
        <p id={hintId} className="w-hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="w-field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
  return { control, wrap };
}

export function Input({ preview, ...props }: FieldProps & ComponentProps<'input'> & { preview?: ReactNode }) {
  const { control, wrap } = useField(props);
  if (preview === undefined) return wrap(<input className="w-input" {...control} />);
  // Keep the native control mounted, including when the user clears the field.
  return wrap(
    <div className="grid min-w-0 grid-cols-1">
      <input
        className={cx(
          'w-input peer col-start-1 row-start-1 h-auto min-h-8',
          !!preview && 'text-transparent focus:text-w-blue',
        )}
        {...control}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none col-start-1 row-start-1 min-w-0 self-center px-2.5 py-1.5 wrap-anywhere peer-focus:invisible"
      >
        {preview}
      </div>
    </div>,
  );
}

export function Textarea(props: FieldProps & ComponentProps<'textarea'>) {
  const { control, wrap } = useField(props);
  return wrap(<textarea className="w-input w-scroll h-auto min-h-18 resize-y py-2 leading-[20px]" {...control} />);
}

export function MarkdownField(props: FieldProps & MarkdownEditorProps) {
  const { control, wrap } = useField(props);
  return wrap(
    <div
      className={cx(
        'w-input h-auto px-0 focus-within:border-w-blue focus-within:shadow-(--w-focus-ring)',
        control['aria-invalid'] && 'border-w-red/55',
      )}
    >
      <MarkdownEditor
        compactTools={control.rows === 1}
        className={cx(
          'w-scroll block max-h-[40vh] w-full overflow-auto bg-transparent px-2.5 py-2 leading-[20px] outline-none',
          control.rows === 1 ? 'field-sizing-content min-h-9 resize-none pr-10' : 'min-h-18 resize-y',
        )}
        {...control}
      />
    </div>,
  );
}

export function Select(props: FieldProps & ComponentProps<'select'>) {
  const { control, wrap } = useField(props);
  return wrap(
    <div className="relative">
      <select className="w-input appearance-none pr-7.5" {...control} />
      <Icons.ChevronDown size={14} className="w-select-chevron" />
    </div>,
  );
}

// Separates display text from stored value for closed dropdowns. Does not forcibly convert DOM strings to enums.
type EnumSelectProps<T extends string> = FieldProps & {
  values: readonly T[];
  value: NoInfer<T>;
  display(item: NoInfer<T>): string;
  onChange(item: NoInfer<T>): void;
  disabledOption?(item: NoInfer<T>): boolean;
};
export function EnumSelect<const T extends string>({
  values,
  display,
  onChange,
  disabledOption,
  ...field
}: EnumSelectProps<T>) {
  return (
    <Select
      {...field}
      onChange={(event) => {
        const item = values[event.target.selectedIndex];
        if (item !== undefined) onChange(item);
      }}
    >
      {values.map((item) => (
        <option key={item} value={item} disabled={disabledOption?.(item)}>
          {display(item)}
        </option>
      ))}
    </Select>
  );
}
