import type { MessageRequest, TaskDetail, WorkflowDefinition } from '@yes-chef/core/api';
import { useCallback, useMemo, useState, type ComponentProps } from 'react';
import { useAnswerApproval, useSendMessage, useTaskEvents } from '../../api';
import { useT } from '../../i18n';
import { messageBlock, blockText } from '../../tasks/model';
import { Button, DetailPage, QueryStatus, Icons, isTyping } from '../../ui';
import { renderMarkdownPreview } from '../../ui/MarkdownText';
import {
  MessageWait,
  isUserMessage,
  waitingSince,
  ApprovalCard,
  type PendingApproval,
  Composer,
  buildTimeline,
} from '../../conversation';
import { ResultPreviews } from './results/Inspect';
import { Compose, type CompositionDraft } from './compose/Compose';
import { ArchivedReview, Review, type FeedbackDraft } from './review/Review';
import { PreviousReply } from './PreviousReply';
import { StepHistory, StepLog } from './StepLog';
import { StepNav } from './StepNav';
import { TaskSummary } from './TaskSummary';
import { stepRows, taskSteps } from './steps';
import { TaskActions } from './TaskActions';
import './steps.css';

interface TaskViewProps {
  detail: TaskDetail;
  definition?: WorkflowDefinition;
  page: Omit<ComponentProps<typeof DetailPage>, 'children'>;
}

