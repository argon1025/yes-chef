import { useDeleteWorkflow, useTasks } from '../api';
import { errorText, useT } from '../i18n';
import { QueryStatus } from '../ui';
import { Dialog } from '../ui/Dialog';
import { workflowDeletionBlock } from './model';

interface Props {
  id: string;
  name: string;
  onClose(): void;
  onDeleted(): void;
}

// Task records remain available even when the workflow definition cannot be parsed.
export function DeleteWorkflowDialog({ id, name, onClose, onDeleted }: Props) {
  const t = useT();
  const tasks = useTasks({ workflow: id });
  const remove = useDeleteWorkflow();
  const reason = workflowDeletionBlock(t, tasks.data);
  const count = tasks.data?.length;
  const ready = tasks.isSuccess && !reason && !remove.isPending;
  return (
    <Dialog
      open
      onClose={() => {
        if (!remove.isPending) onClose();
      }}
      title={t('workflow.delete.title')}
      size="sm"
      confirm={{
        danger: true,
        label: t('action.delete'),
        disabled: !ready,
        onClick: () => remove.mutate(id, { onSuccess: onDeleted }),
      }}
    >
      {tasks.isSuccess ? (
        <p className="wrap-anywhere">
          {count ? t('workflow.delete.bodyTasks', { name, count }) : t('workflow.delete.body', { name })}
        </p>
      ) : (
        <QueryStatus query={tasks} layout="panel" />
      )}
      {(remove.isError || reason) && (
        <p role="alert" className="mt-2 text-w-red">
          {remove.isError ? errorText(t, remove.error) : reason}
        </p>
      )}
    </Dialog>
  );
}
