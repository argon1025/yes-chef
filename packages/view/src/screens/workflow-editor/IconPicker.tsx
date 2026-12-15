import type { WorkflowUi } from '@yes-chef/core/api';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { WorkflowIcon, resolveWorkflowIcon, WORKFLOW_COLORS, WORKFLOW_ICONS } from '../../workflow/WorkflowIcon';
import { Button, Icons } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import './icon-picker.css';

interface Props {
  icon?: WorkflowUi['icon'];
  onChange(icon: WorkflowUi['icon']): void;
}

/** Preview only changes within the dialog box. When applied, it updates the currently edited definition. */
export function IconPicker({ icon, onChange }: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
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
          <Button variant="quiet" className="mr-auto" onClick={() => setDraft(undefined)}>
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
        <fieldset>
          <legend className="w-label">{t('workflowIcon.color')}</legend>
          <div className="wi-options wi-colors">
            {WORKFLOW_COLORS.map((value) => {
              const label = t(`workflowIcon.color.${value}`);
              return (
                <label key={value} title={label} data-tone={value} className="wi-color">
                  <input
                    className="sr-only"
                    type="radio"
                    name={field + '-color'}
                    checked={color === value}
                    aria-label={label}
                    onChange={() => setDraft({ name, color: value })}
                  />
                  <span>{color === value && <Icons.Check size={14} strokeWidth={2.7} />}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <fieldset className="mt-4">
          <legend className="w-label">{t('workflowIcon.symbol')}</legend>
          <div className="wi-options" data-tone={color}>
            {WORKFLOW_ICONS.map(({ name: value, Icon }) => {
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
