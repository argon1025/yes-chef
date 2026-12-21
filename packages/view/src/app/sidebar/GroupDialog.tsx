import type { WorkflowGroup } from '@yes-chef/core/api';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { WorkflowIcon, folderColor, IconColors } from '../../workflow/WorkflowIcon';
import { Alert, Button, Input, Icons } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { workflowTitle } from '../../workflow';
import { groupName, type GroupAction } from './groups';

interface Props {
  action: GroupAction;
  groups: WorkflowGroup[];
  pending: boolean;
  error?: string;
  onClose(): void;
  onSave(action: GroupAction, name: string, color?: string): void;
}

export function GroupDialog({ action, groups, pending, error, onClose, onSave }: Props) {
  const t = useT();
  const form = useId();
  const editing = action.kind === 'edit';
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState(editing ? action.name : '');
  const saved = editing ? groups.find((group) => group.name === action.name)?.color : undefined;
  const [color, setColor] = useState(saved);
  const trimmed = name.trim();
  const duplicate = groups.some((group) => group.name === trimmed && (!editing || group.name !== action.name));
  const disabled =
    pending ||
    !trimmed ||
    duplicate ||
    (editing && action.name === trimmed && folderColor(color) === folderColor(saved));
  const failure = error && <Alert className="mt-2">{error}</Alert>;

  if (action.kind === 'move' && !creating) {
    const { workflow } = action;
    const current = groupName(groups, workflow.id);
    return (
      <Dialog size="sm" open title={t('groups.moveTitle')} onClose={onClose}>
        <div className="mb-3 flex items-center gap-2 border-b border-w-line pb-3">
          <WorkflowIcon icon={workflow.icon} />
          <span className="truncate font-medium">{workflowTitle(workflow)}</span>
        </div>
        {[...groups, { name: '', color: undefined }].map(({ name: target, color }) => (
          <button
            key={target}
            type="button"
            className="w-side-row w-full"
            disabled={pending}
            aria-pressed={target === current}
            onClick={() => (target === current ? onClose() : onSave(action, target))}
          >
            {target ? (
              <Icons.Folder className="text-(--tone)" data-tone={folderColor(color)} fill="currentColor" />
            ) : (
              <Icons.Layers />
            )}
            <span className="min-w-0 flex-1 truncate text-left">{target || t('groups.none')}</span>
            {target === current && <Icons.Check className="text-w-green" />}
          </button>
        ))}
        <button type="button" className="w-side-row mt-2 w-full" disabled={pending} onClick={() => setCreating(true)}>
          <Icons.FolderPlus />
          {t('groups.create')}
        </button>
        {failure}
      </Dialog>
    );
  }

  return (
    <Dialog
      size="sm"
      open
      title={t(editing ? 'groups.edit' : 'groups.create')}
      onClose={onClose}
      footer={
        editing && (
          <Button variant="danger" className="mr-auto" disabled={pending} onClick={() => onSave(action, '')}>
            <Icons.Trash2 size={14} />
            {t('groups.delete')}
          </Button>
        )
      }
      confirm={{ form, label: t(editing ? 'action.save' : 'common.add'), disabled }}
    >
      <form
        id={form}
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled) return;
          onSave(editing ? action : { kind: 'create', workflow: action.workflow }, trimmed, color);
        }}
      >
        <Input
          label={t('groups.name')}
          autoFocus={creating}
          placeholder={t('groups.placeholder')}
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={duplicate ? t('groups.duplicate') : undefined}
          hint={
            editing
              ? t('groups.deleteHint')
              : action.workflow
                ? t('groups.moveHint', { name: workflowTitle(action.workflow) })
                : t('groups.help')
          }
        />
        <div className="mt-4">
          <IconColors color={folderColor(color)} onChange={setColor} />
        </div>
      </form>
      {failure}
    </Dialog>
  );
}
