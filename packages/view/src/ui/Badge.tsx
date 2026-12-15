import type { ComponentProps } from 'react';
import { cx } from './cx';

/** The tone [data-tone] in index.css */
export type Tone =
  'grey' | 'blue' | 'amber' | 'orange' | 'green' | 'red' | 'violet' | 'sky' | 'lime' | 'pink' | 'indigo' | 'teal';

type BadgeProps = ComponentProps<'span'> & { tone?: Tone };

/** A small indicator. Without a tone, it only has a gray border. */
export function Badge({ tone, className, ...props }: BadgeProps) {
  return <span className={cx('w-chip', className)} data-tone={tone} {...props} />;
}
