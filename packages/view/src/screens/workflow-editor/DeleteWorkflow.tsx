import { useId, useState } from 'react';
import type { TaskRecord } from '@yes-chef/core/api';
import { DeleteWorkflowDialog } from '../../tasks';
import { useT } from '../../i18n';
import { navigate } from '../../router';
import { Button, Icons } from '../../ui';
import { workflowDeletionBlock } from '../../tasks/model';

interface DeleteWorkflowProps {
  id: string;
  name: string;
  tasks?: readonly TaskRecord[];
}

export function DeleteWorkflow({ id, name, tasks }: DeleteWorkflowProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  const reason = workflowDeletionBlock(t, tasks);
  return (
    <>
      {reason && (
        <span id={reasonId} className="mr-1 text-w-sm text-w-fg-2">
          {reason}
        </span>
      )}
      <Button
        variant="danger"
        disabled={!tasks || !!reason}
        aria-describedby={reason ? reasonId : undefined}
        onClick={() => setOpen(true)}
      >
        <Icons.Trash2 size={14} /> {t('action.delete')}
      </Button>
      {open && (
        <DeleteWorkflowDialog
          id={id}
          name={name}
          onClose={() => setOpen(false)}
          onDeleted={() => navigate({ name: 'home' })}
        />
      )}
    </>
  );
}
