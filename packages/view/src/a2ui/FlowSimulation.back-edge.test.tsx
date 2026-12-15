import { render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { stubFlowDom, waitForGraph } from '../graph/testing';
import { layoutFlow } from './flow';
import { BACK_GAP } from './flow-route';
import { FlowSimulationView } from './FlowSimulation';

/** The node width on screen is narrower than the default size (180×40) used before execution. */
const MEASURED = { width: 96, height: 40 };

const NODES = [
  { id: 'cut', label: 'Deduct stock' },
  { id: 'retry', label: 'Retry' },
];
const EDGES = [
  { from: 'cut', to: 'retry' },
  { from: 'retry', to: 'cut' },
];
const STEPS = [
  { at: 'cut', note: 'Deduct inventory.' },
  { at: 'retry', note: 'Retry on failure.' },
];

/**
 * The point where the circular connection passes through. The control points for the curved section (Q) are
 * excluded.
 */
async function backEdgePoints(): Promise<{ x: number; y: number }[]> {
  const path = await waitFor(() => {
    const found = document.querySelector(
      '.react-flow__edge.yc-flow-back .react-flow__edge-path',
    );
    if (!found) throw new Error('unexpected cycle');
    return found;
  });
  const d = path.getAttribute('d') ?? '';
  return [...d.matchAll(/([ML])\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((match) => ({
    x: Number(match[2]),
    y: Number(match[3]),
  }));
}

describe('FlowSimulationView: handles cyclic connections', () => {
  it('sets position to screen node size', async () => {
    stubFlowDom({
      size: (element) =>
        element.classList.contains('react-flow__node')
          ? MEASURED
          : { width: 800, height: 600 },
    });
    render(<FlowSimulationView nodes={NODES} edges={EDGES} steps={STEPS} />);
    await waitForGraph(2);

    const { placed } = layoutFlow(NODES, EDGES);
    const from = placed.get('retry')!;
    const to = placed.get('cut')!;
    const lane = from.y + MEASURED.height + BACK_GAP;

    await waitFor(async () => {
      const points = await backEdgePoints();
      // Empty nodes below move in from the center of the bottom and enter from there.
      expect(points[0]).toEqual({
        x: from.x + MEASURED.width / 2,
        y: from.y + MEASURED.height,
      });
      expect(points.at(-1)).toEqual({
        x: to.x + MEASURED.width / 2,
        y: to.y + MEASURED.height,
      });
      expect(Math.max(...points.map((point) => point.y))).toBe(lane);
    });
  });
});
