import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { NodeDefinition, TriggerOn } from '@yes-chef/core/api';
import { createContext, Fragment, useContext, type ReactNode, type SyntheticEvent } from 'react';
import { useT } from '../i18n';
import { cx, Icons } from '../ui';
import { hasDivider, type CardSection, type SectionKind } from './card';
import { nodeName, type Output } from '../workflow';
import { switchHandleY } from './layout';
import { branchLabel, branchOf, outputSlots, type OutputSlot, type FlowNode } from './flow';
import { NodeIcon } from './NodeIcon';

/** To be drawn beneath the node. Pass context down instead of injecting a function into node data. */
export const BelowContext = createContext<((node: NodeDefinition) => ReactNode) | undefined>(undefined);

interface AddControl {
  /** `trigger` is the pressed `+` button. Opens a selection panel beside it, and returns focus upon closing. */
  open(output: Output, trigger: HTMLElement): void;
  active: string | null;
}

export const AddContext = createContext<AddControl | undefined>(undefined);

export const outputKey = ({ from, when }: Output) => `${from}:${when ?? ''}`;

const keepInside = (event: SyntheticEvent) => event.stopPropagation();

/**
 * Show a `+` next to an unconnected output handle. It opens the node picker beside the handle. Hide it in read-only
 * mode or when `createNode` is missing.
 */
function AddButton({ output, slot, label, top }: { top?: number; output: Output; slot: OutputSlot; label: string }) {
  const add = useContext(AddContext);
  if (!add) return null;
  return (
    <button
      type="button"
      className="yc-add nodrag nopan"
      data-slot={slot}
      style={{ top }}
      aria-label={label}
      title={label}
      aria-haspopup="dialog"
      aria-expanded={add.active === outputKey(output)}
      onClick={(event) => {
        event.stopPropagation();
        add.open(output, event.currentTarget);
      }}
      onDoubleClick={keepInside}
      onKeyDown={keepInside}
    >
      <Icons.Plus size={12} />
    </button>
  );
}

export function GraphNode({ id, type: flowType, data, selected, isConnectable }: NodeProps<FlowNode>) {
  const t = useT();
  const renderBelow = useContext(BelowContext);
  const { node, mark, card, free, session } = data;
  const below = node && renderBelow?.(node);
  const name = node ? nodeName(node) : data.title;
  const start = flowType === 'start';
  const type = node?.type ?? flowType;
  const outputs = outputSlots(node);
  function output(slot: OutputSlot, index: number) {
    const branch = slot === 'next' ? undefined : slot;
    const when = branchOf(slot);
    const label = branchLabel(node, when, t);
    const top = node?.type === 'switch' ? switchHandleY(index) - 1 : undefined;
    const add = label
      ? t('graph.addAfterBranch', { name, branch: label })
      : node
        ? t('graph.addAfter', { name })
        : t('graph.start.add');
    return (
      <Fragment key={slot}>
        <Handle
          id={branch}
          type="source"
          position={Position.Right}
          isConnectable={isConnectable}
          style={{ top }}
          className={typeof when === 'boolean' ? `yc-handle-${branch}` : undefined}
        />
        {branch && (
          <span
            style={{ top }}
            className={node?.type === 'switch' ? 'yc-branch yc-case truncate' : `yc-branch yc-branch-${branch}`}
            title={label ?? undefined}
            aria-hidden="true"
          >
            {label}
          </span>
        )}
        {free.includes(slot) && (
          <AddButton top={top} slot={slot} output={branch ? { from: id, when } : { from: id }} label={add} />
        )}
      </Fragment>
    );
  }
  return (
    <div
      className="yc-node flex min-w-[280px] flex-col gap-1.5"
      data-type={type}
      data-mark={mark}
      data-selected={selected || undefined}
    >
      <div className="yc-node-box" title={session?.label}>
        {/* Nodes used together are announced to screen readers via the node's name (aria-label). */}
        {session ? <span className="yc-node-stripe" data-tone={session.tone} aria-hidden="true" /> : null}
        {(node || start) && <Handle type="target" position={Position.Left} isConnectable={!start && isConnectable} />}
        <div className="flex h-8.5 min-w-0 items-center gap-2.5">
          <NodeIcon start={start} node={node} plugins={data.plugins} tone={session?.tone} />
          <div className="flex min-w-0 flex-1 flex-col">
            <div
              className="yc-node-name min-w-0 truncate text-[16px] leading-[18px] font-semibold text-w-fg"
              title={node && name}
            >
              {name}
            </div>
            <div className="yc-node-sub min-w-0 truncate text-[12px] leading-[16px] text-w-fg-3" title={card.subtitle}>
              {card.subtitle}
            </div>
          </div>
          {/* The screen reader program is informed via the node's name (aria-label) */}
          {mark ? (
            <Icons.TriangleAlert
              size={12}
              className={cx('shrink-0', mark === 'error' ? 'text-w-red' : 'text-w-amber')}
            />
          ) : null}
        </div>
        {card.body ? (
          <div
            className={cx(
              'yc-node-body mt-2.5 overflow-hidden rounded-w border border-w-line bg-w-sunken px-2 py-1.5',
              'text-[13px] leading-[18px] wrap-anywhere break-keep',
              card.body.lines === 3 ? 'line-clamp-3 whitespace-pre-line' : 'text-ellipsis whitespace-nowrap',
              card.body.empty ? 'text-w-fg-3' : 'text-w-fg-2',
            )}
            title={card.body.title}
          >
            {card.body.parts
              ? card.body.parts.map((part, index) =>
                  part.kind === 'text' ? (
                    <Fragment key={index}>{part.text}</Fragment>
                  ) : (
                    <span key={index} className="yc-node-chip">
                      {part.label}
                    </span>
                  ),
                )
              : card.body.text}
          </div>
        ) : null}
        {card.sections.length > 0 ? <CardSections sections={card.sections} /> : null}
        {node?.type === 'switch' && <div style={{ height: outputs.length * 28 }} />}
        {outputs.map(output)}
      </div>
      {below ? (
        <div
          className="yc-node-below nodrag nopan nowheel min-w-0 cursor-default select-text"
          onClick={keepInside}
          onDoubleClick={keepInside}
          onKeyDown={keepInside}
        >
          {below}
        </div>
      ) : null}
    </div>
  );
}

