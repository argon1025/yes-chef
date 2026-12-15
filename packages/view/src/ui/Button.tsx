import type { ComponentProps, ReactNode } from 'react';
import { cx } from './cx';

export type ButtonVariant = 'default' | 'primary' | 'quiet' | 'danger';

type ButtonProps = ComponentProps<'button'> & {
  /**
   * primary: the main task in the interface, quiet: a button without borders, danger: an action that cannot be
   * undone
   */
  variant?: ButtonVariant;
  size?: 'md' | 'lg';
};

/** Button. By default, the `type` in a form is set to `button` to prevent accidental submission */
export function Button({ variant = 'default', size = 'md', type = 'button', className, ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx('w-btn', variant !== 'default' && `w-btn-${variant}`, size === 'lg' && 'w-btn-lg', className)}
      {...rest}
    />
  );
}

type IconButtonProps = Omit<ButtonProps, 'children' | 'aria-label'> & {
  /** Invisible label serving as a balloon tooltip */
  label: string;
  /** Icon */
  children: ReactNode;
};

/** A button with only an icon. Must receive a label (name) */
export function IconButton({ label, variant = 'quiet', className, ...rest }: IconButtonProps) {
  return (
    <Button variant={variant} aria-label={label} title={label} className={cx('w-btn-icon', className)} {...rest} />
  );
}
