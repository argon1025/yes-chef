import type { RunRecord, TaskDetail, TaskRecord } from '@yes-chef/core/api';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTask } from '../api';
import { useT } from '../i18n';
import { Link, taskRoute, type Route } from '../router';
import { stateCaption, stateDetail, stateTone } from '../status';
import { Icons, QueryStatus, reducedMotion } from '../ui';
import { formatDuration, needsAttention } from './model';
import { TaskStateIcon } from './TaskStateIcon';
import { useNow } from './now';
import './task-progress.css';

const VISIBLE_STAGES = 4;

interface Stage {
  node: string;
  name: string;
  from: number;
  x: number;
  state: RunRecord['status'] | 'current' | 'upcoming';
}

// The saved plan can differ from the live workflow. Follow it only up to the next unresolved branch or repeat.
function stages({ current }: TaskRecord, { runs = [], definition }: Partial<TaskDetail> = {}) {
  const rows: Stage[] = [];
  let x = 9;
  function add(node: string, name: string, type: RunRecord['type'], state: Stage['state']) {
    rows.push({ node, name, state, from: rows.at(-1)?.x ?? x, x });
    if (type === 'switch') x = x === 9 ? 21 : 9;
  }
  for (const run of runs) {
    if (run.run !== current?.run) add(run.node, run.nodeName, run.type, run.status);
  }
  const active = current ? rows.length : -1;
  if (current) add(current.node, current.nodeName, current.type, 'current');
  if (definition) {
    const nodes = new Map(definition.nodes.map((node) => [node.id, node]));
    const outgoing = Map.groupBy(definition.edges, (edge) => edge.from);
    let from = current?.node;
    if (from) nodes.delete(from);
    // One extra node tells the preview whether the path continues below the window.
    const limit = Math.max(VISIBLE_STAGES + 1, rows.length + 3);
    while (rows.length < limit) {
      const edges = from && outgoing.get(from);
      if (from && (edges?.length !== 1 || edges[0]!.repeat)) break;
      const next = nodes.get(edges ? edges[0]!.to : definition.start);
      if (!next) break;
      add(next.id, next.name.trim() || next.id, next.type, 'upcoming');
      nodes.delete(next.id);
      from = next.id;
    }
  }
  return { rows, active };
}

interface PreviewProps {
  task: TaskRecord;
  compact?: boolean;
}

function RunList({ task, detail, compact }: PreviewProps & { detail?: TaskDetail }) {
  const t = useT();
  const { rows: all, active: current } = useMemo(() => stages(task, detail), [task, detail]);
  const count = compact ? 2 : VISIBLE_STAGES;
  const start = Math.max(0, Math.min(current - (compact ? 0 : 1), all.length - count));
  const [settled, setSettled] = useState(start);
  const sliding = start === settled + 1;
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    if (start === settled) return;
    const element = list.current;
    // A retry or a burst of updates can replace the whole window. Never scroll through unrelated runs.
    const from = sliding
      ? { transform: 'translateY(var(--step-height))' }
      : { transform: `translateY(${start > settled ? 12 : -12}px)`, opacity: 0.25 };
    const motion =
      !reducedMotion() &&
      element?.animate?.([from, { transform: 'translateY(0)', opacity: 1 }], {
        duration: 760,
        easing: 'cubic-bezier(.42,0,.28,1)',
      });
    if (!motion) {
      setSettled(start);
      return;
    }
    motion.onfinish = () => setSettled(start);
    return () => {
      motion.onfinish = null;
      motion.cancel();
    };
  }, [start, settled, sliding]);

  // Keep the departing row just above the window until the next row has taken its place.
  const first = sliding ? settled : start;
  if (!all.length) return compact ? null : <p className="mt-3 text-w-sm text-w-fg-3">{t('task.noSteps')}</p>;
  const rows = all.slice(first, start + count);
  const active = all[current];
  return (
    <div className="tp-run-window">
      <ol ref={list} className="tp-runs" aria-label={t('task.steps')}>
        {rows.map(({ node, name, state, from, x }, index) => {
          const position = first + index;
          return (
            <li
              key={position + ':' + node}
              data-state={state}
              aria-hidden={position < start || undefined}
              aria-posinset={position + 1}
              aria-setsize={-1}
              aria-current={state === 'current' ? 'step' : undefined}
            >
              {position > 0 && (
                <svg width="30" height="34" viewBox="0 0 30 34" preserveAspectRatio="none" aria-hidden="true">
                  <path d={from === x ? `M${x} 0 V34` : `M${from} 0 C${from} 15 ${x} 19 ${x} 34`} />
                  {index === rows.length - 1 && start + count < all.length && <line x1={x} x2={x} y1="34" y2="68" />}
                </svg>
              )}
              <i aria-hidden="true" style={{ left: x - 4 }} />
              {state !== 'current' && state !== 'upcoming' && <span className="sr-only">{t(`task.run.${state}`)}</span>}
              <span className="truncate" title={name}>
                {name}
              </span>
            </li>
          );
        })}
      </ol>
      {active && (
        <i
          className="tp-cursor"
          aria-hidden="true"
          style={{
            transform: `translate(${active.x - 4}px, calc(var(--step-height) * ${current - start + 0.5} - 4px))`,
          }}
        />
      )}
    </div>
  );
}

