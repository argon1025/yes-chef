import { useEffect } from 'react';
import { useNewWorkflow } from './new-workflow';
import { useRoute } from '../router';
import { ChatScreen } from '../screens/chats/ChatScreen';
import { DashboardScreen } from '../screens/dashboard/DashboardScreen';
import { PluginDetailScreen } from '../screens/plugins/PluginDetailScreen';
import { PluginListScreen } from '../screens/plugins/PluginListScreen';
import { SettingsScreen } from '../screens/settings/SettingsScreen';
import { TaskScreen } from '../screens/task/TaskScreen';
import { WorkflowDetailScreen } from '../screens/workflow-detail/WorkflowDetailScreen';
import { WorkflowEditorScreen } from '../screens/workflow-editor/WorkflowEditorScreen';

export function RouteView() {
  const route = useRoute();
  const { key, draft } = useNewWorkflow();
  useEffect(() => {
    if (route.name !== 'workflow-new' && draft) useNewWorkflow.setState({ draft: undefined });
  }, [route.name, draft]);
  switch (route.name) {
    case 'home':
      return <DashboardScreen />;
    case 'workflow':
    case 'workflow-tasks':
    case 'task':
      return (
        <WorkflowDetailScreen
          key={route.id}
          {...route}
          renderTask={(taskId, definition, onClose) => (
            <TaskScreen key={taskId} taskId={taskId} definition={definition} onClose={onClose} />
          )}
        />
      );
    case 'workflow-new':
      return <WorkflowEditorScreen key={'new-' + key} draft={draft} />;
    case 'workflow-edit':
      return <WorkflowEditorScreen key={'edit-' + route.id} id={route.id} />;
    case 'plugins':
      return <PluginListScreen store={route.store} />;
    case 'plugin':
      return <PluginDetailScreen key={route.id} id={route.id} />;
    case 'settings':
      return <SettingsScreen section={route.section} />;
    // When switching conversations, the left-side list remains intact. Only the right-side ChatScreen is replaced.
    case 'chats':
      return <ChatScreen draft={route.draft} />;
    case 'chat':
      return <ChatScreen id={route.id} />;
  }
}
