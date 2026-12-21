import type { PluginIndex } from '../../plugins/model';
import type { TriggerDefinition, WorkflowDefinition } from '@yes-chef/core/api';
import { useId, useState, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { PluginIcon } from '../../plugins/PluginIcon';
import { Badge, Button, CopyButton, usePopup, cx, Icons } from '../../ui';
import { ListDialog } from './ListDialog';
import { ManualDialog } from './ManualDialog';
import { cliCommand, invocation, splitTriggers, triggerSource } from './triggers';

interface TriggerControlProps {
  plugins: PluginIndex;
  workflowId: string;
  definition: WorkflowDefinition;
}

export function TriggerControl({ workflowId, definition, plugins }: TriggerControlProps) {
  const t = useT();
  const popup = usePopup('dialog');
  const [selected, setSelected] = useState<{ id: string; mode: ReturnType<typeof invocation> } | null>(null);
  const reasonId = useId();
  const { invocable, info } = splitTriggers(definition.triggers);
  const direct = invocable.length === 1 && info.length === 0 ? invocable[0]! : null;

  // When the definition is updated, only triggers with the same invocation method are chained together
  const active = invocable.find((item) => item.id === selected?.id && invocation(item) === selected.mode);
  if (selected && !active) setSelected(null);

  if (definition.triggers.length === 0) {
    return (
      <>
        <span id={reasonId} className="text-w-sm text-w-fg-3">
          {t('screen.detail.trigger.none')}
        </span>
        <Button disabled aria-describedby={reasonId}>
          {t('screen.detail.trigger')}
        </Button>
      </>
    );
  }

  const choose = (trigger: TriggerDefinition) => {
    popup.close();
    setSelected({ id: trigger.id, mode: invocation(trigger) });
  };
  function label(trigger: TriggerDefinition, className?: string) {
    const part = triggerSource(trigger, plugins);
    const name = trigger.name?.trim() || part?.source.title;
    return name ? (
      <>
        {' '}
        {part && <PluginIcon plugin={part.plugin} source={part.source} size={14} />}
        <span className={cx('truncate', className)}>{name}</span>
      </>
    ) : null;
  }
  const action = direct ? { 'aria-haspopup': 'dialog' as const, onClick: () => choose(direct) } : popup.trigger;
  return (
    <>
      <div
        ref={popup.root}
        className="relative"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) popup.close(false);
        }}
      >
        <Button {...action} variant={invocable.length > 0 ? 'primary' : 'default'}>
          {invocable.length > 0 && <Icons.Play size={13} />}
          {direct
            ? t(invocation(direct) === 'list' ? 'triggerType.list' : 'triggerOn.manual')
            : t('screen.detail.trigger')}
          {direct ? null : <Icons.ChevronDown size={14} className="-mr-1" />}
        </Button>
        {popup.open ? (
          <div
            {...popup.panel}
            aria-label={t('screen.detail.trigger')}
            tabIndex={-1}
            className="w-menu absolute top-full right-0 z-50 mt-1.5 w-80 outline-none"
          >
            {invocable.length === 0 ? (
              <p className="px-2 py-1.5 text-w-sm text-w-fg-2">{t('screen.detail.trigger.noneHere')}</p>
            ) : null}
            <ul className="flex flex-col">
              {invocable.map((trigger) => (
                <li key={trigger.id}>
                  <button type="button" className="w-menu-item" onClick={() => choose(trigger)}>
                    <Badge>{t(`triggerType.${invocation(trigger)!}`)}</Badge>
                    {label(trigger)}
                  </button>
                </li>
              ))}
              {info.map((trigger) => (
                <InfoRow key={trigger.id} trigger={trigger} workflowId={workflowId}>
                  {label(trigger, 'text-w-fg-2')}
                </InfoRow>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      {active &&
        (invocation(active) === 'manual' ? (
          <ManualDialog
            workflowId={workflowId}
            trigger={active}
            schema={definition.input}
            onClose={() => setSelected(null)}
          />
        ) : (
          <ListDialog
            key={active.id}
            batch={definition.taskMode === 'batch'}
            plugins={plugins}
            workflowId={workflowId}
            trigger={active}
            onClose={() => setSelected(null)}
          />
        ))}
    </>
  );
}

function InfoRow({
  trigger,
  workflowId,
  children,
}: {
  trigger: TriggerDefinition;
  workflowId: string;
  children: ReactNode;
}) {
  const t = useT();
  const code = trigger.on === 'cron' ? (trigger.cron ?? '') : cliCommand(workflowId);

  return (
    <li className="flex flex-col gap-1 border-t border-w-line px-2 py-2 first:border-t-0">
      <span className="flex min-w-0 items-center gap-2">
        <Badge>{t(`triggerType.${trigger.on}`)}</Badge>
        {children}
      </span>
      <p className="w-hint">
        {t(trigger.on === 'cron' ? 'screen.detail.trigger.cronHint' : 'screen.detail.trigger.cliHint')}
      </p>
      <span className="flex items-center gap-2">
        <code className="w-mono min-w-0 flex-1 truncate rounded-w-sm bg-w-sunken px-2 py-1">{code}</code>
        <CopyButton text={code} label={trigger.on === 'cron' ? t('screen.detail.trigger.copyCron') : undefined} />
      </span>
    </li>
  );
}
