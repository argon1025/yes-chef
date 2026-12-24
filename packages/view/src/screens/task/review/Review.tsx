import type { Location, ReviewDecision, ReviewRequest, Round, RunRecord } from '@yes-chef/core/api';
import { sameRound } from '@yes-chef/workflow';
import { useMemo, useState, type ReactNode } from 'react';
import { useSubmitReview } from '../../../api';
import { errorText, useT } from '../../../i18n';
import { Alert, Button, Icons } from '../../../ui';
import { StepGuide } from '../StepValue';
import { matches, resultItems } from '../results/source';
import { ReviewComposer } from './ReviewComposer';
import { Comment } from './Comment';
import { stage, type FeedbackDraft } from './model';
import { Viewer } from '../results/Viewer';

export type { FeedbackDraft } from './model';

interface Props {
  task: string;
  round: Round;
  request?: ReviewRequest;
  runs: RunRecord[];
  draft: FeedbackDraft;
  change(draft: FeedbackDraft): void;
  history?: ReactNode;
  question?: string;
}

export function ArchivedReview({
  record,
  ...props
}: Omit<Props, 'request' | 'draft' | 'change'> & { record: RunRecord }) {
  const [draft, change] = useState<FeedbackDraft>(() => {
    const input = record.repeat;
    const targets = input?.targets ?? [];
    return { run: record.run, targets, instruction: input?.instruction ?? '', source: targets[0]?.ref };
  });
  return <Review {...props} draft={draft} change={change} />;
}

export function Review({ task, round, request, runs, draft, change, history, question = request?.question }: Props) {
  const t = useT();
  const submit = useSubmitReview();
  const items = useMemo(() => resultItems(runs.filter((r) => sameRound(r.round, round))), [runs, round]);
  const source =
    items.find((item) => matches(item.ref, draft.source)) ??
    items.find((item) => item.file || (typeof item.value === 'string' && item.value.trim())) ??
    items[0];
  const { run, note, active } = draft;
  const comments = useMemo(
    () =>
      draft.targets
        .flatMap((target, index) => (matches(target.ref, source?.ref) ? [{ index, target }] : []))
        .map((comment, i) => ({ ...comment, number: i + 1 })),
    [draft.targets, source],
  );
  const annotations = useMemo(() => comments.filter((c) => c.index !== note?.edit), [comments, note?.edit]);
  const staged = stage(draft);
  const { targets } = staged;
  const pending = !!draft.instruction.trim() || targets.length > 0;
  const invalidEdit = note?.edit !== undefined && !note.message.trim();
  const first = request && (runs.find((r) => r.node === request.start)?.nodeName ?? request.start);
  const hint = pending ? t('review.loopFrom', { name: first ?? '' }) + ' ' + t('review.full') : t('review.exit');
  const readOnly = !request;
  function send() {
    if (!request || invalidEdit || submit.isPending) return;
    const instruction = draft.instruction.trim();
    const decision: ReviewDecision = pending
      ? { action: 'repeat', input: { ...(instruction && { instruction }), ...(targets.length > 0 && { targets }) } }
      : { action: 'finish' };
    change(staged);
    submit.mutate({ id: task, run, decision });
  }
  function locate(location: Location | undefined) {
    if (!source) return;
    const adjusting =
      note &&
      (note.location?.kind === 'time' || note.location?.kind === 'page') &&
      (!location || note.location.kind === location.kind);
    change({
      ...(adjusting ? draft : staged),
      source: source.ref,
      active: undefined,
      note: adjusting ? { ...note, location } : { message: '', location },
    });
  }
  function select(index: number, edit = false) {
    const target = targets[index];
    if (!target) return;
    change({
      ...staged,
      source: target.ref,
      active: !edit && !note && active === index ? undefined : index,
      note: edit ? { message: target.message, location: target.location, edit: index } : undefined,
    });
  }
  return (
    <div className="rv-workspace">
      <div className="rv-scroll w-scroll">
        <div className="td-step-log rv-body">
          {question && <StepGuide kind="review" question={question} />}
          {source && (
            <Viewer
              task={task}
              items={items}
              source={source}
              targets={draft.targets}
              navigate={({ ref }) => change({ ...staged, source: ref, active: undefined })}
              location={note ? note.location : active !== undefined ? draft.targets[active]?.location : undefined}
              locate={readOnly ? undefined : locate}
              annotations={annotations}
              active={active}
              select={select}
              tools={
                request && (
                  <Button
                    variant="quiet"
                    className="rv-new"
                    aria-label={t('review.whole')}
                    title={t('review.whole')}
                    onClick={() => change({ ...staged, source: source.ref, active: undefined, note: { message: '' } })}
                  >
                    <Icons.MessageSquarePlus size={16} />
                    <span>{t('review.comments')}</span>
                  </Button>
                )
              }
            >
              {(note || active !== undefined) && (
                <Comment
                  draft={draft}
                  change={change}
                  comments={comments}
                  source={source}
                  select={select}
                  readOnly={readOnly}
                />
              )}
            </Viewer>
          )}
          {!source && (
            <p className="rounded-w-lg border border-dashed border-w-line-2 p-6 text-center text-w-fg-2">
              {t('review.empty')}
            </p>
          )}
          {history}
        </div>
      </div>
      {submit.error && <Alert className="td-step-dock whitespace-pre-wrap">{errorText(t, submit.error)}</Alert>}
      {invalidEdit && <Alert className="td-step-dock">{t('review.emptyEdit')}</Alert>}
      <ReviewComposer draft={draft} items={items} change={change} select={select} send={request ? send : undefined}>
        {request && (
          <Button
            className="rv-send"
            aria-label={t(pending ? 'review.send' : 'review.finish')}
            title={hint}
            variant="primary"
            disabled={submit.isPending || invalidEdit}
            onClick={send}
          >
            {pending ? <Icons.Repeat2 size={15} /> : <Icons.Check size={15} />}
            {pending ? (
              <>
                <span className="rv-send-full">{t('review.send')}</span>
                <span className="rv-send-short">{t('repeat.label')}</span>
              </>
            ) : (
              t('review.finish')
            )}
          </Button>
        )}
      </ReviewComposer>
    </div>
  );
}
