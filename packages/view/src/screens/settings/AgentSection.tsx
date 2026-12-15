import { agentStatus } from '../../forms';
import { useAgents } from '../../api';
import { useT } from '../../i18n';
import { Button, QueryStatus, Icons } from '../../ui';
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
          <div key={agent.id} className="flex items-center justify-between gap-3">
            <span>{agent.name}</span>
            <span className="w-hint">{agentStatus(t, agent)}</span>
          </div>
        ))
      ) : (
        <p className="w-hint">{t('agent.none')}</p>
      )}
      <Button variant="quiet" disabled={agents.isFetching} onClick={() => void agents.refetch()}>
        {t('agent.refresh')}
      </Button>
    </Section>
  );
}
