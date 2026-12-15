import { QuestionCard } from './QuestionCard';
import { displayValue } from '../json';
import type { CurrentRun } from '@yes-chef/core/api';
import { errorText, useT } from '../i18n';
import { Button, Icons } from '../ui';

export type PendingApproval = NonNullable<CurrentRun['approval']>;

interface ApprovalProps {
  id: string;
  approval: PendingApproval;
  answer: {
    mutate(input: { id: string; approval: string } & ({ allow: boolean } | { answers: string[][] })): void;
    isPending: boolean;
    error: unknown;
  };
}
export function ApprovalCard({ id, approval, answer }: ApprovalProps) {
  const { isPending: pending, error } = answer;
  const onAnswer = (allow: boolean) => answer.mutate({ id, approval: approval.id, allow });
  const t = useT();
  if (approval.questions)
    return (
      <QuestionCard
        questions={approval.questions}
        pending={pending}
        error={error}
        skip={() => onAnswer(false)}
        submit={(answers) => answer.mutate({ id, approval: approval.id, answers })}
      />
    );
  return (
    <section className="td-approval" data-tone="amber" aria-label={t('task.approval')}>
      <header className="flex min-w-0 items-center gap-2 text-[13px]">
        <Icons.TriangleAlert size={14} className="shrink-0 text-(--tone)" />
        <span className="font-medium">{t('task.approval')}</span>
        <span className="td-tool-name">{approval.tool}</span>
      </header>
      <p className="mx-0 mt-1 mb-2 text-[12.5px] text-w-fg-2">{t('task.approval.waiting')}</p>
      <pre className="td-raw w-scroll">{displayValue(approval.input)}</pre>
      <div className="mt-2.5 flex items-center justify-end gap-2">
        {error ? (
          <p role="alert" className="w-inline-error mt-0 mr-auto">
            {errorText(t, error)}
          </p>
        ) : null}
        <Button disabled={pending} onClick={() => onAnswer(false)}>
          {t('task.deny')}
        </Button>
        <Button variant="primary" disabled={pending} onClick={() => onAnswer(true)}>
          {t('task.allow')}
        </Button>
      </div>
    </section>
  );
}