const SECTION_ICON = {
  session: Icons.MessageSquare,
  pause: Icons.Pause,
  profile: Icons.Settings,
  inputs: Icons.LogIn,
  output: Icons.LogOut,
  trigger: Icons.Zap,
  manual: Icons.User,
  cron: Icons.Clock,
  cli: Icons.SquareTerminal,
} satisfies Record<SectionKind | TriggerOn, unknown>;

function SectionLabel({ section }: { section: CardSection }) {
  const t = useT();
  const icon = section.icon;
  const Icon = SECTION_ICON[icon ?? section.kind];
  return (
    <dt className="yc-node-label min-w-0 truncate text-[12px] font-medium text-w-fg-3">
      <span className="flex h-4.5 items-center gap-1.5" title={icon ? t(`triggerOn.${icon}`) : section.label}>
        <Icon size={14} />
        {section.label}
      </span>
    </dt>
  );
}

function CardSections({ sections }: { sections: CardSection[] }) {
  const t = useT();
  return (
    <dl className="m-0 mt-2.5 flex flex-col gap-0.5 text-[13px] leading-[18px]">
      {sections.map((section, index) => (
        <div
          key={section.kind}
          className={cx(
            'yc-node-section grid grid-cols-[68px_minmax(0,1fr)] gap-x-2',
            hasDivider(section, index) && 'mt-1 border-t border-t-w-line pt-1.5',
          )}
        >
          <SectionLabel section={section} />
          <dd className="m-0 grid min-w-0 grid-cols-[fit-content(45%)_minmax(0,1fr)] gap-x-2 gap-y-0.5">
            {section.rows.map(({ name, code, value, quiet, warning }, rowIndex) => (
              <Fragment key={rowIndex}>
                {name !== undefined && (
                  <span className={cx('min-w-0 truncate text-w-fg-2', code && 'font-w-mono text-[11px]')} title={name}>
                    {name}
                  </span>
                )}
                <span
                  className={cx(
                    'min-w-0 truncate data-warning:text-w-amber',
                    name === undefined && 'col-span-full',
                    quiet ? 'text-w-fg-3' : 'text-w-fg',
                  )}
                  data-warning={warning ? '' : undefined}
                  title={value}
                >
                  {value}
                </span>
              </Fragment>
            ))}
            {section.more > 0 ? (
              <span className="col-span-full min-w-0 truncate text-w-fg-3">
                {t('common.moreCount', { count: section.more })}
              </span>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}
