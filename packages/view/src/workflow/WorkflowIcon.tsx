import { useId } from 'react';
import { useT } from '../i18n';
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
  { name: 'fingerprint', Icon: Icons.Fingerprint },
  { name: 'key-round', Icon: Icons.KeyRound },
  { name: 'lock-keyhole', Icon: Icons.LockKeyhole },
  { name: 'shield-alert', Icon: Icons.ShieldAlert },
  { name: 'wifi', Icon: Icons.Wifi },
  { name: 'hard-drive', Icon: Icons.HardDrive },
  { name: 'network', Icon: Icons.Network },
  { name: 'webhook', Icon: Icons.Webhook },
  { name: 'git-merge', Icon: Icons.GitMerge },
  { name: 'git-commit-horizontal', Icon: Icons.GitCommitHorizontal },
  { name: 'braces', Icon: Icons.Braces },
  { name: 'file-code', Icon: Icons.FileCode },
  { name: 'flask-conical', Icon: Icons.FlaskConical },
  { name: 'test-tube', Icon: Icons.TestTube },
  { name: 'boxes', Icon: Icons.Boxes },
  { name: 'container', Icon: Icons.Container },
  { name: 'brain', Icon: Icons.Brain },
  { name: 'cpu', Icon: Icons.Cpu },
  { name: 'circuit-board', Icon: Icons.CircuitBoard },
  { name: 'bot-message-square', Icon: Icons.BotMessageSquare },
  { name: 'wand-sparkles', Icon: Icons.WandSparkles },
  { name: 'lightbulb', Icon: Icons.Lightbulb },
  { name: 'puzzle', Icon: Icons.Puzzle },
  { name: 'scan-text', Icon: Icons.ScanText },
  { name: 'notebook-pen', Icon: Icons.NotebookPen },
  { name: 'clipboard-list', Icon: Icons.ClipboardList },
  { name: 'file-spreadsheet', Icon: Icons.FileSpreadsheet },
  { name: 'folder-open', Icon: Icons.FolderOpen },
  { name: 'archive', Icon: Icons.Archive },
  { name: 'chart-pie', Icon: Icons.ChartPie },
  { name: 'chart-no-axes-combined', Icon: Icons.ChartNoAxesCombined },
  { name: 'gauge', Icon: Icons.Gauge },
  { name: 'clock', Icon: Icons.Clock },
  { name: 'send', Icon: Icons.Send },
  { name: 'rss', Icon: Icons.Rss },
  { name: 'inbox', Icon: Icons.Inbox },
  { name: 'heart', Icon: Icons.Heart },
  { name: 'star', Icon: Icons.Star },
  { name: 'flame', Icon: Icons.Flame },
  { name: 'triangle-alert', Icon: Icons.TriangleAlert },
  { name: 'coffee', Icon: Icons.Coffee },
  { name: 'pizza', Icon: Icons.Pizza },
  { name: 'store', Icon: Icons.Store },
  { name: 'shopping-cart', Icon: Icons.ShoppingCart },
  { name: 'image', Icon: Icons.Image },
  { name: 'camera', Icon: Icons.Camera },
  { name: 'music', Icon: Icons.Music },
  { name: 'gamepad-2', Icon: Icons.Gamepad2 },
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

export function folderColor(color?: string) {
  return WORKFLOW_COLORS.find((value) => value === color) ?? 'sky';
}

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
  return <IconTile Icon={Icon} color={color} size={size} />;
}

export function IconTile({
  Icon,
  color,
  size = 22,
  fillOpacity,
}: {
  Icon: typeof Icons.Folder;
  color: Tone;
  size?: number;
  fillOpacity?: number;
}) {
  return (
    <span className="w-workflow-icon" data-tone={color} style={{ width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.64)} fill={fillOpacity ? 'currentColor' : 'none'} fillOpacity={fillOpacity} />
    </span>
  );
}

export function IconColors({
  color,
  onChange,
}: {
  color: string;
  onChange(color: (typeof WORKFLOW_COLORS)[number]): void;
}) {
  const t = useT();
  const field = useId();
  return (
    <fieldset>
      <legend className="w-label">{t('workflowIcon.color')}</legend>
      <div className="w-icon-options w-icon-colors">
        {WORKFLOW_COLORS.map((value) => {
          const label = t(`workflowIcon.color.${value}`);
          return (
            <label key={value} title={label} data-tone={value} className="w-icon-color">
              <input
                className="sr-only"
                type="radio"
                name={field}
                checked={color === value}
                aria-label={label}
                onChange={() => onChange(value)}
              />
              <span>{color === value && <Icons.Check size={14} strokeWidth={2.7} />}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
