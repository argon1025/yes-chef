import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOLLOW_ZOOM } from './flow';
import { FlowSimulationView, STEP_MS } from './FlowSimulation';
import { stubLayoutApis } from './test-dom';

// jsdom does not allow measuring node dimensions, so screen adaptation does not occur. It only observes what is
// being passed.
const fitView = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>();
  return {
    ...actual,
    useReactFlow: () => ({ ...actual.useReactFlow(), fitView }),
  };
});

const NODES = [
  { id: 'api', label: 'Order API' },
  { id: 'queue', label: 'Queue' },
  { id: 'worker', label: 'Order worker' },
];
const EDGES = [
  { from: 'api', to: 'queue' },
  { from: 'queue', to: 'worker' },
];
const STEPS = [
  { at: 'api', note: 'Order saved as PENDING' },
  { at: 'queue', note: 'Publish message' },
  { at: 'worker', note: 'Stock update failed, retry three times' },
];

/** The name of the highlighted node. */
function highlighted(): string[] {
  return [...document.querySelectorAll('[data-flow-node][data-active]')].map(
    (node) => node.textContent ?? '',
  );
}

beforeEach(() => {
  stubLayoutApis();
  fitView.mockClear();
});

/** The last node specified for display on screen. */
const lastFocus = () =>
  (fitView.mock.lastCall as unknown as [{ nodes?: { id: string }[] }])[0].nodes;

describe('FlowSimulationView: follows screen movement', () => {
  it('immediately shows at scale of first step node', () => {
    render(<FlowSimulationView nodes={NODES} edges={EDGES} steps={STEPS} />);

    expect(fitView).toHaveBeenCalledWith(
      expect.objectContaining({
        nodes: [{ id: 'api' }],
        minZoom: FOLLOW_ZOOM,
        maxZoom: 1,
        duration: 0,
      }),
    );
  });

  it('moves screen to node of moved step', async () => {
    render(<FlowSimulationView nodes={NODES} edges={EDGES} steps={STEPS} />);

    await userEvent.click(screen.getByRole('button', { name: '다음' }));

    expect(lastFocus()).toEqual([{ id: 'queue' }]);
  });

  describe('keeps environment without movement', () => {
    beforeEach(() =>
      vi.stubGlobal('matchMedia', () => ({ matches: false }) as MediaQueryList),
    );
    afterEach(() => vi.unstubAllGlobals());

    it('stays still in StrictMode until step is moved', async () => {
      render(
        <StrictMode>
          <FlowSimulationView nodes={NODES} edges={EDGES} steps={STEPS} />
        </StrictMode>,
      );
      const durations = () =>
        (fitView.mock.calls as unknown as [{ duration: number }][]).map(
          ([options]) => options.duration,
        );
      expect(durations().every((duration) => duration === 0)).toBe(true);

      await userEvent.click(screen.getByRole('button', { name: '다음' }));

      expect(durations().at(-1)).toBeGreaterThan(0);
    });
  });

  it('keeps screen unchanged when pointing to a non-existent node', async () => {
    render(
      <FlowSimulationView
        nodes={NODES}
        edges={EDGES}
        steps={[STEPS[0]!, { at: 'ghost', note: 'Not present' }]}
      />,
    );
    const calls = fitView.mock.calls.length;

    await userEvent.click(screen.getByRole('button', { name: '다음' }));

    expect(fitView).toHaveBeenCalledTimes(calls);
  });

  it('keeps all nodes visible even below read speed when full view is pressed', async () => {
    render(<FlowSimulationView nodes={NODES} edges={EDGES} steps={STEPS} />);

    await userEvent.click(screen.getByRole('button', { name: '전체 보기' }));

    const options = (
      fitView.mock.lastCall as unknown as [{ minZoom: number }]
    )[0];
    expect(options).not.toHaveProperty('nodes');
    expect(options.minZoom).toBeLessThan(FOLLOW_ZOOM);
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '확대' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '축소' })).toBeInTheDocument();
  });
});

describe('FlowSimulationView', () => {
  it('highlights the first node and shows its description after drawing a node', () => {
    render(<FlowSimulationView nodes={NODES} edges={EDGES} steps={STEPS} />);

    expect(screen.getByText('Queue')).toBeInTheDocument();
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
    expect(screen.getByText('Order saved as PENDING')).toBeInTheDocument();
    expect(highlighted()).toEqual(['Order API']);
  });

  it('navigates one step back using the previous button', async () => {
    render(<FlowSimulationView nodes={NODES} edges={EDGES} steps={STEPS} />);
    const prev = screen.getByRole('button', { name: '이전' });
    expect(prev).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: '다음' }));

    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    expect(screen.getByText('Publish message')).toBeInTheDocument();
    expect(highlighted()).toEqual(['Queue']);

    await userEvent.click(prev);
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
  });

  it('shows only description without highlighting when pointing to a non-existent node', async () => {
    render(
      <FlowSimulationView
        nodes={NODES}
        edges={[...EDGES, { from: 'api', to: 'ghost' }]}
        steps={[{ at: 'ghost', note: 'Not present' }]}
      />,
    );

    expect(screen.getByText('Not present')).toBeInTheDocument();
    expect(highlighted()).toEqual([]);
  });

  describe('plays the sequence', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('advances to the next step over time and stops at the last step', () => {
      render(<FlowSimulationView nodes={NODES} edges={EDGES} steps={STEPS} />);

      act(() => screen.getByRole('button', { name: '재생' }).click());
      expect(
        screen.getByRole('button', { name: '일시 정지' }),
      ).toBeInTheDocument();

      act(() => vi.advanceTimersByTime(STEP_MS));
      expect(screen.getByText('2 / 3')).toBeInTheDocument();

      act(() => vi.advanceTimersByTime(STEP_MS));
      expect(screen.getByText('3 / 3')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '재생' })).toBeInTheDocument();

      act(() => vi.advanceTimersByTime(STEP_MS * 3));
      expect(screen.getByText('3 / 3')).toBeInTheDocument();
    });
  });
});
