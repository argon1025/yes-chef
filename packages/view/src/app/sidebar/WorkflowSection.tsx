import { WorkflowLink, TaskLink } from './Links';
import type { TaskRecord, WorkflowGroup, WorkflowSummary } from '@yes-chef/core/api';
import { useId, useMemo, useState } from 'react';
import { useConfig, useUpdateConfig, type useWorkflows } from '../../api';
import { errorText, useT } from '../../i18n';
import { Link, navigate, parseRoute } from '../../router';
import { stateLabel, stateTone } from '../../status';
import { DeleteWorkflowDialog } from '../../tasks';
import { Alert, ListStatus, Icons, Menu } from '../../ui';
import { GroupDialog } from './GroupDialog';
import { groupWorkflows, groupName, editGroups, orderedWorkflows, moveRelative, type GroupAction } from './groups';
import { VISIBLE_PER_GROUP, type TaskSummary, type WorkflowTasks } from './tasks';
import { folderColor, IconTile } from '../../workflow/WorkflowIcon';
import { workflowTitle } from '../../workflow';
import { useWorkflowDrag } from './useWorkflowDrag';
import './groups.css';

const NO_GROUPS: WorkflowGroup[] = [];

export function WorkflowSection({
  workflows,
  summary,
  currentWorkflow,
  currentTask,
  compact,
}: {
  compact: boolean;
  workflows: ReturnType<typeof useWorkflows>;
  summary: TaskSummary | undefined;
  currentWorkflow: string | undefined;
  currentTask: TaskRecord | undefined;
}) {
  const t = useT();
  const labelId = useId();
  const config = useConfig();
  const update = useUpdateConfig();
  const groups = config.data?.workflowGroups ?? NO_GROUPS;
  const [action, setAction] = useState<GroupAction | null>(null);
  const [deleting, setDeleting] = useState<WorkflowSummary>();
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [openFolders, setOpenFolders] = useState(new Set<string>());
  const [tip, setTip] = useState<{ name: string; left: number; top: number }>();
  function showTip(target: EventTarget) {
    if (!compact || !(target instanceof Element)) return;
    const el = target.closest<HTMLElement>('[data-label]');
    if (!el?.dataset.label) return setTip(undefined);
    const box = el.getBoundingClientRect();
    setTip({ name: el.dataset.label, left: box.right + 16, top: box.top + box.height / 2 });
  }
  const hideTip = () => setTip(undefined);
  const order = config.data?.workflowOrder;
  const sorted = useMemo(() => orderedWorkflows(workflows.data ?? [], order), [workflows.data, order]);
  const lists = useMemo(() => groupWorkflows(sorted, groups), [sorted, groups]);
  const disabled = !config.data || update.isPending;
  const error = update.isError ? errorText(t, update.error) : undefined;
  const open = (next: GroupAction) => {
    update.reset();
    setAction(next);
  };
  function save(action: GroupAction, target: string, color?: string) {
    if (disabled || (action.kind === 'move' && groupName(groups, action.workflow.id) === target)) return;
    update.mutate((config) => ({ workflowGroups: editGroups(config.workflowGroups, action, target, color) }), {
      onSuccess: ({ workflowGroups }) => {
        setAction(null);
        const retained = new Set(workflowGroups.map((g) => g.name));
        setOpenFolders((previous) => {
          const next = previous.intersection(retained);
          if (target && (compact || (action.kind === 'edit' && previous.has(action.name)))) next.add(target);
          return next;
        });
        setCollapsed((previous) => {
          const next = previous.intersection(retained);
          next.delete(target);
          return next;
        });
      },
    });
  }

  const { dragged, over, list, handlers, preview } = useWorkflowDrag((item, target) => {
    if (disabled) return;
    if (item.kind === 'group') {
      if (target.kind !== 'group') return;
      update.mutate(({ workflowGroups }) => {
        const source = workflowGroups.find((g) => g.name === item.name);
        const anchor = workflowGroups.find((g) => g.name === target.name);
        return source && anchor ? { workflowGroups: moveRelative(workflowGroups, source, anchor, target.side) } : {};
      });
      return;
    }
    const { workflow } = item;
    if (target.kind === 'create') return open({ kind: 'create', workflow });
    if (target.kind === 'folder') return save({ kind: 'move', workflow }, target.name);
    if (target.kind !== 'row') return;
    update.mutate(({ workflowGroups, workflowOrder }) => {
      const ids = orderedWorkflows(workflows.data ?? [], workflowOrder).map((w) => w.id);
      const name = groupName(workflowGroups, target.id);
      const next = editGroups(workflowGroups, { kind: 'move', workflow }, name);
      return {
        ...(next !== workflowGroups && { workflowGroups: next }),
        workflowOrder: moveRelative(ids, workflow.id, target.id, target.side),
      };
    });
  });

  const iconSize = compact ? 26 : 20;
  const childIconSize = compact ? 22 : 18;

  function row(workflow: WorkflowSummary, size: number) {
    const { id } = workflow;
    const name = workflowTitle(workflow);
    const tasks = summary?.get(id);
    const move = () => open({ kind: groups.length ? 'move' : 'create', workflow });
    return (
      <li
        key={id}
        className="wg-item mb-px min-w-0 data-dragging:opacity-50"
        data-dragging={(dragged?.kind === 'workflow' && dragged.workflow.id === id) || undefined}
        data-workflow-row={id}
        data-insert={over?.kind === 'row' && over.id === id ? over.side : undefined}
      >
        <div className="wg-row relative flex min-w-0 items-center">
          <WorkflowLink
            {...handlers({ kind: 'workflow', workflow }, disabled)}
            compact={compact}
            iconSize={size}
            attention={compact ? tasks?.attention[0] : undefined}
            workflow={workflow}
            current={id === currentWorkflow || (compact && currentTask?.workflow === id)}
            active={tasks?.active.length}
          />
          {!compact && (
            <Menu
              className="wg-action wg-menu"
              label={t('nav.workflowMenu', { name })}
              icon={<Icons.Ellipsis size={15} />}
              align="end"
              items={[
                { label: t('groups.moveTitle'), icon: <Icons.Folder size={15} />, disabled, onSelect: move },
                {
                  label: t('workflow.delete.title'),
                  icon: <Icons.Trash2 size={15} />,
                  danger: true,
                  onSelect: () => setDeleting(workflow),
                },
              ]}
            />
          )}
        </div>
        {!compact && (
          <TaskLinks
            id={id}
            name={name}
            tasks={tasks}
            current={currentTask?.workflow === id ? currentTask : undefined}
          />
        )}
      </li>
    );
  }

  function folder(name: string, items: WorkflowSummary[]) {
    const folded = !!name && (compact ? !openFolders.has(name) : collapsed.has(name));
    const color = folderColor(groups.find((group) => group.name === name)?.color);
    const selected = items.some((item) => item.id === (currentTask?.workflow ?? currentWorkflow));
    const attention = folded ? items.flatMap((item) => summary?.get(item.id)?.attention ?? []) : [];
    // When folders are collapsed, displays only one item: error, user response pending, or interruption
    const highlight =
      attention.find((task) => stateTone(task) === 'red') ??
      attention.find((task) => task.status === 'action-required') ??
      attention[0];
    const hint = highlight
      ? [t('groups.attention', { count: attention.length }), stateLabel(t, highlight)].join(' · ')
      : undefined;
    const drag = handlers({ kind: 'group', name }, disabled);
    const edit = t('groups.editLabel', { name });
    return (
      <li
        key={name}
        className="wg-group"
        data-target={(over?.kind === 'folder' && over.name === name) || undefined}
        data-insert={over?.kind === 'group' && over.name === name ? over.side : undefined}
        data-dragging={(dragged?.kind === 'group' && dragged.name === name) || undefined}
        data-selected={(selected && folded) || undefined}
        data-workflow-group={name}
        data-tone={color}
      >
        {name ? (
          <div className="wg-heading relative flex min-w-0 items-center rounded-w pr-[5px] hover:bg-w-hover">
            <button
              type="button"
              className="group flex h-8.5 min-w-0 flex-1 items-center gap-[7px] rounded-w pl-1.5 font-semibold text-w-fg"
              aria-expanded={!folded}
              aria-label={name}
              aria-description={hint}
              title={compact ? undefined : hint ? name + ' · ' + hint : name}
              data-label={compact ? (hint ? name + ' · ' + hint : name) : undefined}
              {...drag}
              onClick={(event) => {
                drag.onClick?.(event);
                if (event.defaultPrevented) return;
                const toggle = compact ? setOpenFolders : setCollapsed;
                toggle((previous) => previous.symmetricDifference(new Set([name])));
              }}
            >
              {!compact && (
                <Icons.ChevronRight
                  className="flex-none text-w-fg-3 group-aria-expanded:[transform:rotate(90deg)]"
                  size={12}
                />
              )}
              <IconTile
                Icon={folded ? Icons.Folder : Icons.FolderOpen}
                size={iconSize}
                color={color}
                fillOpacity={folded ? 0.9 : 0.3}
              />
              {!compact && (
                <>
                  <span className="min-w-0 truncate">{name}</span>
                  <span className="text-w-xs text-w-fg-3">{items.length}</span>
                </>
              )}
              {highlight && <i className="w-dot" data-tone={stateTone(highlight)} />}
            </button>
            {!compact && <GroupMenu label={edit} disabled={disabled} onClick={() => open({ kind: 'edit', name })} />}
          </div>
        ) : compact ? (
          dragged?.kind === 'workflow' &&
          !items.length && (
            <div className="wg-drop-out" title={t('groups.dropOut')}>
              <Icons.LogOut size={16} />
            </div>
          )
        ) : items.length || dragged ? (
          <div className="mx-[9px] mt-2.5 mb-1 text-[11px] font-[550] text-w-fg-3">{t('groups.none')}</div>
        ) : null}
        {!folded && (
          <ul aria-label={name || t('groups.none')} className={name ? 'wg-children' : undefined}>
            {items.map((item) => row(item, name ? childIconSize : iconSize))}
            {!compact && !items.length && (name || dragged) ? (
              <li className="mt-0.5 mb-1.5 rounded-w border border-dashed border-w-line-2 p-2 text-center text-[12px] text-w-fg-3">
                {t(!name ? 'groups.dropOut' : dragged ? 'groups.drop' : 'groups.empty')}
              </li>
            ) : null}
          </ul>
        )}
      </li>
    );
  }

  return (
    <>
      <div className="w-side-caption">
        <span id={labelId} className="min-w-0 flex-1 truncate">
          {t('nav.workflows')}
        </span>
        {!compact && (
          <button
            type="button"
            className="w-side-icon wg-add"
            disabled={disabled}
            aria-label={t('groups.create')}
            title={t('groups.create')}
            onClick={() => open({ kind: 'create' })}
            data-dragging={dragged?.kind === 'workflow' || undefined}
            data-target={over?.kind === 'create' || undefined}
            data-new-workflow-group=""
          >
            <Icons.FolderPlus size={15} />
          </button>
        )}
        <Link
          to={{ name: 'workflow-new' }}
          className="w-side-icon"
          aria-label={t('nav.addWorkflow')}
          title={t('nav.addWorkflow')}
        >
          <Icons.Plus size={16} />
        </Link>
      </div>
      <div
        ref={list}
        className="w-side-scroll w-scroll"
        onPointerOver={(event) => {
          if (!event.buttons && event.pointerType !== 'touch') showTip(event.target);
        }}
        onPointerDown={hideTip}
        onPointerLeave={hideTip}
        onScroll={hideTip}
        onFocus={(event) => {
          if (event.target.matches(':focus-visible')) showTip(event.target);
        }}
        onBlur={hideTip}
        onKeyDown={(event) => {
          if (event.key === 'Escape') hideTip();
        }}
      >
        {error && !action && <Alert className="px-2">{error}</Alert>}
        {!workflows.isSuccess ? (
          <ListStatus query={workflows} title={t('nav.loadFailed')} />
        ) : !groups.length && !sorted.length ? (
          <p className={compact ? 'sr-only' : 'px-2.5 py-[5px] text-[12px] text-w-fg-3'}>{t('nav.empty')}</p>
        ) : (
          <ul aria-labelledby={labelId}>
            {groups.length
              ? Array.from(lists, ([name, items]) => folder(name, items))
              : sorted.map((item) => row(item, iconSize))}
          </ul>
        )}
      </div>
      {compact && tip && !dragged && (
        <div role="tooltip" className="wg-tip" style={{ top: tip.top, left: tip.left }}>
          {tip.name}
        </div>
      )}
      {preview}
      {deleting && (
        <DeleteWorkflowDialog
          id={deleting.id}
          name={workflowTitle(deleting)}
          onClose={() => setDeleting(undefined)}
          onDeleted={() => {
            setDeleting(undefined);
            const route = parseRoute(window.location.hash);
            if ('id' in route && route.name !== 'plugin' && route.id === deleting.id) navigate({ name: 'home' });
          }}
        />
      )}
      {action && (
        <GroupDialog
          action={action}
          groups={groups}
          error={error}
          pending={update.isPending}
          onSave={save}
          onClose={() => {
            if (!update.isPending) update.reset();
            setAction(null);
          }}
        />
      )}
    </>
  );
}

