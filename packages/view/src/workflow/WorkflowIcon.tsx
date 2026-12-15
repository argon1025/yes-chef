import type { WorkflowUi } from '@yes-chef/core/api';
import { Icons, type Tone } from '../ui';

/** Groups only supported icons. The saved name follows Lucide's kebab-case format. */
export const WORKFLOW_ICONS = [
  { name: 'workflow', Icon: Icons.Workflow },
  { name: 'bot', Icon: Icons.Bot },
  { name: 'sparkles', Icon: Icons.Sparkles },
  { name: 'zap', Icon: Icons.Zap },
  { name: 'git-pull-request', Icon: Icons.GitPullRequest },
  { name: 'git-branch', Icon: Icons.GitBranch },
  { name: 'code-xml', Icon: Icons.CodeXml },
  { name: 'square-terminal', Icon: Icons.SquareTerminal },
  { name: 'bug', Icon: Icons.Bug },
  { name: 'shield-check', Icon: Icons.ShieldCheck },
  { name: 'database', Icon: Icons.Database },
  { name: 'server', Icon: Icons.Server },
  { name: 'cloud', Icon: Icons.Cloud },
  { name: 'rocket', Icon: Icons.Rocket },
  { name: 'package', Icon: Icons.Package },
  { name: 'blocks', Icon: Icons.Blocks },
  { name: 'clipboard-check', Icon: Icons.ClipboardCheck },
  { name: 'file-text', Icon: Icons.FileText },
  { name: 'book-open', Icon: Icons.BookOpen },
  { name: 'folder-kanban', Icon: Icons.FolderKanban },
  { name: 'chart-column', Icon: Icons.ChartColumn },
  { name: 'activity', Icon: Icons.Activity },
  { name: 'search', Icon: Icons.Search },
  { name: 'globe', Icon: Icons.Globe },
  { name: 'mail', Icon: Icons.Mail },
  { name: 'bell', Icon: Icons.Bell },
  { name: 'messages-square', Icon: Icons.MessagesSquare },
  { name: 'users', Icon: Icons.Users },
  { name: 'calendar-days', Icon: Icons.CalendarDays },
  { name: 'timer', Icon: Icons.Timer },
  { name: 'wrench', Icon: Icons.Wrench },
  { name: 'chef-hat', Icon: Icons.ChefHat },
] as const;

export const WORKFLOW_COLORS = [
  'grey',
  'violet',
  'blue',
  'sky',
  'green',
  'amber',
  'orange',
  'red',
  'pink',
] as const satisfies readonly Tone[];

/** Unspecified colors are uniformly set to gray for distinction in status indicators. */
export function resolveWorkflowIcon(icon?: WorkflowUi['icon']) {
  const symbol = WORKFLOW_ICONS.find(({ name }) => name === icon?.name) ?? WORKFLOW_ICONS[0];
  const color = WORKFLOW_COLORS.find((value) => value === icon?.color) ?? 'grey';
  return { ...symbol, color };
}

export function WorkflowIcon({
  icon,
  plain = false,
  size = plain ? 16 : 22,
}: {
  icon?: WorkflowUi['icon'];
  size?: number;
  plain?: boolean;
}) {
  const { Icon, color } = resolveWorkflowIcon(icon);
  if (plain) return <Icon className="w-workflow-symbol" data-tone={color} size={size} aria-hidden="true" />;
  return (
    <span className="w-workflow-icon" data-tone={color} style={{ width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.64)} />
    </span>
  );
}
