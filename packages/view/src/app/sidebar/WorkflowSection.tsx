import { WorkflowLink, TaskLink } from './Links';
import type { TaskRecord, WorkflowGroup, WorkflowSummary } from '@yes-chef/core/api';
import { useId, useMemo, useState } from 'react';
import { useConfig, useUpdateConfig, type useWorkflows } from '../../api';
import { errorText, useT } from '../../i18n';
import { Link } from '../../router';
import { stateLabel, stateTone } from '../../status';
import { Alert, ListStatus, Icons } from '../../ui';
import { GroupDialog } from './GroupDialog';
import { groupWorkflows, groupName, editGroups, type GroupAction } from './groups';
import { ATTENTION_VISIBLE, type TaskSummary } from './tasks';
import { workflowTitle, sortWorkflows } from '../../workflow';
import { useWorkflowDrag } from './useWorkflowDrag';
import './groups.css';

const NO_GROUPS: WorkflowGroup[] = [];

export function WorkflowSection({
  workflows,
  summary,
  currentWorkflow,
}: {
  workflows: ReturnType<typeof useWorkflows>;
  summary: TaskSummary | undefined;
  currentWorkflow: string | undefined;
}) {
  const t = useT();
  const labelId = useId();
  const config = useConfig();
  const update = useUpdateConfig();
  const groups = config.data?.workflowGroups ?? NO_GROUPS;
  const [action, setAction] = useState<GroupAction | null>(null);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const sorted = useMemo(() => sortWorkflows(workflows.data ?? []), [workflows.data]);
  const lists = useMemo(() => groupWorkflows(sorted, groups), [sorted, groups]);
  const disabled = !config.data || update.isPending;
  const error = update.isError ? errorText(t, update.error) : undefined;
  const open = (next: GroupAction) => {
    update.reset();
    setAction(next);
  };
  function save(action: GroupAction, target: string) {
    if (disabled || (action.kind === 'move' && groupName(groups, action.workflow.id) === target)) return;
    update.mutate((config) => ({ workflowGroups: editGroups(config.workflowGroups, action, target) }), {
      onSuccess: ({ workflowGroups }) => {
        setAction(null);
        const retained = new Set(workflowGroups.map((g) => g.name));
        retained.delete(target);
        setCollapsed((previous) => previous.intersection(retained));
      },
    });
  }

  const { dragged, over, list, handlers, preview } = useWorkflowDrag((workflow, target) => {
    if (disabled) return;
    if (target === null) open({ kind: 'create', workflow });
    else save({ kind: 'move', workflow }, target);
  });

  function row(workflow: WorkflowSummary) {
    const { id } = workflow;
    const name = workflowTitle(workflow);
    const tasks = summary?.byWorkflow.get(id);
    const move = () => open({ kind: groups.length ? 'move' : 'create', workflow });
    return (
      <li
        key={id}
        className="wg-item mb-px min-w-0 data-dragging:opacity-50"
        data-dragging={dragged?.id === id || undefined}
      >
        <div className="wg-row relative flex min-w-0 items-center">
          <WorkflowLink
            {...handlers(workflow, disabled)}
            workflow={workflow}
            current={id === currentWorkflow}
            active={tasks?.active}
          />
          <GroupMenu label={t('groups.move', { name })} disabled={disabled} onClick={move} />
        </div>
        {tasks && <AttentionList id={id} name={name} items={tasks.attention} />}
      </li>
    );
  }

  function folder(name: string, items: WorkflowSummary[]) {
    const folded = collapsed.has(name);
    const attention = folded ? items.flatMap((item) => summary?.byWorkflow.get(item.id)?.attention ?? []) : [];
    // When folders are collapsed, displays only one item: error, user response pending, or interruption
    const highlight =
      attention.find((task) => stateTone(task) === 'red') ??
      attention.find((task) => task.status === 'action-required') ??
      attention[0];
    const hint = highlight
      ? [t('groups.attention', { count: attention.length }), stateLabel(t, highlight)].join(' · ')
      : undefined;
    const edit = t('groups.editLabel', { name });
    return (
      <li key={name} className="wg-group" data-target={over === name || undefined} data-workflow-group={name}>
        {name ? (
          <div className="wg-heading relative flex min-w-0 items-center rounded-w pr-[5px] hover:bg-w-hover">
            <button
              type="button"
              className="group flex h-8.5 min-w-0 flex-1 items-center gap-[7px] rounded-w pl-1.5 font-semibold text-w-fg"
              aria-expanded={!folded}
              aria-label={name}
              aria-description={hint}
              title={hint ? name + ' · ' + hint : name}
              onClick={() => setCollapsed((prev) => prev.symmetricDifference(new Set([name])))}
            >
              <Icons.ChevronRight
                className="flex-none text-w-fg-3 group-aria-expanded:[transform:rotate(90deg)]"
                size={12}
              />
              <Icons.Folder className="flex-none text-w-fg-3" size={15} />
              <span className="min-w-0 truncate">{name}</span>
              <span className="text-w-xs text-w-fg-3">{items.length}</span>
              {highlight && <i className="w-dot" data-tone={stateTone(highlight)} />}
            </button>
            <GroupMenu label={edit} disabled={disabled} onClick={() => open({ kind: 'edit', name })} />
          </div>
        ) : items.length || dragged ? (
          <div className="mx-[9px] mt-2.5 mb-1 text-[11px] font-[550] text-w-fg-3">{t('groups.none')}</div>
        ) : null}
        {!folded && (
          <ul aria-label={name || t('groups.none')} className={name ? 'wg-children' : undefined}>
            {items.map(row)}
            {!items.length && (name || dragged) ? (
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
        <button
          type="button"
          className="w-side-icon wg-add"
          disabled={disabled}
          aria-label={t('groups.create')}
          title={t('groups.create')}
          onClick={() => open({ kind: 'create' })}
          data-dragging={!!dragged || undefined}
          data-target={over === null || undefined}
          data-new-workflow-group=""
        >
          <Icons.FolderPlus size={15} />
        </button>
        <Link
          to={{ name: 'workflow-new' }}
          className="w-side-icon"
          aria-label={t('nav.addWorkflow')}
          title={t('nav.addWorkflow')}
        >
          <Icons.Plus size={16} />
        </Link>
      </div>
      <div ref={list} className="w-side-scroll w-scroll">
        {error && !action && <Alert className="px-2">{error}</Alert>}
        {!workflows.isSuccess ? (
          <ListStatus query={workflows} title={t('nav.loadFailed')} />
        ) : !groups.length && !sorted.length ? (
          <p className="px-2.5 py-[5px] text-[12px] text-w-fg-3">{t('nav.empty')}</p>
        ) : (
          <ul aria-labelledby={labelId}>
            {groups.length ? Array.from(lists, ([name, items]) => folder(name, items)) : sorted.map(row)}
          </ul>
        )}
      </div>
      {preview}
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

function AttentionList({ id, name, items }: { id: string; name: string; items: TaskRecord[] }) {
  const t = useT();
  if (!items.length) return null;
  const rest = items.length - ATTENTION_VISIBLE;
  return (
    <ul aria-label={t('nav.attentionList', { name })} className="flex flex-col gap-px">
      {items.slice(0, ATTENTION_VISIBLE).map((task) => (
        <li key={task.id}>
          <TaskLink task={task} />
        </li>
      ))}
      {rest > 0 && (
        <li>
          <Link
            to={{ name: 'workflow', id }}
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
