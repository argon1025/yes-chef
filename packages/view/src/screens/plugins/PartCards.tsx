import type { PluginInfo } from '@yes-chef/core/api';
import { useId, useState } from 'react';
import { PluginIcon } from '../../plugins/PluginIcon';
import { Badge } from '../../ui';
import './cards.css';
import { ProfileTypeName } from './parts';
import { partIcon, SchemaDialog, type Part } from './SchemaDialog';

// The format table is generated only when the user opens a card.
export function PartCards({ plugin, kind }: { plugin: PluginInfo; kind: Part['kind'] }) {
  // Even if the plugin is reloaded, if the same name is used, the conversation box remains unchanged.
  const [open, setOpen] = useState<string | null>(null);
  const parts: Part[] =
    kind === 'node'
      ? plugin.nodes.map((info) => ({ kind: 'node', info }))
      : plugin.sources.map((info) => ({ kind: 'source', info }));
  const opened = parts.find((part) => part.info.name === open);

  return (
    <>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2">
        {parts.map((part) => (
          <li key={part.info.name} className="flex">
            <PartCard plugin={plugin} part={part} onOpen={() => setOpen(part.info.name)} />
          </li>
        ))}
      </ul>
      {opened ? <SchemaDialog plugin={plugin} part={opened} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

/**
 * One card: icon box with plugin profile type, name, name to be used in the workflow, description (two lines).
 * The entire card is a button, and the button's name reads only the node or data source name. The rest is read
 * from the description.
 */
function PartCard({ plugin, part, onOpen }: { plugin: PluginInfo; part: Part; onOpen(): void }) {
  const id = useId();
  const { info } = part;
  const description = info.description;
  const profile = info.profile !== undefined;
  const describedBy = [`${id}-use`, description && `${id}-detail`, profile && `${id}-profile`]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      className="pg-card w-focus gap-2.5 rounded-w-md p-3.5 text-left transition-colors hover:bg-w-raised-2"
      aria-haspopup="dialog"
      aria-labelledby={`${id}-name`}
      aria-describedby={describedBy}
      onClick={onOpen}
    >
      <span className="flex w-full items-start justify-between gap-2">
        <PluginIcon plugin={plugin} {...partIcon(part)} size={32} tile />
        {profile ? (
          <span id={`${id}-profile`} className="flex min-w-0 justify-end">
            <Badge className="max-w-full">
              <span className="truncate">
                <ProfileTypeName plugin={plugin} name={info.profile} />
              </span>
            </Badge>
          </span>
        ) : null}
      </span>
      <span className="flex w-full min-w-0 flex-col gap-0.5">
        <span id={`${id}-name`} className="truncate text-w-md font-medium">
          {info.title || info.name}
        </span>
        <span id={`${id}-use`} className="w-mono truncate text-w-sm text-w-fg-3">
          {info.use}
        </span>
      </span>
      {description ? (
        <span id={`${id}-detail`} className="line-clamp-2 break-words text-w-fg-3">
          {description}
        </span>
      ) : null}
    </button>
  );
}
