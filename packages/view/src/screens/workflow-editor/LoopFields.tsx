import { WorkflowGraph, type ReviewNode, type SessionPolicy } from '@yes-chef/workflow';
import { useT } from '../../i18n';
import { nodeName, setLoop } from '../../workflow';
import { Choice, type PanelProps } from './fields';

type Props = Pick<PanelProps, 'definition' | 'onChange' | 'agents'> & { node: ReviewNode };
export function LoopFields({ definition, node, onChange, agents }: Props) {
  const t = useT();
  const graph = new WorkflowGraph(definition);
  const starts = graph.repeatTargets(node.id);
  const edge = graph.outgoing(node.id).find((e) => e.repeat);
  if (!edge && !starts.length) return <p className="w-hint">{t('review.blocked')}</p>;
  const options = starts.map((id) => ({ id, label: nodeName(graph.nodes.get(id)!) }));
  const participants = definition.nodes.flatMap((item) =>
    item.type === 'agent' && graph.loops.at(item.id)?.edge.from === node.id ? [item] : [],
  );
  const canCompact = participants.every((item) => agents.data?.find((a) => a.id === item.agent)?.supports.compact);
  const policy = edge?.repeat?.session ?? 'new';
  function change(start?: string, session: SessionPolicy = 'new') {
    onChange((d) => setLoop(d, node.id, start, session));
  }
  return (
    <fieldset className="grid min-w-0 gap-3 rounded-w border border-w-line p-3">
      <legend className="w-label px-1">{t('repeat.label')}</legend>
      <Choice
        label={t('review.loopStart')}
        options={options}
        value={edge?.to}
        placeholder={t('review.start')}
        hint={t('review.loopHint')}
        onChange={(start) => change(start)}
      />
      {edge && participants.length > 0 && (
        <Choice
          label={t('review.session')}
          value={policy}
          options={(['new', 'continue', 'compact'] as const).flatMap((session) =>
            session === 'compact' && !canCompact && session !== policy
              ? []
              : [{ id: session, label: t(`review.session.${session}`) }],
          )}
          onChange={(value) => change(edge.to, value as SessionPolicy)}
          hint={t(`repeat.hint.${policy}`)}
        />
      )}
      <p className="w-hint">{t('review.exit')}</p>
    </fieldset>
  );
}
