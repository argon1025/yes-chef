import type { ChatWorkflowRef } from '@yes-chef/core/api';
import { useMemo } from 'react';
import { useWorkflows } from '../../api';
import { Link } from '../../router';
import { useT } from '../../i18n';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { Icons } from '../../ui';
import { sortWorkflows } from '../../workflow';

// Finds names and icons from the same list as the input and conversation history.
export function useTargets() {
  const { data, isPending } = useWorkflows();
  const items = useMemo(() => data && new Map(sortWorkflows(data).map((item) => [item.id, item])), [data]);
  return { items, isPending };
}
export type Targets = ReturnType<typeof useTargets>;

export function TargetChips({
  targets,
  items,
  onRemove,
}: Pick<Targets, 'items'> & { targets?: readonly ChatWorkflowRef[]; onRemove?(id: string): void }) {
  const t = useT();
  if (!targets?.length) return null;
  return (
    <ul
      className={onRemove ? 'flex flex-wrap gap-1.5 px-3 pt-2.5 pb-0' : 'mt-2 flex flex-wrap gap-1.5'}
      aria-label={t('screen.chat.targets')}
    >
      {targets.map(({ id, name: saved }) => {
        const name = onRemove ? items?.get(id)?.name || saved : saved;
        const icon = <WorkflowIcon icon={items?.get(id)?.icon} size={13} plain />;
        const remove = t('screen.chat.removeTarget', { name });
        return (
          <li key={id}>
            {onRemove ? (
              <span className="w-chip max-w-[260px] pr-[3px]" title={id}>
                {icon}
                <span className="min-w-0 truncate">{name}</span>
                <button
                  type="button"
                  className="grid size-4 place-items-center rounded-[4px] text-w-fg-3 hover:bg-w-hover hover:text-w-fg"
                  aria-label={remove}
                  title={remove}
                  onClick={() => onRemove(id)}
                >
                  <Icons.X size={10} />
                </button>
              </span>
            ) : (
              <Link to={{ name: 'workflow', id }} className="w-chip" title={id}>
                {icon}
                {name}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}
