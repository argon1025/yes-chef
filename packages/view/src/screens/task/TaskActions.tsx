import type { TaskRecord, WorkflowDefinition } from '@yes-chef/core/api';
import { useId, useState } from 'react';
import { useTaskAction, type TaskAction } from '../../api';
import { errorText, useT, type Translate } from '../../i18n';
import { Icons, Textarea } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { resumeMode, taskActions } from '../../tasks/model';

const ICONS = {
  proceed: Icons.Check,
  resume: Icons.Play,
  rerun: Icons.RefreshCw,
  interrupt: Icons.Pause,
  close: Icons.Square,
} satisfies Record<TaskAction, typeof Icons.Play>;

interface TaskActionsProps {
  task: TaskRecord;
  definition?: WorkflowDefinition;
  disabled: boolean;
}

function hint(t: Translate, action: TaskAction, { task, definition }: TaskActionsProps) {
  const current = task.current;
  switch (action) {
    case 'proceed': {
      const node = definition?.nodes.find((n) => n.id === current?.node);
      if (!node || !definition) return t('task.effect.proceed');
      const edge = definition.edges.find((item) => item.from === node.id);
      if (!edge) return t('task.effect.finish');
      const next = definition.nodes.find((n) => n.id === edge.to);
      return next?.name ? t('task.effect.next', { name: next.name }) : t('task.effect.proceed');
    }
    case 'resume':
      return t(`task.effect.${resumeMode(current)}`);
    case 'interrupt':
      if (current?.approval?.questions) return t('task.effect.stopQuestion');
      if (task.reason === 'approval') return t('task.effect.stopApproval');
      return t(resumeMode(current) === 'poll' ? 'task.effect.stopPolling' : 'task.effect.interrupt');
    case 'rerun':
      return t(current ? 'task.effect.rerun' : 'task.effect.first');
    case 'close':
      return t('task.effect.close');
  }
}

/** Confirm before pausing, restarting or ending a task. */
export function TaskActions(props: TaskActionsProps) {
  const { task, disabled } = props;
  const t = useT();
  const id = useId();
  const mutation = useTaskAction();
  const [confirming, setConfirming] = useState<TaskAction | null>(null);
  const restart = resumeMode(task.current) === 'restart';
  // If no ongoing session or polling state exists, both resuming and re-execution trigger a call to restartNode.
  const actions = taskActions(task).filter(
    (action) => !(action === 'rerun' && task.reason === 'interrupted' && restart),
  );
  const [memo, setMemo] = useState('');
  const withMemo = confirming === 'interrupt' || confirming === 'close';
  const run = (action: TaskAction, note?: string) =>
    mutation.mutate({
      id: task.id,
      action,
      ...(action === 'proceed' && { run: task.current?.run }),
      ...(note && { memo: note }),
    });
  const choose = (action: TaskAction) => {
    if (action === 'proceed' || (action === 'resume' && !restart)) return run(action);
    setMemo('');
    setConfirming(action);
  };
  const node = props.definition?.nodes.find((item) => item.id === (task.current?.node ?? props.definition?.start));
  const name = node?.name || task.current?.nodeName || t('task.firstNode');
  const blocked = disabled || mutation.isPending;
  if (!actions.length) return null;
  return (
    <div
      role="group"
      className="td-actions flex max-h-[60%] shrink-0 flex-col gap-[3px] overflow-y-auto border-t border-t-w-line p-2.5"
      aria-label={t('task.actions')}
    >
      {mutation.isError ? (
        <p role="alert" className="w-inline-error td-action-error">
          {errorText(t, mutation.error)}
        </p>
      ) : null}
      {actions.map((action) => {
        const Icon = ICONS[action];
        const label = t(`action.${action}`);
        const note = hint(t, action, props);
        return (
          <button
            type="button"
            key={action}
            data-action={action}
            className="td-control disabled:opacity-55"
            aria-label={label}
            aria-describedby={id + action}
            title={note}
            disabled={blocked}
            onClick={() => choose(action)}
          >
            <Icon size={15} />
            <span>{label}</span>
            <small id={id + action}>{note}</small>
          </button>
        );
      })}
      {confirming ? (
        <Dialog
          open
          size="sm"
          wrapTitle
          title={
            confirming === 'close'
              ? t('task.closeConfirm.title')
              : confirming === 'interrupt'
                ? t('task.stopConfirm.title', { name })
                : t('task.rerunConfirm.title', { name })
          }
          onClose={() => setConfirming(null)}
          confirm={{
            danger: confirming === 'close',
            label: confirming === 'resume' ? t('task.restart') : t(`action.${confirming}`),
            disabled: blocked,
            onClick: () => {
              setConfirming(null);
              run(confirming, withMemo ? memo.trim() : undefined);
            },
          }}
        >
          <div className="grid gap-2.5 leading-[1.6] wrap-anywhere break-keep text-w-fg-2">
            <strong className="font-semibold text-w-fg">{task.title}</strong>
            {withMemo ? (
              <>
                <p>{confirming === 'close' ? t('task.closeConfirm.body') : hint(t, 'interrupt', props)}</p>
                <Textarea
                  label={t(confirming === 'close' ? 'end.memo' : 'task.interruptMemo')}
                  rows={2}
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                />
              </>
            ) : (
              <>
                {confirming === 'resume' ? <p>{t('task.resumeConfirm.body')}</p> : null}
                <p>{t('task.rerunConfirm.body')}</p>
                {node?.type === 'agent' ? (
                  <p>
                    {t(
                      (task.current?.round ? task.current.sessionFrom : node.session?.mode === 'continue')
                        ? 'task.rerunConfirm.reuse'
                        : 'task.rerunConfirm.new',
                    )}
                  </p>
                ) : null}
              </>
            )}
            <p className="flex items-start gap-2 rounded-w bg-w-amber/8 p-2.5 text-w-amber">
              <Icons.TriangleAlert size={15} className="mt-0.5 shrink-0" />
              {t(withMemo ? 'task.effect.noRollback' : 'task.effect.repeat')}
            </p>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
