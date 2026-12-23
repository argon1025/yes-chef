import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { cx } from './cx';
import { Button } from './Button';
import * as Icons from 'lucide-react';
import { Alert } from './states';

type CopyProps = { text: string | (() => string); label?: string; className?: string };

export function CopyButton({ text, label, className }: CopyProps) {
  const t = useT();
  const [result, setResult] = useState<'copied' | 'failed'>();
  const copied = result === 'copied';
  const feedback = copied ? t('common.copied') : result === 'failed' ? t('common.copyFailed') : undefined;
  const Icon = copied ? Icons.Check : result === 'failed' ? Icons.TriangleAlert : Icons.Copy;
  useEffect(() => {
    if (!label || !copied) return;
    const timer = setTimeout(() => setResult(undefined), 1400);
    return () => clearTimeout(timer);
  }, [label, copied]);
  async function copy() {
    try {
      const value = typeof text === 'function' ? text() : text;
      if (value === '') return setResult('failed');
      await navigator.clipboard.writeText(value);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  }
  if (label)
    return (
      <button
        type="button"
        className={cx(
          'w-focus grid size-6.5 shrink-0 place-items-center rounded-w-sm text-w-fg-3 hover:bg-w-hover hover:text-w-fg',
          className,
        )}
        aria-label={label}
        title={feedback ?? label}
        onClick={copy}
      >
        <Icon size={13} />
        <span aria-live="polite" className="sr-only">
          {feedback}
        </span>
      </button>
    );
  return (
    <>
      <Button onClick={copy}>
        <Icon size={14} />
        {t(copied ? 'common.copied' : 'common.copy')}
      </Button>
      {result === 'failed' && <Alert className="basis-full">{feedback}</Alert>}
    </>
  );
}
