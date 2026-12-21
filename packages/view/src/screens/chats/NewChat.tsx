import type { ChatMessageRequest, AgentInfo } from '@yes-chef/core/api';
import { useId, useState, useRef } from 'react';
import { useAgents, useCreateChat } from '../../api';
import { errorText, useT } from '../../i18n';
import { navigate } from '../../router';
import { Button, Icons } from '../../ui';
import { renderMarkdownPreview } from '../../ui/MarkdownText';
import { AgentSelect, ChatComposer } from './ChatComposer';
import { useTargets } from './Targets';
import { agentStatus, isUsable } from '../../forms';

export function NewChat() {
  const t = useT();
  const agents = useAgents();
  const suggest = useRef<(example: string) => void>(null);
  const workflows = useTargets();
  const create = useCreateChat();
  const [options, setPicked] = useState({ agent: '', model: '', permission: '' });
  const agent = agents.data?.find((item) => item.id === options.agent);
  const ready = agent && isUsable(agent) && agent.models.some((model) => model.id === options.model);
  function send(message: ChatMessageRequest, onSent: () => void) {
    if (!ready) return;
    const { agent, model, permission } = options;
    const request = { ...message, agent, model, permission: permission || undefined };
    create.mutate(request, {
      onSuccess: (chat) => {
        onSent();
        navigate({ name: 'chat', id: chat.id });
      },
    });
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="w-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="ch-column flex min-h-full flex-col justify-center px-5 pt-4 pb-5">
          <Guide onPick={(text) => suggest.current?.(text)} disabled={create.isPending} />
        </div>
      </div>
      <div className="ch-column flex shrink-0 flex-col gap-2.5 px-5 pb-3.5">
        {agents.isError ? (
          <p role="alert" className="w-inline-error">
            {t('screen.chat.agentsFailed', { error: errorText(t, agents.error) })}
          </p>
        ) : agents.data && !agents.data.some(isUsable) ? (
          <NoAgent agents={agents.data} />
        ) : null}
        <ChatComposer
          renderPreview={renderMarkdownPreview}
          workflows={workflows}
          suggest={suggest}
          agentField={
            <AgentSelect
              agents={agents.data ?? []}
              value={options.agent}
              onChange={(next) => setPicked({ agent: next.id, model: '', permission: '' })}
            />
          }
          agent={agent}
          selection={options}
          onChange={(patch) => setPicked({ ...options, ...patch })}
          onSend={send}
          sending={create.isPending}
          error={create.error}
          disabled={!ready}
          end={
            <Button variant="quiet" disabled={agents.isFetching} onClick={() => void agents.refetch()}>
              {t('agent.refresh')}
            </Button>
          }
        />
      </div>
    </div>
  );
}

function NoAgent({ agents }: { agents: readonly AgentInfo[] }) {
  const t = useT();
  return (
    <div role="alert" className="w-inline-error">
      <p>{t('screen.chat.noAgent')}</p>
      {agents.length > 0 ? (
        <ul className="mt-1 list-disc pl-5">
          {agents.map((agent) => (
            <li key={agent.id}>{t('screen.chat.agentError', { name: agent.name, error: agentStatus(t, agent) })}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const GUIDE = [
  ['workflow', Icons.Workflow],
  ['profile', Icons.Puzzle],
  ['history', Icons.History],
] as const;

function Guide({ onPick, disabled }: { onPick(text: string): void; disabled: boolean }) {
  const t = useT();
  const titleId = useId();
  return (
    <section className="ch-guide" aria-labelledby={titleId}>
      <span className="ch-guide-icon" aria-hidden="true">
        <Icons.Bot size={25} />
      </span>
      <h2
        id={titleId}
        className="text-[length:clamp(19px,1.7vw,24px)] leading-[1.4] font-[650] tracking-[-0.04em] text-balance"
      >
        {t('screen.chat.guide.title')}
      </h2>
      <ul className="mt-1 w-full max-w-[526px] divide-y divide-w-line text-left">
        {GUIDE.map(([name, Icon]) => {
          const title = t(`screen.chat.guide.${name}`);
          return (
            <li key={name}>
              <button
                type="button"
                className="ch-guide-item"
                title={t('screen.chat.guide.insert')}
                disabled={disabled}
                aria-label={t('screen.chat.guide.insertFor', { name: title })}
                aria-describedby={titleId + '-' + name}
                onClick={() => onPick(t(`screen.chat.guide.${name}Example`))}
              >
                <Icon size={17} />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="font-semibold">{title}</span>
                  <span id={titleId + '-' + name} className="text-[12.5px] leading-[1.6] text-w-fg-3">
                    {t(`screen.chat.guide.${name}Body`)}
                  </span>
                </span>
                <Icons.ArrowDownRight size={16} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
