import type { ChatMessageRequest, AgentInfo } from '@yes-chef/core/api';
import { useId, useState, useRef } from 'react';
import { useAgents, useCreateChat } from '../../api';
import { useT } from '../../i18n';
import { isRecord } from '../../json';
import { navigate } from '../../router';
import { Icons } from '../../ui';
import { renderMarkdownPreview } from '../../ui/MarkdownText';
import { AgentSelect, ChatComposer } from './ChatComposer';
import { useTargets } from './Targets';
import { AgentRefresh, isUsable } from '../../forms';

const LAST_MODEL = 'yes-chef.assistant.last-model';

function lastSelection() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(LAST_MODEL) ?? 'null');
    if (isRecord(saved) && typeof saved.agent === 'string' && typeof saved.model === 'string') {
      return { agent: saved.agent, model: saved.model, permission: '' };
    }
  } catch {
    // A malformed or unavailable browser cache should not block a new chat.
  }
}

function initialSelection(agent?: AgentInfo) {
  const model = agent?.models.find((item) => item.default) ?? agent?.models[0];
  return { agent: agent?.id ?? '', model: model?.id ?? '', permission: '' };
}

export function NewChat() {
  const t = useT();
  const agents = useAgents();
  const suggest = useRef<(example: string) => void>(null);
  const workflows = useTargets();
  const create = useCreateChat();
  const [picked, setPicked] = useState(lastSelection);
  const available = agents.data?.filter(isUsable) ?? [];
  const unavailable = !agents.isPending && !available.length;
  const agent =
    available.find((item) => item.id === picked?.agent) ??
    available.find((item) => item.id === 'claude' || item.id === 'codex');
  const options =
    picked && agent?.id === picked.agent && agent.models.some((model) => model.id === picked.model)
      ? picked
      : initialSelection(agent);
  const ready = !!options.model;
  function choose(next: typeof options) {
    setPicked(next);
    if (!next.model || (next.agent === options.agent && next.model === options.model)) return;
    try {
      localStorage.setItem(LAST_MODEL, JSON.stringify({ agent: next.agent, model: next.model }));
    } catch {
      // Keep the selection in this conversation when storage is disabled.
    }
  }

  function send(message: ChatMessageRequest & { files: readonly File[] }, onSent: () => void) {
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
          <Guide onPick={(text) => suggest.current?.(text)} disabled={create.isPending || unavailable} />
        </div>
      </div>
      <div className="ch-column flex shrink-0 flex-col gap-2.5 px-5 pb-3.5">
        <ChatComposer
          renderPreview={renderMarkdownPreview}
          workflows={workflows}
          suggest={suggest}
          agentField={
            unavailable ? (
              <AgentRefresh query={agents} />
            ) : (
              <AgentSelect
                agents={agents.data ?? []}
                value={options.agent}
                onChange={(next) => choose(initialSelection(next))}
              />
            )
          }
          agent={agent}
          selection={options}
          onChange={(patch) => choose({ ...options, ...patch })}
          onSend={send}
          sending={create.isPending}
          error={create.error}
          unavailableMessage={unavailable ? t(agents.isError ? 'agent.queryFailed' : 'screen.chat.noAgent') : undefined}
        />
      </div>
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
        <Icons.Sparkles size={25} />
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
