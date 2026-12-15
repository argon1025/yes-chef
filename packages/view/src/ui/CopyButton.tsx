import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { cx } from './cx';
import { Button } from './Button';
import * as Icons from 'lucide-react';
import { Alert } from './states';

type CopyProps = { text: string; label?: string; className?: string; reportFailure?: boolean };

export function CopyButton({ text, label, className, reportFailure }: CopyProps) {
  const t = useT();
  const [result, setResult] = useState<'copied' | 'failed'>();
  const copied = result === 'copied';
  const Icon = copied ? Icons.Check : Icons.Copy;
  useEffect(() => {
    if (!label || !copied) return;
    const timer = setTimeout(() => setResult(undefined), 1400);
    return () => clearTimeout(timer);
  }, [label, copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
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
        title={label}
        onClick={copy}
      >
        <Icon size={13} />
      </button>
    );
  return (
    <>
      <Button onClick={copy}>
        <Icon size={14} />
        {t(copied ? 'common.copied' : 'common.copy')}
      </Button>
      {reportFailure && result === 'failed' && <Alert className="basis-full">{t('common.copyFailed')}</Alert>}
    </>
  );
}
