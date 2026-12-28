import type { PluginInfo } from '@yes-chef/core/api';
import { useId, useState } from 'react';
import { useT } from '../../i18n';
import { profileTypeOf } from '../../plugins/model';
import { PluginIcon } from '../../plugins/PluginIcon';
import { Icons } from '../../ui';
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
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,258px),1fr))] gap-3">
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

/** Keep technical details in the dialog and the card's accessible name short. */
function PartCard({ plugin, part, onOpen }: { plugin: PluginInfo; part: Part; onOpen(): void }) {
  const id = useId();
  const t = useT();
  const { info } = part;
  const description = info.description;
  const unknown = info.profile && !profileTypeOf(plugin, info.profile) ? info.profile : undefined;
  const describedBy = [description && id + '-detail', unknown && id + '-warning'].filter(Boolean).join(' ');
  return (
    <button
      type="button"
      className="pg-part w-focus"
      aria-haspopup="dialog"
      aria-labelledby={`${id}-name`}
      aria-describedby={describedBy || undefined}
      onClick={onOpen}
    >
      <span className="flex w-full min-w-0 items-center gap-2.5">
        <PluginIcon plugin={plugin} {...partIcon(part)} size={32} tile />
        <span
          id={id + '-name'}
          className="min-w-0 flex-1 truncate text-w-md font-semibold"
          title={info.title || info.name}
        >
          {info.title || info.name}
        </span>
        <Icons.ChevronRight className="pg-part-arrow" size={15} />
      </span>
      {description && (
        <span id={id + '-detail'} className="line-clamp-2 wrap-anywhere break-keep text-w-fg-2">
          {description}
        </span>
      )}
      {unknown && (
        <span id={id + '-warning'} className="flex max-w-full items-center gap-1 text-w-sm wrap-anywhere text-w-amber">
          <Icons.TriangleAlert size={13} className="shrink-0" />
          {t('screen.plugins.item.unknownProfile', { name: unknown })}
        </span>
      )}
    </button>
  );
}
