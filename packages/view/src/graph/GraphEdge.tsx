import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from '@xyflow/react';
import type { FlowEdge } from './flow';
import { detourPath } from './route';

export function GraphEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  sourceHandleId,
  markerEnd,
  data,
}: EdgeProps<FlowEdge>) {
  const source = { x: sourceX, y: sourceY };
  const target = { x: targetX, y: targetY };
  const [path, labelX, labelY] =
    data?.lane == null
      ? getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 10 })
      : detourPath(source, target, data.lane);

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={data?.repeat ? { strokeDasharray: '6 4', stroke: 'var(--color-w-blue)' } : undefined}
      />
      {data?.label ? (
        <EdgeLabelRenderer>
          <div
            className="yc-edge-label"
            data-branch={sourceHandleId ?? undefined}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {data.label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
