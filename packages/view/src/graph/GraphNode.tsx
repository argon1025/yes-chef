import { Handle, Position, type NodeProps } from '@xyflow/react';
import { createContext, Fragment, useContext, useState, type ReactNode, type SyntheticEvent } from 'react';
import { useT } from '../i18n';
import { BorderGlow, cx, Icons } from '../ui';
import { CardSections } from './CardSections';
import { Dialog } from '../ui/Dialog';
import { nodeName, type Output } from '../workflow';
import { NODE_WIDTH, switchHandleY } from './layout';
import { branchLabel } from '../workflow';
import { branchOf, outputSlots, type OutputSlot, type FlowNode } from './flow';
import { NodeIcon } from './NodeIcon';

/** To be drawn beneath the node. Pass context down instead of injecting a function into node data. */
export type RenderBelow = (block: { id: string; name: string }) => ReactNode;
export type RenderTrigger = (id: string) => ReactNode;
export const ContentContext = createContext<{ renderBelow?: RenderBelow; renderTrigger?: RenderTrigger }>({});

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

export function GraphNode({ id, type: flowType, data, selected, isConnectable, draggable }: NodeProps<FlowNode>) {
  const t = useT();
  const { renderBelow, renderTrigger } = useContext(ContentContext);
  const { node, mark, card, free, session } = data;
  const name = node ? nodeName(node) : data.title;
  const [details, setDetails] = useState(false);
  if (flowType === 'trigger' && !draggable && renderTrigger) {
    return (
      <div className="yc-node" style={{ width: NODE_WIDTH }} data-type="trigger" data-mark={mark}>
        <div className="yc-node-box">
          {renderTrigger(id)}
          <Handle type="source" position={Position.Right} isConnectable={false} />
        </div>
      </div>
    );
  }
  // Editable nodes use the entire card for selection and dragging. This includes non-connectable triggers.
  const showDetails = !draggable;
  const start = flowType === 'start';
  const below = node || start ? renderBelow?.({ id, name }) : null;
  const type = node?.type ?? flowType;
  const outputs = outputSlots(node);
  function output(slot: OutputSlot, index: number) {
    const branch = slot === 'next' ? undefined : slot;
    const when = branchOf(slot);
    const label = branchLabel(node, when, t);
    const top = card.branches ? switchHandleY(index) - 1 : undefined;
    const add = label
      ? t('graph.addAfterBranch', { name, branch: label })
      : node
        ? t('graph.addAfter', { name })
        : t('graph.start.add');
    return (
      <Fragment key={slot}>
        <Handle id={branch} type="source" position={Position.Right} isConnectable={isConnectable} style={{ top }} />
        {branch && (
          <span style={{ top }} className="yc-branch yc-case truncate" title={label ?? undefined} aria-hidden="true">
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
      className="yc-node flex flex-col gap-1.5"
      style={{ width: NODE_WIDTH }}
      data-type={type}
      data-mark={mark}
      data-selected={selected || undefined}
    >
      <div className="yc-node-box" title={session?.label}>
        {below && <BorderGlow />}
        {/* Nodes used together are announced to screen readers via the node's name (aria-label). */}
        {session ? <span className="yc-node-stripe" data-tone={session.tone} aria-hidden="true" /> : null}
        {(node || start) && <Handle type="target" position={Position.Left} isConnectable={!start && isConnectable} />}
        <div className="yc-node-head flex min-h-8.5 min-w-0 items-start gap-2">
          <NodeIcon start={start} node={node} source={data.source} plugins={data.plugins} tone={session?.tone} />
          <div className="flex min-w-0 flex-1 flex-col">
            <div
              className="yc-node-name line-clamp-2 min-w-0 text-[15px] leading-[18px] font-semibold wrap-anywhere text-w-fg"
              title={name}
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
        {card.branches ? (
          <>
            <CardSections sections={card.sections.slice(0, 1)} />
            <div style={{ height: outputs.length * 28 }} />
            {card.sections.length > 1 && <CardSections sections={card.sections.slice(1)} />}
          </>
        ) : (
          <CardSections sections={card.sections} />
        )}
        {showDetails && (
          <button
            type="button"
            className="yc-detail-target nodrag nopan"
            aria-label={t('graph.card.details', { name })}
            aria-haspopup="dialog"
            onKeyDown={keepInside}
            onDoubleClick={keepInside}
            onClick={(event) => {
              event.stopPropagation();
              setDetails(true);
            }}
          />
        )}
        {outputs.map(output)}
      </div>
      {showDetails && details && (
        <div className="nodrag nopan contents" onClick={keepInside} onDoubleClick={keepInside} onKeyDown={keepInside}>
          <Dialog open title={name} wrapTitle onClose={() => setDetails(false)}>
            <div className="flex items-center gap-2 wrap-anywhere text-w-fg-2">
              <NodeIcon start={start} node={node} source={data.source} plugins={data.plugins} tone={session?.tone} />
              {card.subtitle}
            </div>
            <CardSections sections={card.sections} full />
            {node?.type === 'switch' && (
              <div className="mt-3 border-t border-w-line pt-3">
                <h3 className="w-label">{t('switch.cases')}</h3>
                <ol className="mt-2 list-inside list-decimal space-y-1 wrap-anywhere">
                  {outputs.map((slot) => (
                    <li key={slot}>{branchLabel(node, branchOf(slot), t)}</li>
                  ))}
                </ol>
              </div>
            )}
          </Dialog>
        </div>
      )}
      {below ? (
        <div
          className="yc-node-below nodrag nopan nowheel min-w-0 cursor-default"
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