export function TaskView({ detail, definition, page }: TaskViewProps) {
  const { task } = detail;
  definition = detail.definition ?? definition;
  const t = useT();
  const events = useTaskEvents(task.id);
  const send = useSendMessage();
  const { mutate: sendMessage } = send;
  const block = messageBlock(task);
  const current = task.current;
  const run = current?.run ?? null;
  const approval = task.status === 'action-required' && task.reason === 'approval' ? current?.approval : undefined;
  const canMessage = block === null && !approval?.questions;
  const pending = task.status === 'action-required' && task.reason === 'question' ? current : null;
  const review = pending?.review;
  const composition = pending?.composition;
  // When a node changes in the conversation, do not resend the previous draft to a new agent.
  const [draft, setDraft] = useState<{ run: string | null; text: string; files: File[] }>({ run, text: '', files: [] });
  const own = draft.run === run ? draft : { text: '', files: [] };
  const [work, setWork] = useState<CompositionDraft>();
  const [feedback, setFeedback] = useState<FeedbackDraft>();
  const previousDraft = draft.run !== run && (draft.text.trim() !== '' || draft.files.length > 0);
  const [selected, setSelected] = useState<string | null>(null);
  const timeline = useMemo(
    () => buildTimeline(events.data ?? [], { run, approval: approval?.id ?? null, canMessage }),
    [events.data, run, approval?.id, canMessage],
  );
  const steps = useMemo(() => taskSteps(detail, timeline.groups), [detail, timeline.groups]);
  // Default values follow the current run. If the user selects a previous run, new records are placed at that
  // position.
  const latest = steps.find((step) => step.key === run) ?? steps.at(-1)!;
  const step = steps.find((item) => item.key === selected) ?? latest;
  const live = step === latest;
  const finished = task.status === 'finished';
  const waiting = live && task.status === 'running' && run && waitingSince(events.data, run);
  const message = events.data?.findLast(isUserMessage);
  const previous = live && message?.run && message.run !== step.key && steps.find((s) => s.key === message.run);

  // After answering on the screen, freeze the A2UI for the same turn until the turn changes and the record
  // arrives.
  const [answered, setAnswered] = useState<number | null>(null);
  const turn = timeline.turn;
  const onAction = useCallback(
    (message: MessageRequest) => {
      if (!live || turn === null) return;
      setAnswered(turn);
      sendMessage({ id: task.id, run: run!, ...message }, { onError: () => setAnswered(null) });
    },
    [sendMessage, task.id, run, turn, live],
  );

  const { record } = step;
  const checking = live && pending?.round && review;
  const archived = record?.type === 'review' && record.status === 'done' && record.round;
  const rows = checking || archived ? stepRows(step) : undefined;
  const history = rows && <StepHistory rows={rows.history} />;

  return (
    <DetailPage {...page}>
      {(closeNarrowSidebar) => {
        const selectStep = (key: string) => {
          setSelected(key === latest.key ? null : key);
          closeNarrowSidebar();
        };
        return (
          <>
            <aside className="w-detail-side" data-composing={!!composition || undefined} aria-label={t('task.info')}>
              <div className="w-detail-scroll w-scroll">
                <TaskSummary task={task} definition={definition} step={step} live={live} />
                <StepNav
                  task={task}
                  definition={definition}
                  steps={steps}
                  active={latest.key}
                  selected={step.key}
                  onSelect={selectStep}
                />
              </div>
              {live && !finished ? (
                <TaskActions
                  key={`${run}:${task.status}:${task.reason}`}
                  task={task}
                  definition={definition}
                  disabled={send.isPending}
                />
              ) : null}
            </aside>
            <div
              className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || event.defaultPrevented || !live || (!checking && !composition)) return;
                // Leave the field before the detail page. Navigating away discards unsent comments and choices.
                const field = event.target;
                if (!(field instanceof HTMLElement) || !isTyping(field) || !event.currentTarget.contains(field)) return;
                event.stopPropagation();
                if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) field.blur();
              }}
            >
              <ResultPreviews key={step.key} task={task.id}>
                {checking && pending.round ? (
                  <Review
                    task={task.id}
                    name={pending.nodeName}
                    round={pending.round}
                    request={checking}
                    runs={detail.runs}
                    draft={
                      feedback?.run === pending.run
                        ? feedback
                        : { run: pending.run, targets: [], instruction: '', data: '' }
                    }
                    change={setFeedback}
                    history={history}
                  />
                ) : archived ? (
                  <ArchivedReview
                    task={task.id}
                    name={record.nodeName}
                    round={archived}
                    record={record}
                    runs={detail.runs}
                    question={rows?.input?.kind === 'review' ? rows.input.question : undefined}
                    history={history}
                  />
                ) : live && pending && composition ? (
                  <Compose
                    key={pending.run}
                    task={task.id}
                    name={pending.nodeName}
                    request={composition}
                    runs={detail.runs}
                    work={work?.run === pending.run ? work : { run: pending.run, draft: composition.draft }}
                    change={setWork}
                  />
                ) : (
                  <StepLog
                    key={step.key}
                    definition={detail.definition}
                    step={step}
                    next={steps[steps.indexOf(step) + 1]}
                    onSelect={selectStep}
                    task={task}
                    live={live && !finished}
                    onAction={onAction}
                    locked={!live || finished || (turn !== null && answered === turn)}
                    notice={events.isSuccess ? null : <QueryStatus query={events} layout="panel" />}
                  />
                )}
                {previous && !checking && !composition && (
                  <PreviousReply key={message.seq} step={previous} seq={message.seq} />
                )}
                {!live ? (
                  <div className="td-past flex items-center justify-between gap-2 border-t border-t-w-line px-5 py-3 text-[12.5px] text-w-fg-3">
                    <span>{t('task.readOnly')}</span>
                    <Button onClick={() => selectStep(latest.key)}>
                      {t(finished ? 'task.toLast' : 'task.toCurrent')}
                      <Icons.ArrowRight size={14} />
                    </Button>
                  </div>
                ) : !finished && !checking && !composition && !task.current?.done ? (
                  <div className="td-step-dock flex shrink-0 flex-col gap-2.5 px-5 pt-2.5 pb-4">
                    {waiting && <MessageWait since={waiting} />}
                    {approval ? <TaskApproval key={approval.id} id={task.id} approval={approval} /> : null}
                    {block ? (
                      <p className="border-t border-t-w-line pt-3 text-[12.5px] text-w-fg-3">{blockText(t, block)}</p>
                    ) : null}
                    {canMessage && (
                      <Composer
                        compact
                        renderPreview={renderMarkdownPreview}
                        draft={own.text}
                        onDraft={(text) => setDraft((old) => ({ run, text, files: old.run === run ? old.files : [] }))}
                        files={own.files}
                        onFiles={(change) =>
                          setDraft((old) => {
                            const { text, files } = old.run === run ? old : { text: '', files: [] };
                            return { run, text, files: typeof change === 'function' ? change(files) : change };
                          })
                        }
                        top={
                          previousDraft ? (
                            <div className="col-span-full mb-1 flex items-center justify-between gap-2 border-b border-b-w-line px-1.5 pt-[3px] pb-1.5 text-[12px] text-w-fg-2">
                              <span>{t('task.previousDraft')}</span>
                              <Button variant="quiet" onClick={() => setDraft({ ...draft, run })}>
                                {t('task.restoreDraft')}
                              </Button>
                            </div>
                          ) : null
                        }
                        onSend={(text, files, onSent) =>
                          sendMessage({ id: task.id, run: run!, text, files }, { onSuccess: onSent })
                        }
                        sending={send.isPending}
                        error={send.error}
                      />
                    )}
                  </div>
                ) : null}
              </ResultPreviews>
            </div>
          </>
        );
      }}
    </DetailPage>
  );
}

function TaskApproval({ id, approval }: { id: string; approval: PendingApproval }) {
  return <ApprovalCard id={id} approval={approval} answer={useAnswerApproval()} />;
}
