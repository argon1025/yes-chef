import { Panel, useOptionsStore, useReactFlow, useViewportStore, type FitViewOptions } from '@xyflow/react';
import { useT } from '../i18n';
import { IconButton } from './Button';
import * as Icons from 'lucide-react';
import { flowDuration } from './motion';

/**
 * The editor, detail, and conversation step-by-step flows use the same interaction pattern, differing only in the
 * overall view zoom level.
 */
export function FlowControls({
  fit,
  compact = false,
  onAutoFitChange,
}: {
  fit: FitViewOptions;
  compact?: boolean;
  onAutoFitChange?(enabled: boolean): void;
}) {
  const t = useT();
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const zoom = useViewportStore((state) => state.transform[2]);
  const minZoom = useOptionsStore((state) => state.minZoom);
  const maxZoom = useOptionsStore((state) => state.maxZoom);
  return (
    <Panel
      position={compact ? 'top-right' : 'bottom-left'}
      className="w-flow-tools"
      role="group"
      aria-label={t('graph.controls')}
    >
      <IconButton
        label={t('graph.zoomOut')}
        disabled={zoom <= minZoom}
        onClick={() => {
          onAutoFitChange?.(false);
          void zoomOut({ duration: flowDuration() });
        }}
      >
        <Icons.Minus size={15} />
      </IconButton>
      {!compact && <span className="w-10 text-center text-w-sm text-w-fg-2">{Math.round(zoom * 100)}%</span>}
      <IconButton
        label={t('graph.zoomIn')}
        disabled={zoom >= maxZoom}
        onClick={() => {
          onAutoFitChange?.(false);
          void zoomIn({ duration: flowDuration() });
        }}
      >
        <Icons.Plus size={15} />
      </IconButton>
      <span className="mx-0.5 h-4 w-px bg-w-line-2" />
      <IconButton
        label={t('graph.fitView')}
        onClick={() => {
          onAutoFitChange?.(true);
          void fitView({ ...fit, duration: flowDuration() });
        }}
      >
        <Icons.Maximize size={14} />
      </IconButton>
    </Panel>
  );
}
