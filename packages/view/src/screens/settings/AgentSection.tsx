import { AgentRefresh, agentStatus, isUsable } from '../../forms';
import { useAgents } from '../../api';
import { useT } from '../../i18n';
import { QueryStatus, Icons } from '../../ui';
import { Section } from './parts';

export function AgentSection() {
  const t = useT();
  const agents = useAgents();
  return (
    <Section icon={<Icons.Bot />} title={t('screen.settings.agents')}>
      {!agents.isSuccess ? (
        <QueryStatus query={agents} layout="inline" />
      ) : agents.data.length ? (
        agents.data.map((agent) => (
          <div key={agent.id} className="w-full">
            <div className="flex items-center justify-between gap-3">
              <span>{agent.name}</span>
              {/* The full error goes below, so keep the status short here. */}
              <span className="w-hint">
                {agent.status === 'error' ? t('agent.status.error') : agentStatus(t, agent)}
              </span>
            </div>
            {agent.error && (
              <p className="w-hint mt-1 break-words whitespace-pre-wrap select-text">{agent.error.message}</p>
            )}
          </div>
        ))
      ) : (
        <p className="w-hint">{t('agent.none')}</p>
      )}
      {agents.isSuccess && (!agents.data.length || !agents.data.every(isUsable)) && (
        <div className="self-end">
          <AgentRefresh query={agents} />
        </div>
      )}
    </Section>
  );
}
