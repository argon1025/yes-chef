import type { WorkflowDefinition } from '@yes-chef/core/api';
import { useWorkflow, useTasks } from '../../api';
import { navigate } from '../../router';
import { useT } from '../../i18n';
import { Button, Screen, QueryStatus } from '../../ui';
import { Editor } from './Editor';

// Blank and imported drafts have no saved definition or task history.
export function WorkflowEditorScreen({ id, draft }: { id?: string; draft?: WorkflowDefinition }) {
  return id === undefined ? <Editor draft={draft} /> : <EditLoader id={id} />;
}

function EditLoader({ id }: { id: string }) {
  const t = useT();
  const title = t('screen.editor.editTitle');
  const workflow = useWorkflow(id);
  const tasks = useTasks({ workflow: id });
  // Even if refresh fails, if a definition is received, it retains the current edit version.
  if (workflow.data) return <Editor detail={workflow.data} tasks={tasks.data} />;
  return (
    <Screen title={title}>
      <div className="flex flex-col items-center">
        <QueryStatus query={workflow} title={t('screen.editor.loadFailed')} />
        {workflow.isError && <Button onClick={() => navigate({ name: 'home' })}>{t('common.toHome')}</Button>}
      </div>
    </Screen>
  );
}
