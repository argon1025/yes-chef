import type { PluginIndex } from '../../plugins/model';
import { NodeIcon, ReferenceLabel } from '../../graph/NodeIcon';
import { useT } from '../../i18n';
import { partsText } from '../../workflow';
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
      renderName={(item) => <ReferenceLabel className="text-w-blue" part={item.reference} />}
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
          reference: option.reference,
          name: option.label,
          description: option.detail,
          // Omit the field list for whole objects so property searches select the matching field first.
          searchText: [
            partsText([option.reference]),
            id === '$' ? option.ref : '',
            option.ref === id && options.length > 1 ? '' : option.detail,
          ].join(' '),
        })),
      }))}
    />
  );
}
