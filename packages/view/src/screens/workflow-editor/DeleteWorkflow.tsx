// Deletion is blocked while a task can still be interrupted, even if that task starts after the dialog opens.
import { useId, useState } from 'react';
import type { TaskRecord } from '@yes-chef/core/api';
import { useDeleteWorkflow } from '../../api';
import { errorText, useT } from '../../i18n';
import { navigate } from '../../router';
import { Button, Icons } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { taskActions } from '../../tasks/model';

interface DeleteWorkflowProps {
  id: string;
  name: string;
  tasks?: readonly TaskRecord[];
}

export function DeleteWorkflow({ id, name, tasks }: DeleteWorkflowProps) {
  const t = useT();
  const remove = useDeleteWorkflow();
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  // Cancellable tasks are those that have a task conversation with a stop button.
  const blocking = tasks?.filter((task) => taskActions(task).includes('interrupt')).length ?? 0;
  const blocked = blocking > 0;
  const reason = t('screen.editor.delete.blocked', { count: blocking });
  const count = tasks?.length ?? 0;

  return (
    <>
      {blocked ? (
        <span id={reasonId} className="mr-1 text-w-sm text-w-fg-2">
          {reason}
        </span>
      ) : null}
      <Button
        variant="danger"
        // Before receiving the task list, we don't know whether to block or not, nor do we know how many tasks to
        // delete.
        disabled={tasks === undefined || blocked}
        aria-describedby={blocked ? reasonId : undefined}
        onClick={() => {
          remove.reset();
          setOpen(true);
        }}
      >
        <Icons.Trash2 size={14} /> {t('action.delete')}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t('screen.editor.delete.title')}
        size="sm"
        confirm={{
          danger: true,
          label: t('action.delete'),
          disabled: remove.isPending || blocked,
          onClick: () => remove.mutate(id, { onSuccess: () => navigate({ name: 'home' }) }),
        }}
      >
        <p>
          {count > 0 ? t('screen.editor.delete.bodyTasks', { name, count }) : t('screen.editor.delete.body', { name })}
        </p>
        {/*
         * The workflow engine's rejection comes first. If a reason for blocking is known before rejection, it is
         * displayed.
         */}
        {remove.isError || blocked ? (
          <p role="alert" className="mt-2 text-w-red">
            {remove.isError ? errorText(t, remove.error) : reason}
          </p>
        ) : null}
      </Dialog>
    </>
  );
}
