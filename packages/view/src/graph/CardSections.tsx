import type { TriggerOn } from '@yes-chef/core/api';
import { Fragment } from 'react';
import { ReferenceLabel } from './NodeIcon';
import { useT } from '../i18n';
import { cx, Icons } from '../ui';
import { isText, MAX_ROWS, type CardSection, type SectionKind } from './card';

const SECTION_ICON = {
  session: Icons.MessageSquare,
  profile: Icons.Settings,
  inputs: Icons.LogIn,
  output: Icons.LogOut,
  trigger: Icons.Zap,
  manual: Icons.Keyboard,
  list: Icons.ListChecks,
  cron: Icons.Clock,
  cli: Icons.SquareTerminal,
  text: Icons.TextAlignStart,
  prompt: Icons.TextAlignStart,
  question: Icons.MessageSquareText,
  reason: Icons.TextAlignStart,
  initial: Icons.TextCursorInput,
  result: Icons.FlagTriangleRight,
  permission: Icons.ShieldCheck,
  choices: Icons.ListChecks,
  target: Icons.Crosshair,
  params: Icons.SlidersHorizontal,
  mapping: Icons.ArrowRightLeft,
  values: Icons.List,
} satisfies Record<SectionKind | TriggerOn, unknown>;

function Section({ section, full }: { section: CardSection; full: boolean }) {
  const t = useT();
  const { rows, kind, icon, label } = section;
  const Icon = SECTION_ICON[icon ?? kind];
  const framed = isText(kind);
  const named = rows.some((row) => row.name !== undefined);
  const grouped = named || rows.length > 1;
  const visible = full || kind === 'output' ? rows : rows.slice(0, MAX_ROWS);
  return (
    <div className="yc-node-section" data-kind={kind} data-stacked={grouped || framed || undefined}>
      <dt className="yc-node-label" title={icon ? t(`triggerType.${icon}`) : undefined}>
        <Icon size={14} className="shrink-0" />
        {label}
      </dt>
      <dd className="min-w-0">
        <div className={cx('yc-card-rows', named && 'yc-named-rows')}>
          {visible.map(({ name, code, value, parts, quiet, warning, tone }, index) => (
            <Fragment key={index}>
              {name !== undefined && (
                <span
                  className={cx(
                    'min-w-0 text-w-fg-2',
                    full ? 'wrap-anywhere' : 'truncate',
                    code && 'font-w-mono text-[12px]',
                  )}
                >
                  {name}
                </span>
              )}
              <div
                data-warning={warning || undefined}
                className={cx('min-w-0', warning ? 'text-w-amber' : quiet ? 'text-w-fg-2' : 'text-w-fg')}
              >
                {tone ? (
                  <span className="font-semibold text-(--tone)" data-tone={tone}>
                    {value}
                  </span>
                ) : (
                  <div className={framed ? 'yc-node-body' : undefined} title={full ? undefined : value}>
                    <div
                      className={cx(
                        full
                          ? 'wrap-anywhere whitespace-pre-wrap'
                          : framed
                            ? 'line-clamp-4 wrap-anywhere whitespace-pre-wrap'
                            : 'yc-option truncate',
                      )}
                    >
                      {parts
                        ? parts.map((part, i) =>
                            part.kind === 'text' ? (
                              part.text
                            ) : (
                              <ReferenceLabel key={i} part={part} className="yc-node-chip" />
                            ),
                          )
                        : value}
                    </div>
                  </div>
                )}
              </div>
            </Fragment>
          ))}
        </div>
        {rows.length > visible.length && (
          <div className="mt-1 text-w-sm text-w-blue">
            {t('graph.card.more', { count: rows.length - visible.length })}
          </div>
        )}
      </dd>
    </div>
  );
}

export function CardSections({ sections, full = false }: { sections: CardSection[]; full?: boolean }) {
  return (
    <dl className="yc-card-content" data-full={full || undefined}>
      {sections.map((section, index) => (
        <Section key={index} section={section} full={full} />
      ))}
    </dl>
  );
}
