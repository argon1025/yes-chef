import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from '@xyflow/react';
import type { FlowEdge } from './flow';
import { detourPath } from './route';

/**
 * Connection between nodes. For conditional branches, provides true/false branch names. Connections hidden behind
 * other nodes return via the predefined path (`data.lane`), with the label placed along that path.
 */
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
      <BaseEdge id={id} path={path} markerEnd={markerEnd} />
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
