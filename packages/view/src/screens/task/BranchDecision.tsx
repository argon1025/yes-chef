import type { SwitchNode, WorkflowDefinition } from '@yes-chef/core/api';
import { EMPTY_OPS } from '@yes-chef/workflow';
import type { EventOf } from '../../conversation';
import { useT } from '../../i18n';
import { Icons } from '../../ui';
import { referencePart } from '../../workflow';
import { StepValue, Value } from './StepValue';
import type { Step } from './steps';

interface Props {
  event: EventOf<'switch'>;
  definition?: WorkflowDefinition;
  node?: SwitchNode;
  next?: Step;
  onSelect(key: string): void;
}

/** Explain the recorded choice using the pinned graph. Never re-evaluate conditions in the view. */
export function BranchDecision({ event, definition, node, next, onSelect }: Props) {
  const t = useT();
  const source = definition && node && referencePart(definition, node.left, t);
  const origin = source?.origin === 'compose' ? [source.source, t('compose.result')].join(' · ') : source?.label;
  const routes =
    node?.cases.map(({ id, op, value }) => ({
      id,
      label: [t(`condition.${op ?? 'eq'}`), JSON.stringify(value)].join(' ').trim(),
    })) ?? [];
  if (node || event.branch === 'default') routes.push({ id: 'default', label: t('switch.default') });
  else routes.push({ id: event.branch, label: t('task.conditionUnavailable') });
  const chosen = routes.findIndex((r) => r.id === event.branch);
  const edges = new Map(definition?.edges.filter((e) => e.from === node?.id).map((e) => [e.when, e.to]));
  const targets = new Map(definition?.nodes.map((n) => [n.id, n.name]));
  return (
    <StepValue kind="input" title={t('task.conditions')} icon={Icons.ListFilter} note={origin} copy={event.left}>
      {event.left && typeof event.left === 'object' ? (
        <Value value={event.left} />
      ) : (
        <pre className="td-route-value">
          {event.left === undefined ? t('task.missingField') : JSON.stringify(event.left, null, 2)}
        </pre>
      )}
      <h4 className="td-route-heading">
        <Icons.Split size={15} />
        {t('task.branch')}
      </h4>
      <ol className="td-routes">
        {routes.map(({ id, label }, index) => {
          const destination = edges.get(id);
          const selected = index === chosen;
          const reached = selected && next && (!destination || destination === next.node) ? next : undefined;
          const name = reached?.name || (destination && targets.get(destination));
          const roundLabel = reached?.round ? t('results.round', { number: reached.round }) : null;
          const target = [name, roundLabel].filter(Boolean).join(' · ');
          const op = node?.cases[index]?.op;
          const skipped = index > chosen || (event.left === undefined && !(op && EMPTY_OPS.includes(op)));
          const Icon = selected ? Icons.CheckCircle2 : skipped ? Icons.Minus : Icons.X;
          return (
            <li key={id} data-selected={selected || undefined}>
              <Icon size={15} aria-label={t(selected ? 'task.branch' : skipped ? 'task.notChecked' : 'task.noMatch')} />
              <span>{label}</span>
              {target && (
                <>
                  <Icons.ArrowRight size={14} aria-label={t('task.nextNode')} />
                  {reached ? (
                    <button
                      type="button"
                      onClick={() => onSelect(reached.key)}
                      aria-label={t('task.openStep', { name: target })}
                    >
                      {target}
                      <Icons.ChevronRight size={14} />
                    </button>
                  ) : (
                    <span>{target}</span>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ol>
    </StepValue>
  );
}
