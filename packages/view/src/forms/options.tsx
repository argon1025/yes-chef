import type { AgentInfo, Option } from '@yes-chef/core/api';
import { useT, type Translate } from '../i18n';
import { Button, Icons } from '../ui';

export type AgentOption = 'model' | 'effort' | 'permission';

export function isUsable(agent: AgentInfo) {
  return agent.status === 'available' && agent.models.length > 0;
}

export function AgentRefresh({ query }: { query: { isFetching: boolean; refetch(): unknown } }) {
  const t = useT();
  return (
    <Button variant="quiet" className="self-start" disabled={query.isFetching} onClick={() => void query.refetch()}>
      <Icons.RefreshCw size={13} className={query.isFetching ? 'motion-safe:animate-spin' : undefined} />
      {t('agent.refresh')}
    </Button>
  );
}

export function agentStatus(t: Translate, agent: AgentInfo) {
  if (agent.status === 'error') return agent.error ? t(agent.error) : t('agent.status.error');
  if (agent.status === 'available') return t('agent.status.available', { count: agent.models.length });
  return t(`agent.status.${agent.status}`);
}

export function agentOption(t: Translate, agent: AgentInfo | undefined, key: AgentOption, model: string) {
  if (key === 'effort') {
    const levels = agent?.models.find((item) => item.id === model)?.efforts ?? [];
    return {
      label: t('agent.effort'),
      placeholder: t('agent.effort.default'),
      required: false,
      options: levels.map((id) => ({ id, label: id === 'xhigh' ? 'XHigh' : id.charAt(0).toUpperCase() + id.slice(1) })),
    };
  }
  return {
    label: t(`agent.${key}`),
    placeholder: t(key === 'model' ? 'agent.model.select' : 'agent.permission.default'),
    required: key === 'model',
    options: (key === 'model' ? agent?.models : agent?.permissionModes) ?? [],
  };
}

export interface OptionsProps {
  options: readonly (Option & { disabled?: boolean })[];
  required?: boolean;
  value?: string;
  placeholder?: string;
}

// Even if model, permission, or agent items are missing from the list, the ID is retained until the user selects
// another item.
export function Options({ options, value, placeholder, required }: OptionsProps) {
  const t = useT();
  const missing = value && !options.some((item) => item.id === value);
  return (
    <>
      {placeholder !== undefined ? (
        <option value="" disabled={required}>
          {placeholder}
        </option>
      ) : (
        !value && <option value="" hidden disabled />
      )}
      {options.map(({ id, label, disabled }) => (
        <option key={id} value={id} disabled={disabled}>
          {label}
        </option>
      ))}
      {missing && (
        <option value={value} disabled>
          {t('agent.unknownOption', { id: value })}
        </option>
      )}
    </>
  );
}
