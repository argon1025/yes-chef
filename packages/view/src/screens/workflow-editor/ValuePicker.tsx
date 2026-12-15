import type { PluginIndex } from '../../plugins/model';
import { NodeIcon } from '../../graph/NodeIcon';
import { useT } from '../../i18n';
import { Icons } from '../../ui';
import { Picker, type PickerOptions } from '../../ui/Picker';
import type { RefSource } from './refs';

interface Props extends PickerOptions {
  plugins: PluginIndex;
  sources: readonly RefSource[];
  onPick(ref: string): void;
}

export function ValuePicker({ sources, plugins, onPick, ...popup }: Props) {
  const t = useT();
  return (
    <Picker
      {...popup}
      title={t('screen.editor.value.insert')}
      search={t('screen.editor.value.search')}
      placeholder={t('screen.editor.value.searchPlaceholder')}
      list={t('screen.editor.value.list')}
      empty={t('screen.editor.value.noMatch')}
      hint={t('screen.editor.value.runtime')}
      optionClass="vf-picker-option"
      onPick={(item) => onPick(item.key)}
      groups={sources.map(({ id, node, label, nearest, options }) => ({
        key: id,
        label,
        heading: (
          <div className="flex items-center gap-1.5">
            {id === '$' ? (
              <Icons.Braces size={16} aria-hidden="true" />
            ) : (
              <NodeIcon node={node} plugins={plugins} size={16} />
            )}
            <span className="min-w-0 truncate" title={label}>
              {label}
            </span>
            {node && (
              <span className="vf-picker-tag">
                {t(nearest ? 'screen.editor.value.nearest' : 'screen.editor.value.earlier')}
              </span>
            )}
          </div>
        ),
        items: options.map((option) => ({
          key: option.ref,
          name: option.label,
          description: option.detail,
          // When searching by property name, the "All" option in the preview does not select the property name by
          // default.
          searchText:
            id === '$' ? `${option.ref} ${option.detail}` : option.ref === id && options.length > 1 ? '' : undefined,
        })),
      }))}
    />
  );
}
