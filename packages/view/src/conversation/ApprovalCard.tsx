import { QuestionCard } from './QuestionCard';
import { RequestPanel, type PendingApproval } from './ConversationLayout';
import { errorText, useT } from '../i18n';
import { Button } from '../ui';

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
    <RequestPanel
      approval={approval}
      actions={
        <>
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
        </>
      }
    />
  );
}