// Subscribe to the saved plan and run history only while a compact card is in view.
function StagePreview({ task }: { task: TaskRecord }) {
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!root.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting));
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={root} className="tp-preview">
      {visible ? <CardDetails task={task} compact /> : <RunList task={task} compact />}
    </div>
  );
}

function CardDetails({ task, compact }: PreviewProps) {
  const query = useTask(task.id);
  // The live task may advance before the previous run arrives in the refreshed history.
  const [settled, setSettled] = useState(query.data);
  const snapshot = query.isFetching && settled ? settled : query.data;
  if (settled !== snapshot) setSettled(snapshot);
  if (!snapshot && !compact) return <QueryStatus query={query} layout="panel" />;
  return <RunList task={snapshot?.task ?? task} detail={snapshot} compact={compact} />;
}

function Elapsed({ since }: { since: string }) {
  const t = useT();
  return <time dateTime={since}>{formatDuration(useNow() - Date.parse(since), t)}</time>;
}

interface CardProps {
  task: TaskRecord;
  icon?: ReactNode;
  subtitle?: string;
  selection?: { current: boolean; to: Route; hint: string };
}

export function TaskProgressCard({ task, icon, subtitle, selection }: CardProps) {
  const t = useT();
  const caption = stateCaption(t, task);
  const description = selection && [caption, selection.hint].filter(Boolean).join(' · ');
  const progress = task.progress;
  const percent =
    progress && progress.total > 0
      ? Math.min(100, Math.max(0, Math.round((progress.done / progress.total) * 100))) + '%'
      : '';
  const meter = percent && (
    <>
      <span className="tp-meter" aria-hidden="true">
        <span style={{ width: percent }} />
      </span>
      <span>{percent}</span>
    </>
  );
  const title = (
    <div className="tp-card-name">
      <Link
        to={selection?.to ?? taskRoute(task)}
        aria-current={selection?.current ? 'true' : undefined}
        aria-label={selection ? task.title : undefined}
        aria-description={description}
        title={description ? task.title + ' · ' + description : task.title}
      >
        {task.title}
      </Link>
      {subtitle && (
        <span className="truncate text-w-sm text-w-fg-3" title={subtitle}>
          {subtitle}
        </span>
      )}
    </div>
  );
  if (selection)
    return (
      <article
        className="tp-card"
        data-tone={stateTone(task)}
        data-paused={task.status === 'stopped' || undefined}
        data-selectable
      >
        <div className="tp-card-head">
          {needsAttention(task) && (
            <span className="tp-action">
              <TaskStateIcon task={task} />
              {caption}
            </span>
          )}
          {title}
          {meter && <span className="tp-progress">{meter}</span>}
        </div>
        <StagePreview task={task} />
      </article>
    );
  return (
    <ExpandableCard task={task} percent={percent} meter={meter}>
      {icon}
      {title}
    </ExpandableCard>
  );
}

function ExpandableCard({
  task,
  percent,
  meter,
  children,
}: {
  task: TaskRecord;
  percent: string;
  meter: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const note = task.reason === 'interrupted' && stateDetail(t, task);
  const [phase, setPhase] = useState<'open' | 'closing' | 'closed'>('closed');
  const open = phase === 'open';
  const body = useRef<HTMLDivElement>(null);
  // Keep the last frame during collapse, then release the live task subscription. Reduced motion has no transitions.
  useEffect(() => {
    if (phase !== 'closing') return;
    let cancelled = false;
    const transitions = body.current?.getAnimations?.() ?? [];
    void Promise.allSettled(transitions.map((animation) => animation.finished)).then(() => {
      if (!cancelled) setPhase('closed');
    });
    return () => {
      cancelled = true;
    };
  }, [phase]);
  const id = useId();
  return (
    <article className="tp-card" data-tone={stateTone(task)}>
      <div className="tp-card-head">
        {children}
        <button
          type="button"
          aria-label={task.title + ' · ' + t('task.steps')}
          aria-description={[stateCaption(t, task), percent].filter(Boolean).join(' · ')}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setPhase(open ? 'closing' : 'open')}
        >
          {meter}
          <Icons.ChevronDown size={15} />
        </button>
      </div>
      <div ref={body} className="tp-card-body" id={id} inert={!open} aria-hidden={!open}>
        {phase !== 'closed' && (
          <div>
            <CardDetails task={task} />
            {note && <p className="mt-2 wrap-anywhere text-w-fg-2">{note}</p>}
            <dl className="tp-card-facts">
              <dt>{t('task.statusChange')}</dt>
              <dd>{stateCaption(t, task)}</dd>
              <dt>{t('task.runtime')}</dt>
              <dd>
                <Icons.Clock3 size={14} />
                <Elapsed since={task.createdAt} />
              </dd>
            </dl>
          </div>
        )}
      </div>
    </article>
  );
}
