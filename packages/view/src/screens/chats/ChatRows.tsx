import type { ChatEvent, PluginInfo, ProfileInfo } from '@yes-chef/core/api';
import { memo, useState, useMemo } from 'react';
import { usePlugins, useProfiles } from '../../api';
import { useT } from '../../i18n';
import { Link } from '../../router';
import { InstallCard, useInstallCatalog } from './InstallCard';
import { PluginIcon } from '../../plugins/PluginIcon';
import { ProfileDialog } from '../../plugins/ProfileDialog';
import { missingSecrets, profileTypeOf, requiredSecrets } from '../../plugins/model';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { Badge, Button, Icons, QueryStatus } from '../../ui';
import { workflowTitle } from '../../workflow';
import { TargetChips, type Targets } from './Targets';
import {
  ActionNote,
  AgentEventRow,
  EventCard,
  Note,
  UserRow,
  TimelineRows,
  type Reply,
} from '../../conversation/Timeline';
import type { Row } from '../../conversation';

type ChatEventOf<K extends ChatEvent['kind']> = Extract<ChatEvent, { kind: K }>;

function useIndex<T extends { id: string }>(items: readonly T[] | undefined) {
  return useMemo(() => items && new Map(items.map((item) => [item.id, item])), [items]);
}

interface Catalog {
  workflows: Targets['items'];
  plugins?: ReadonlyMap<string, PluginInfo>;
  profiles?: ReadonlyMap<string, ProfileInfo>;
}

export function ChatRows({
  rows,
  workflows,
  onReply,
}: {
  rows: Row<ChatEvent>[];
  workflows: Targets['items'];
  onReply?: Reply;
}) {
  const hasProfile = rows.some((row) => row.type === 'event' && row.event.kind === 'profile-saved');
  const profiles = useIndex(useProfiles(hasProfile).data);
  const required = rows.flatMap((row) =>
    row.type === 'event' && row.event.kind === 'plugins-required' ? row.event.plugins : [],
  );
  const pluginList = usePlugins(hasProfile || required.length > 0);
  const plugins = useIndex(pluginList.data);
  const catalog = useInstallCatalog(!!plugins && required.some((id) => !plugins.has(id)));
  return (
    <TimelineRows
      rows={rows}
      onReply={onReply}
      render={(event) => {
        if (event.kind !== 'plugins-required')
          return <ChatRow event={event} workflows={workflows} profiles={profiles} plugins={plugins} />;
        if (!plugins) return <QueryStatus layout="inline" query={pluginList} />;
        return <InstallCard event={event} plugins={plugins} catalog={catalog} />;
      }}
    />
  );
}

const ChatRow = memo(function ChatRow({
  event,
  workflows,
  plugins,
  profiles,
}: Catalog & { event: Exclude<ChatEvent, ChatEventOf<'plugins-required'>> }) {
  const t = useT();
  switch (event.kind) {
    case 'human':
      return <ActionNote at={event.at}>{t('screen.chat.interrupt')}</ActionNote>;
    case 'user':
      return (
        <UserRow event={event}>
          <TargetChips targets={event.workflows} items={workflows} />
        </UserRow>
      );
    case 'error':
      return (
        <Note at={event.at} tone="red" error={t(event.error)}>
          {t('screen.chat.error')}
        </Note>
      );
    case 'workflow-saved':
      return <WorkflowCard event={event} workflows={workflows} />;
    case 'profile-saved':
      return <ProfileCard event={event} profiles={profiles} plugins={plugins} />;
    default:
      return <AgentEventRow event={event} />;
  }
});

function WorkflowCard({ event, workflows }: Pick<Catalog, 'workflows'> & { event: ChatEventOf<'workflow-saved'> }) {
  const t = useT();
  const current = workflows?.get(event.workflow);
  const deleted = workflows !== undefined && current === undefined;
  // Workflows without defined configurations return IDs instead of names. thus, use the record's name.
  const name = current && current.error === undefined ? workflowTitle(current) : event.name;

  return (
    <EventCard
      event={event}
      title={t(event.created ? 'screen.chat.workflow.created' : 'screen.chat.workflow.updated')}
      icon={<WorkflowIcon icon={current?.icon} size={22} />}
    >
      <div className="mt-1 flex min-h-7 min-w-0 items-center gap-2">
        <span className="min-w-0 shrink truncate text-[14px] font-medium text-w-fg" title={event.workflow}>
          {name}
        </span>
        {deleted ? <Badge>{t('screen.chat.deleted')}</Badge> : null}
        {deleted ? (
          <Button className="ml-auto" disabled>
            {t('screen.chat.open')}
          </Button>
        ) : (
          <Link
            to={{ name: 'workflow', id: event.workflow }}
            className="w-btn ml-auto"
            aria-label={t('screen.chat.openLabel', { name })}
          >
            {t('screen.chat.open')}
          </Link>
        )}
      </div>
    </EventCard>
  );
}

// Check for missing secrets against the current plugin and profile, not against those at the time of saving.
function ProfileCard({
  event,
  profiles,
  plugins,
}: Omit<Catalog, 'workflows'> & { event: ChatEventOf<'profile-saved'> }) {
  const t = useT();
  const [editing, setEditing] = useState(false);

  const profile = profiles?.get(event.profile);
  const deleted = profiles !== undefined && profile === undefined;
  const plugin = plugins?.get(event.plugin);
  const type = plugin ? profileTypeOf(plugin, event.type) : null;
  const name = profile?.name ?? event.name;
  const missing = profile && type ? missingSecrets(type.schema, profile.secrets).length : 0;
  const required = type ? requiredSecrets(type.schema).length : 0;
  const about = [plugin?.name || event.plugin, type?.title || event.type].join(' · ');
  const canEdit = profile && plugin && type;
  function state() {
    if (deleted) return <Badge>{t('screen.chat.deleted')}</Badge>;
    if (plugins && !type) return <Badge>{t('screen.chat.profile.noPlugin')}</Badge>;
    if (!canEdit) return null;
    if (missing) return <Badge tone="amber">{t('screen.chat.profile.missing', { count: missing })}</Badge>;
    if (required) return <Badge tone="green">{t('screen.chat.profile.filled')}</Badge>;
  }
  const icon = missing ? <Icons.TriangleAlert size={12} /> : <PluginIcon plugin={plugin} size={12} />;
  const title = t(event.created ? 'screen.chat.profile.created' : 'screen.chat.profile.updated');
  return (
    <EventCard event={event} icon={icon} title={title} tone={missing ? 'amber' : undefined}>
      <div className="mt-1 flex min-h-7 min-w-0 items-center gap-2">
        <span className="min-w-0 shrink truncate text-[14px] font-medium text-w-fg" title={event.profile}>
          {name}
        </span>
        <span className="min-w-0 truncate text-w-fg-3">{about}</span>
        {state()}
        <Button
          variant={missing ? 'primary' : 'default'}
          className="ml-auto"
          disabled={!canEdit}
          aria-label={t(missing ? 'screen.chat.profile.enterLabel' : 'profile.editLabel', { name })}
          onClick={() => setEditing(true)}
        >
          {t(missing ? 'screen.chat.profile.enter' : 'action.edit')}
        </Button>
      </div>
      {editing && profile && plugin && type && (
        <ProfileDialog plugin={plugin} type={event.type} profile={profile} onClose={() => setEditing(false)} />
      )}
    </EventCard>
  );
}