function TaskLinks({
  id,
  name,
  tasks,
  current,
}: {
  id: string;
  name: string;
  tasks: WorkflowTasks | undefined;
  current: TaskRecord | undefined;
}) {
  const t = useT();
  if (!tasks && !current) return null;
  const { attention = [], active = [] } = tasks ?? {};
  const visible = [...attention.slice(0, VISIBLE_PER_GROUP), ...active.slice(0, VISIBLE_PER_GROUP)];
  let rest = attention.length + active.length - visible.length;
  // Keep the open task visible when it advances, finishes or falls below the cutoff.
  if (current && !visible.some((item) => item.id === current.id)) {
    visible.push(current);
    if (current.status !== 'finished') rest--;
  }
  return (
    <ul aria-label={t('nav.workflowTasks', { name })} className="flex flex-col gap-px">
      {visible.map((task) => (
        <li key={task.id}>
          <TaskLink task={task} current={task.id === current?.id} />
        </li>
      ))}
      {rest > 0 && (
        <li>
          <Link
            to={{ name: 'workflow-tasks', id, list: 'tasks' }}
            className="w-side-row w-side-sub text-w-fg-3"
            aria-label={t('nav.moreLabel', { count: rest, name })}
          >
            {t('common.moreCount', { count: rest })}
          </Link>
        </li>
      )}
    </ul>
  );
}

function GroupMenu({ label, ...props }: { label: string; onClick(): void; disabled: boolean }) {
  return (
    <button type="button" className="w-side-icon wg-action" aria-label={label} title={label} {...props}>
      <Icons.Ellipsis size={15} />
    </button>
  );
}
