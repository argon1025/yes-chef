import type { PluginIndex } from '../plugins/model';
import type { NodeChoice } from '../workflow';
import { useMemo } from 'react';
import { useT } from '../i18n';
import { Picker, type PickerOptions } from '../ui/Picker';
import { nodeChoices, type ChoiceItem } from './choices';
import { NodeIcon } from './NodeIcon';

interface Props extends PickerOptions {
  plugins: PluginIndex;
  onPick(choice: NodeChoice): void;
  connect?: { targets: ChoiceItem[]; onPick(id: string): void };
}
export function NodePicker({ plugins, onPick, connect, ...popup }: Props) {
  const t = useT();
  const groups = useMemo(() => {
    const options = nodeChoices(plugins.list, t);
    if (connect?.targets.length)
      options.splice(1, 0, { key: 'connect', label: t('graph.picker.connect'), items: connect.targets });
    return options;
  }, [plugins, connect, t]);
  return (
    <Picker
      {...popup}
      title={t('graph.addNode')}
      search={t('graph.picker.search')}
      placeholder={t('graph.picker.placeholder')}
      list={t('graph.picker.list')}
      empty={t('graph.picker.empty')}
      groups={groups}
      icon={(item) => <NodeIcon node={item.choice} plugins={plugins} size={26} />}
      onPick={({ connectTo, choice }) => (connectTo === undefined ? onPick(choice) : connect?.onPick(connectTo))}
    />
  );
}
