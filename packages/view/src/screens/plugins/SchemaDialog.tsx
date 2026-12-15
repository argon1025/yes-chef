import type { PluginInfo, PluginNodeInfo, PluginSourceInfo } from '@yes-chef/core/api';
import { useT } from '../../i18n';
import { PluginIcon } from '../../plugins/PluginIcon';
import { Dialog } from '../../ui/Dialog';
import { ProfileTypeName } from './parts';
import { SchemaTable } from './SchemaTable';

/** One node or data source provided by the plugin. */
export type Part = { kind: 'node'; info: PluginNodeInfo } | { kind: 'source'; info: PluginSourceInfo };

/** The node or data source to be passed to `PluginIcon`. */
export const partIcon = (part: Part) => (part.kind === 'node' ? { node: part.info } : { source: part.info });

/**
 * Node or data source format. Description, name used in workflow, and under plugin profile type, the node shows input
 * and output, while the data source shows configuration and item formats in a table. The card opens this dialog box
 * instead of displaying the table.
 */
export function SchemaDialog({ plugin, part, onClose }: { plugin: PluginInfo; part: Part; onClose(): void }) {
  const t = useT();
  const { info } = part;
  const description = info.description;

  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      title={
        <span className="flex min-w-0 items-center gap-2">
          <PluginIcon plugin={plugin} {...partIcon(part)} size={20} tile />
          <span className="truncate">{info.title || info.name}</span>
        </span>
      }
    >
      <div className="flex flex-col gap-4">
        {description ? <p className="text-w-fg-2">{description}</p> : null}
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-w-sm">
          <dt className="text-w-fg-3">{t('screen.plugins.item.use')}</dt>
          <dd className="min-w-0">
            <code className="w-mono break-all">{info.use}</code>
          </dd>
          <dt className="text-w-fg-3">{t('screen.plugins.item.profile')}</dt>
          <dd className="min-w-0">
            <ProfileTypeName plugin={plugin} name={info.profile} />
          </dd>
        </dl>
        {part.kind === 'node' ? (
          <>
            <SchemaTable label="schema.input" schema={part.info.input} missing="schema.noInput" />
            {/* A node without an output schema produces no result, and referencing it is a validation error. */}
            <SchemaTable label="schema.output" schema={part.info.output} missing="screen.plugins.schema.noOutput" />
          </>
        ) : (
          <>
            <SchemaTable
              label="screen.plugins.schema.params"
              schema={part.info.params}
              missing="screen.plugins.schema.noParams"
            />
            <SchemaTable
              label="screen.plugins.schema.items"
              schema={part.info.output}
              missing="screen.plugins.schema.noItems"
            />
          </>
        )}
      </div>
    </Dialog>
  );
}
