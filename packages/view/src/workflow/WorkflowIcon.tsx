import { workflowIcon, WORKFLOW_ICON_NAMES, WORKFLOW_COLORS as colors } from '@yes-chef/workflow';
import { useId } from 'react';
import { useT } from '../i18n';
import type { WorkflowUi } from '@yes-chef/core/api';
import { Icons, type Tone } from '../ui';

const symbols = {
  workflow: Icons.Workflow,
  bot: Icons.Bot,
  sparkles: Icons.Sparkles,
  zap: Icons.Zap,
  'git-pull-request': Icons.GitPullRequest,
  'git-branch': Icons.GitBranch,
  'code-xml': Icons.CodeXml,
  'square-terminal': Icons.SquareTerminal,
  bug: Icons.Bug,
  'shield-check': Icons.ShieldCheck,
  database: Icons.Database,
  server: Icons.Server,
  cloud: Icons.Cloud,
  rocket: Icons.Rocket,
  package: Icons.Package,
  blocks: Icons.Blocks,
  'clipboard-check': Icons.ClipboardCheck,
  'file-text': Icons.FileText,
  'book-open': Icons.BookOpen,
  'folder-kanban': Icons.FolderKanban,
  'chart-column': Icons.ChartColumn,
  activity: Icons.Activity,
  search: Icons.Search,
  globe: Icons.Globe,
  mail: Icons.Mail,
  bell: Icons.Bell,
  'messages-square': Icons.MessagesSquare,
  users: Icons.Users,
  'calendar-days': Icons.CalendarDays,
  timer: Icons.Timer,
  wrench: Icons.Wrench,
  'chef-hat': Icons.ChefHat,
  fingerprint: Icons.Fingerprint,
  'key-round': Icons.KeyRound,
  'lock-keyhole': Icons.LockKeyhole,
  'shield-alert': Icons.ShieldAlert,
  wifi: Icons.Wifi,
  'hard-drive': Icons.HardDrive,
  network: Icons.Network,
  webhook: Icons.Webhook,
  'git-merge': Icons.GitMerge,
  'git-commit-horizontal': Icons.GitCommitHorizontal,
  braces: Icons.Braces,
  'file-code': Icons.FileCode,
  'flask-conical': Icons.FlaskConical,
  'test-tube': Icons.TestTube,
  boxes: Icons.Boxes,
  container: Icons.Container,
  brain: Icons.Brain,
  cpu: Icons.Cpu,
  'circuit-board': Icons.CircuitBoard,
  'bot-message-square': Icons.BotMessageSquare,
  'wand-sparkles': Icons.WandSparkles,
  lightbulb: Icons.Lightbulb,
  puzzle: Icons.Puzzle,
  'scan-text': Icons.ScanText,
  'notebook-pen': Icons.NotebookPen,
  'clipboard-list': Icons.ClipboardList,
  'file-spreadsheet': Icons.FileSpreadsheet,
  'folder-open': Icons.FolderOpen,
  archive: Icons.Archive,
  'chart-pie': Icons.ChartPie,
  'chart-no-axes-combined': Icons.ChartNoAxesCombined,
  gauge: Icons.Gauge,
  clock: Icons.Clock,
  send: Icons.Send,
  rss: Icons.Rss,
  inbox: Icons.Inbox,
  heart: Icons.Heart,
  star: Icons.Star,
  flame: Icons.Flame,
  'triangle-alert': Icons.TriangleAlert,
  coffee: Icons.Coffee,
  pizza: Icons.Pizza,
  store: Icons.Store,
  'shopping-cart': Icons.ShoppingCart,
  image: Icons.Image,
  camera: Icons.Camera,
  music: Icons.Music,
  'gamepad-2': Icons.Gamepad2,
};
export const WORKFLOW_ICONS = WORKFLOW_ICON_NAMES.map((name) => ({ name, Icon: symbols[name] }));
export const WORKFLOW_COLORS = colors satisfies readonly Tone[];

export function folderColor(color?: string) {
  return WORKFLOW_COLORS.find((value) => value === color) ?? 'sky';
}

export function resolveWorkflowIcon(icon?: WorkflowUi['icon']) {
  const { name, color } = workflowIcon(icon);
  return { name, color, Icon: symbols[name] };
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
