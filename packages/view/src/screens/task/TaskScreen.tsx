import type { WorkflowDefinition } from '@yes-chef/core/api';
import { useTask } from '../../api';
import { useT } from '../../i18n';
import { IconButton, Icons, QueryStatus } from '../../ui';
import { TaskView } from './TaskView';

interface Props {
  taskId: string;
  definition?: WorkflowDefinition;
  onClose(): void;
}

export function TaskScreen({ taskId, definition, onClose }: Props) {
  const detail = useTask(taskId);
  const t = useT();
  const close = (
    <IconButton label={t('task.closeDetail')} onClick={onClose}>
      <Icons.X size={16} />
    </IconButton>
  );
  return detail.isSuccess ? (
    <TaskView detail={detail.data} definition={definition} close={close} />
  ) : (
    <>
      <div className="flex justify-end px-4 pt-3">{close}</div>
      <QueryStatus query={detail} />
    </>
  );
}
