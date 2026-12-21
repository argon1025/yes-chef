import type { Location } from '@yes-chef/core/api';
import { useRef, useState, type PointerEvent } from 'react';
import { useT } from '../../../i18n';
import { Icons } from '../../../ui';
import type { Marks } from './locations';

type Point = Extract<Location, { kind: 'point' }>;
type Region = Extract<Location, { kind: 'area' | 'point' }>;

function point(e: PointerEvent<HTMLElement>): Point {
  const rect = e.currentTarget.getBoundingClientRect();
  const unit = (n: number) => Math.max(0, Math.min(1, n));
  return {
    kind: 'point',
    x: unit((e.clientX - rect.left) / rect.width),
    y: unit((e.clientY - rect.top) / rect.height),
  };
}

function region(from: Point, e: PointerEvent<HTMLElement>): Region {
  const to = point(e);
  const rect = e.currentTarget.getBoundingClientRect();
  const width = Math.abs(from.x - to.x),
    height = Math.abs(from.y - to.y);
  // A small amount of pointer movement is normal when clicking a point.
  if (width * rect.width < 4 || height * rect.height < 4) return from;
  return { kind: 'area', x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width, height };
}

function Marker({
  position,
  index,
  number,
  active,
  message,
  select,
}: {
  position: Region;
  index?: number;
  number?: number;
  active?: boolean;
  message?: string;
  select?: Marks['select'];
}) {
  const t = useT();
  const left = position.x * 100 + '%';
  const top = position.y * 100 + '%';
  const pin = { left: 'clamp(12px,' + left + ',100% - 12px)', top: 'clamp(12px,' + top + ',100% - 12px)' };
  return (
    <div className="cp-marker" data-active={active} data-draft={index === undefined}>
      {position.kind === 'area' && (
        <span
          className="cp-area"
          style={{ left, top, width: position.width * 100 + '%', height: position.height * 100 + '%' }}
        />
      )}
      {index !== undefined && number !== undefined && select ? (
        <button
          className="cp-pin"
          type="button"
          style={pin}
          aria-label={t('review.goToComment', { number })}
          aria-pressed={!!active}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => select(index)}
        >
          {number}
        </button>
      ) : (
        <span className="cp-pin" style={pin}>
          <Icons.MapPin size={14} />
        </span>
      )}
      {message && !active && (
        <span
          aria-hidden="true"
          className="cp-peek"
          data-above={position.y > 0.5}
          style={{ left: 'clamp(6px, ' + left + ' - 108px, 100% - 222px)', top: pin.top }}
          data-message={message}
        />
      )}
    </div>
  );
}

export function ImageView({
  url,
  name,
  fail,
  location,
  locate,
  active,
  annotations = [],
  select,
}: Marks & { url: string; name: string; fail(): void }) {
  const t = useT();
  const start = useRef<{ id: number; point: Point }>(undefined);
  const [box, draw] = useState<Region>();
  const draft = box ?? (location?.kind === 'point' || location?.kind === 'area' ? location : undefined);
  function reset() {
    start.current = undefined;
    draw(undefined);
  }
  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center gap-3">
      <div className="cp-canvas">
        <div
          className="cp-image"
          data-select={!!locate}
          onPointerDown={(e) => {
            if (!locate || e.button !== 0 || start.current) return;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            start.current = { id: e.pointerId, point: point(e) };
          }}
          onPointerMove={(e) => {
            const from = start.current;
            if (from && from.id === e.pointerId) draw(region(from.point, e));
          }}
          onPointerCancel={reset}
          onLostPointerCapture={reset}
          onPointerUp={(e) => {
            const from = start.current;
            if (!from || from.id !== e.pointerId) return;
            locate?.(region(from.point, e));
            reset();
          }}
        >
          <img src={url} alt={name} onError={fail} draggable={false} />
          {annotations.map(({ index, number, target }) => {
            const position = target.location;
            return position?.kind === 'point' || position?.kind === 'area' ? (
              <Marker
                key={index}
                position={position}
                message={target.message}
                active={active === index}
                select={select}
                index={index}
                number={number}
              />
            ) : null;
          })}
          {draft && (box || !annotations.some((a) => a.target.location === draft)) && (
            <Marker position={draft} active />
          )}
        </div>
      </div>
      {locate && (
        <span className="rv-hint">
          <Icons.MousePointer2 size={13} />
          {t('results.areaHint')}
        </span>
      )}
    </div>
  );
}
