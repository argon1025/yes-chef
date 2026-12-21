import { useRoute } from '../router';
import { ChatScreen } from '../screens/chats/ChatScreen';
import { DashboardScreen } from '../screens/dashboard/DashboardScreen';
import { PluginDetailScreen } from '../screens/plugins/PluginDetailScreen';
import { PluginListScreen } from '../screens/plugins/PluginListScreen';
import { SettingsScreen } from '../screens/settings/SettingsScreen';
import { WorkflowTasksPage } from '../screens/workflow-detail/WorkflowTasksPage';
import { TaskScreen } from '../screens/task/TaskScreen';
import { WorkflowDetailScreen } from '../screens/workflow-detail/WorkflowDetailScreen';
import { WorkflowEditorScreen } from '../screens/workflow-editor/WorkflowEditorScreen';

export function RouteView() {
  const route = useRoute();

  switch (route.name) {
    case 'home':
      return <DashboardScreen />;
    case 'workflow':
      return <WorkflowDetailScreen key={route.id} id={route.id} />;
    case 'workflow-tasks':
      return <WorkflowTasksPage key={route.id} id={route.id} list={route.list} node={route.node} />;
    case 'task':
      return <TaskScreen key={route.task} taskId={route.task} workflowId={route.id} list={route.list} />;
    case 'workflow-new':
      return <WorkflowEditorScreen />;
    case 'workflow-edit':
      return <WorkflowEditorScreen key={route.id} id={route.id} />;
    case 'plugins':
      return <PluginListScreen />;
    case 'plugin':
      return <PluginDetailScreen key={route.id} id={route.id} />;
    case 'settings':
      return <SettingsScreen section={route.section} />;
    // When switching conversations, the left-side list remains intact. Only the right-side ChatScreen is replaced.
    case 'chats':
    case 'chat':
      return <ChatScreen id={route.name === 'chat' ? route.id : undefined} />;
  }
}
