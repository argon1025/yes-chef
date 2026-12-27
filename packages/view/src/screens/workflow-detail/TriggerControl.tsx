import type { WorkflowDefinition, TriggerDefinition, WorkflowDetail } from '@yes-chef/core/api';
import { useMemo, useState } from 'react';
import { useCron } from '../../api';
import { useT } from '../../i18n';
import type { PluginIndex } from '../../plugins/model';
import { ListDialog } from './ListDialog';
import { ManualDialog } from './ManualDialog';
import { CronDialog } from './CronDialog';
import { Button, Icons, Menu } from '../../ui';
import { TriggerCard } from './TriggerCard';
import { triggerEntries, type TriggerEntry } from './triggers';
import './triggers.css';

interface Props {
  workflowId: string;
  definition?: WorkflowDefinition;
  plugins: PluginIndex;
  errors?: WorkflowDetail['errors'];
}

/** Keep an open form across graph redraws only while its trigger exists and still has the same kind. */
export function useWorkflowTriggers({ workflowId, definition, plugins, errors }: Props) {
  const t = useT();
  const entries = useMemo(() => (definition ? triggerEntries(definition, plugins, t) : []), [definition, plugins, t]);
  const disabled = !!errors?.length;
  const available = disabled ? [] : entries;
  const multipleCli = entries.filter(({ trigger }) => trigger.on === 'cli').length > 1;
  const cron = useCron(
    workflowId,
    available.some(({ trigger }) => trigger.on === 'cron'),
  );
  const [selected, setSelected] = useState<Pick<TriggerDefinition, 'id' | 'on'> | null>(null);
  const active = available.find(({ trigger }) => trigger.id === selected?.id && trigger.on === selected.on);
  if (selected && !active) setSelected(null);
  const close = () => setSelected(null);
  const byId = (id: string) => cron.data?.find((status) => status.trigger === id);
  const trigger = active?.trigger;
  const status = trigger && byId(trigger.id);
  let dialog = null;
  if (definition && trigger && active) {
    const props = { trigger, workflowId, onClose: close };
    if (trigger.on === 'manual')
      dialog = (
        <ManualDialog {...props} title={active.title} schema={definition.input} manualText={definition.ui.manualText} />
      );
    if (trigger.on === 'list')
      dialog = <ListDialog {...props} title={active.title} batch={definition.taskMode === 'batch'} />;
    if (trigger.on === 'cron' && status) dialog = <CronDialog {...props} name={active.label} status={status} />;
  }
  return {
    dialog,
    control: (
      <TriggerControl
        disabled={disabled}
        direct={available.filter(({ trigger }) => trigger.on === 'manual' || trigger.on === 'list')}
        open={setSelected}
      />
    ),
    renderTrigger(id: string) {
      const entry = entries.find((item) => item.id === id);
      return (
        entry && (
          <TriggerCard
            workflowId={workflowId}
            entry={entry}
            multipleCli={multipleCli}
            open={() => setSelected(entry.trigger)}
            disabled={disabled}
            status={byId(entry.trigger.id)}
            retry={cron.isError ? () => void cron.refetch() : undefined}
          />
        )
      );
    },
  };
}

function TriggerControl({
  direct,
  disabled,
  open,
}: {
  direct: TriggerEntry[];
  disabled: boolean;
  open(trigger: TriggerDefinition): void;
}) {
  const t = useT();
  const label = t('screen.detail.runNow');
  const icon = <Icons.Play size={13} aria-hidden="true" />;
  if (!direct.length)
    return (
      <Button disabled title={t(disabled ? 'screen.detail.trigger.invalid' : 'screen.detail.trigger.none')}>
        {label}
      </Button>
    );
  if (direct.length === 1) {
    const { trigger, title } = direct[0]!;
    return (
      <Button variant="primary" aria-haspopup="dialog" title={title} onClick={() => open(trigger)}>
        {icon}
        {label}
      </Button>
    );
  }
  return (
    <Menu
      label={label}
      labelIcon={icon}
      showChevron
      variant="primary"
      className="wd-entry-menu"
      items={direct.map(({ id, label, description, trigger }) => {
        const Icon = trigger.on === 'list' ? Icons.ListChecks : Icons.Keyboard;
        return {
          id,
          label,
          description,
          icon: <Icon aria-hidden="true" size={16} strokeWidth={1.8} />,
          onSelect: () => open(trigger),
        };
      })}
    />
  );
}
