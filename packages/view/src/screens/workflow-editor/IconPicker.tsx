import { DEFAULT_WORKFLOW_ICON } from '@yes-chef/workflow';
import type { WorkflowUi } from '@yes-chef/core/api';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { WorkflowIcon, IconColors, resolveWorkflowIcon, WORKFLOW_ICONS } from '../../workflow/WorkflowIcon';
import { Button, Icons } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import './icon-picker.css';

interface Props {
  icon: WorkflowUi['icon'];
  onChange(icon: WorkflowUi['icon']): void;
}

/** Preview only changes within the dialog box. When applied, it updates the currently edited definition. */
export function IconPicker({ icon, onChange }: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const symbols = WORKFLOW_ICONS.filter(({ name }) =>
    [name.replaceAll('-', ' '), name, t(`workflowIcon.symbol.${name}`)].some((value) =>
      value.toLowerCase().includes(term),
    ),
  );
  const [draft, setDraft] = useState(icon);
  const { name, color } = resolveWorkflowIcon(draft);
  const field = useId();
  return (
    <>
      <button
        type="button"
        className="wi-trigger"
        aria-haspopup="dialog"
        title={t('workflowIcon.change')}
        aria-label={t('workflowIcon.change')}
        onClick={() => {
          setSearch('');
          setDraft(icon);
          setOpen(true);
        }}
      >
        <WorkflowIcon icon={icon} size={27} />
        <Icons.ChevronDown size={12} />
      </button>
      <Dialog
        open={open}
        size="sm"
        onClose={() => setOpen(false)}
        title={
          <span className="flex items-center gap-2.5">
            <WorkflowIcon icon={draft} size={28} />
            {t('workflowIcon.title')}
          </span>
        }
        footer={
          <Button variant="quiet" className="mr-auto" onClick={() => setDraft(DEFAULT_WORKFLOW_ICON)}>
            {t('workflowIcon.reset')}
          </Button>
        }
        confirm={{
          label: t('action.apply'),
          onClick: () => {
            onChange(draft);
            setOpen(false);
          },
        }}
      >
        <IconColors color={color} onChange={(value) => setDraft({ name, color: value })} />
        <fieldset className="mt-4">
          <legend className="w-label">{t('workflowIcon.symbol')}</legend>
          <div className="relative mt-2">
            <Icons.Search
              size={14}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-w-fg-3"
            />
            <input
              type="search"
              className="w-input pl-8"
              aria-label={t('workflowIcon.search')}
              placeholder={t('workflowIcon.search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {!symbols.length && (
            <p role="status" className="pt-4 text-center text-w-fg-3">
              {t('workflowIcon.empty')}
            </p>
          )}
          <div className="w-icon-options" data-tone={color}>
            {symbols.map(({ name: value, Icon }) => {
              const label = t(`workflowIcon.symbol.${value}`);
              return (
                <label key={value} title={label}>
                  <input
                    className="sr-only"
                    type="radio"
                    name={field + '-symbol'}
                    checked={name === value}
                    aria-label={label}
                    onChange={() => setDraft({ name: value, color })}
                  />
                  <Icon size={19} />
                </label>
              );
            })}
          </div>
        </fieldset>
      </Dialog>
    </>
  );
}
