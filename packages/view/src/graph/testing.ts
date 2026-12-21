/**
 * Helper for rendering a workflow graph in tests. Not used in screen code. React Flow recalculates node sizes
 * using `ResizeObserver` and `offsetWidth/offsetHeight`, then renders nodes and connections after the resize.
 * Since jsdom lacks resize capabilities (`ResizeObserver`, `DOMMatrixReadOnly`, `document.elementFromPoint`), it
 * simulates this behavior with `stubFlowDom()`. This is called within `beforeEach` or in test code and is
 * restored when the test ends. Since resizing happens after the graph is rendered, we wait for nodes to appear
 * using `await waitForGraph()`. Nodes or empty spaces are clicked using `fireEvent.click`. The user-event mouse
 * events lack a `view` property, so screen navigation and dragging (via d3-zoom, d3-drag) stop on mousedown.
 * Dragging is handled using `dragNode`.
 */
import { act, fireEvent, waitFor } from '@testing-library/react';
import { onTestFinished, vi } from 'vitest';
import { NODE_HEIGHT, NODE_WIDTH } from './layout';

export interface FlowDomOptions {
  /** Element size. Default is NODE_WIDTH × NODE_HEIGHT (304 × 86). Other elements are 800 × 600 */
  size?(element: HTMLElement): { width: number; height: number };
}

function defaultSize(element: HTMLElement) {
  return element.classList.contains('react-flow__node')
    ? { width: NODE_WIDTH, height: NODE_HEIGHT }
    : { width: 800, height: 600 };
}

/** Currently observed elements. Notified again by `remeasure` */
const observers = new Set<ImmediateResizeObserver>();

/**
 * A single ResizeObserver notification when observation starts. Unlike browsers, it triggers slightly delayed,
 * not immediately. React Flow receives the measurement result only after the screen's effect has finished, so
 * immediate notifications are discarded.
 */
class ImmediateResizeObserver {
  private readonly callback: ResizeObserverCallback;
  private readonly watching = new Set<Element>();

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    observers.add(this);
  }

  observe(target: Element): void {
    this.watching.add(target);
    queueMicrotask(() => this.notify([target]));
  }

  /** Notifies elements that are still attached among the observed ones */
  notify(targets: Element[] = [...this.watching]): void {
    const entries = targets
      .filter((target) => this.watching.has(target) && target.isConnected)
      .map((target) => ({ target }) as unknown as ResizeObserverEntry);
    if (entries.length > 0) {
      this.callback(entries, this as unknown as ResizeObserver);
    }
  }

  unobserve(target: Element): void {
    this.watching.delete(target);
  }

  disconnect(): void {
    this.watching.clear();
    observers.delete(this);
  }
}

/**
 * Whenever the browser window resizes, ResizeObserver notifies, and all observed elements are re-rendered. After
 * the drawn element has changed, it is called, and it waits until the redraw is complete.
 */
export async function remeasure(): Promise<void> {
  await act(async () => {
    for (const observer of observers) observer.notify();
  });
}

/** To prevent re-creating a fake element when called twice in a single test, it retains the original element. */
const measure = Element.prototype.getBoundingClientRect;

/** Since only the zoom scale is read, it returns a scale of 1. */
class UnitMatrix {
  readonly m22 = 1;
}

export function stubFlowDom({ size = defaultSize }: FlowDomOptions = {}): void {
  vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
  vi.stubGlobal('DOMMatrixReadOnly', UnitMatrix);
  const width = vi
    .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return size(this).width;
    });
  const height = vi
    .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return size(this).height;
    });
  // Finds the element at the position where connectOnClick was triggered. If not found, uses the point ID instead.
  const hadElementFromPoint = 'elementFromPoint' in document;
  if (!hadElementFromPoint) document.elementFromPoint = () => null;
  // For mouse events created via fireEvent, a view must be present so that d3-drag follows the mouse cursor within
  // the window.
  const view = vi
    .spyOn(UIEvent.prototype, 'view', 'get')
    .mockImplementation(() => window);
  // While turning off, if the mouse is near the edge of the graph, the viewport moves automatically. To prevent
  // this, the graph is given a fixed size.
  const bounds = vi
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: Element) {
      if (!(
        this instanceof HTMLElement && this.classList.contains('react-flow')
      )) {
        return measure.call(this);
      }
      const { width, height } = size(this);
      return {
        ...{ x: 0, y: 0, top: 0, left: 0, right: width, bottom: height },
        ...{ width, height, toJSON: () => ({}) },
      };
    });

  onTestFinished(() => {
    observers.clear();
    view.mockRestore();
    bounds.mockRestore();
    width.mockRestore();
    height.mockRestore();
    if (!hadElementFromPoint) {
      delete (document as Partial<Document>).elementFromPoint;
    }
  });
}

/** Drag the node by (x, y) pixels using the mouse */
export function dragNode(
  node: HTMLElement,
  { x, y }: { x: number; y: number },
) {
  // Hold and drag from the center of the graph, move it by 2px (the distance at which dragging starts), then shift
  // it by (x, y) pixels from that position
  const start = { clientX: 200, clientY: 200 };
  const dragging = { clientX: 202, clientY: 202 };
  const end = { clientX: 202 + x, clientY: 202 + y };
  fireEvent.mouseDown(node, { button: 0, ...start });
  fireEvent.mouseMove(node, dragging);
  fireEvent.mouseMove(node, end);
  fireEvent.mouseUp(node, end);
}

/** Wait until all nodes are redrawn. Wait until the number of nodes reaches the specified count */
export async function waitForGraph(nodeCount?: number): Promise<void> {
  await waitFor(() => {
    const nodes = [
      ...document.querySelectorAll<HTMLElement>('.react-flow__node'),
    ];
    if (nodeCount !== undefined && nodes.length !== nodeCount) {
      throw new Error(`Expected nodes, got ${nodes.length}`);
    }
    if (nodes.some((node) => node.style.visibility === 'hidden')) {
      throw new Error('Unmeasured nodes');
    }
  });
}
