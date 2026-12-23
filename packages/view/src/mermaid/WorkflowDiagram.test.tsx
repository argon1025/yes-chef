import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import mermaid from 'mermaid';
import { describe, expect, it } from 'vitest';
import { remeasure, stubFlowDom, waitForGraph } from '../graph/testing';
import { renderMermaid } from './render';
import { workflowChart } from './workflow-chart';
import WorkflowDiagram from './WorkflowDiagram';

const review = `flowchart TD
  T["Friday"]:::trigger --> D["Draft<br/>report"]:::agent
  D --> R{"Review"}:::review
  R -->|Revise| D
  R -->|Approve| N["Notify"]:::plugin --> F["Return draft"]:::finish`;

describe('workflow diagrams in replies', () => {
  it('uses the Mermaid parser and renders the editor badges, a review loop and a terminal output', async () => {
    const chart = await renderMermaid(review);
    if (typeof chart === 'string') throw new Error('Expected a workflow chart');
    expect(chart.vertical).toBe(true);
    expect(chart.nodes.map((n) => n.kind)).toEqual([
      'trigger',
      'agent',
      'review',
      'plugin',
      'end',
    ]);
    expect(chart.nodes[1]).toEqual({
      id: 'step-1',
      label: 'Draft\nreport',
      kind: 'agent',
    });
    stubFlowDom({
      size: (el) =>
        el.classList.contains('react-flow__node')
          ? { width: 222, height: 60 }
          : { width: 730, height: 560 },
    });
    const { container } = render(<WorkflowDiagram chart={chart} />);
    await waitForGraph(5);
    expect(screen.getByText('Draft report')).toBeInTheDocument();
    expect(
      container.querySelector('.yc-node-icon[data-tone="violet"] .lucide-bot'),
    ).toBeInTheDocument();
    expect(screen.getByText('Approve')).toHaveClass('yc-edge-label');
    expect(screen.getByText('Revise')).toHaveClass('yc-edge-label');
    await waitFor(() =>
      expect(container.querySelectorAll('.react-flow__edge-path')).toHaveLength(
        5,
      ),
    );
    expect(
      container.querySelectorAll('.react-flow__node.draggable'),
    ).toHaveLength(0);
  });

  it('keeps the supplied direction and maps the other step types without guessing from labels', async () => {
    const chart = await renderMermaid(
      'flowchart LR\n  A[Input]:::start --> B[Assemble]:::compose --> C[Route]:::switch',
    );
    expect(chart).toMatchObject({
      vertical: false,
      nodes: [{ kind: 'start' }, { kind: 'compose' }, { kind: 'switch' }],
    });
  });

  it('fits a narrower chat until the user zooms and resumes after full view', async () => {
    const chart = await renderMermaid(
      'flowchart LR\n  A[Input]:::start --> B[Draft]:::agent --> C[Return]:::finish',
    );
    if (typeof chart === 'string') throw new Error('Expected a workflow chart');
    let width = 740;
    stubFlowDom({
      size: (el) =>
        el.classList.contains('react-flow__node')
          ? { width: 174, height: 60 }
          : { width, height: 160 },
    });
    render(<WorkflowDiagram chart={chart} />);
    await waitForGraph(3);
    const tools = within(screen.getByRole('group', { name: '그래프 조작' }));
    const zoom = () => parseInt(tools.getByText(/^\d+%$/).textContent!);
    await tools.findByText('100%');
    width = 440;
    await remeasure();
    await waitFor(() => expect(zoom()).toBeLessThan(100));
    const fitted = zoom();
    fireEvent.click(tools.getByRole('button', { name: '축소' }));
    await waitFor(() => expect(zoom()).toBeLessThan(fitted));
    const manual = zoom();
    width = 740;
    await remeasure();
    expect(zoom()).toBe(manual);
    fireEvent.click(tools.getByRole('button', { name: '전체 보기' }));
    await tools.findByText('100%');
    width = 440;
    await remeasure();
    await waitFor(() => expect(zoom()).toBe(fitted));
  });

  it.each([
    'A[Review] --> B[Return]',
    'A[Draft]:::agent --> B[Return]',
    'A[Draft]:::agent --> B[Return]:::finish\nclassDef agent fill:red',
    'A[Draft]:::agent -.-> B[Return]:::finish',
    'A[Draft]:::agent --> B[Return]:::finish\nB --> B',
    'subgraph test\nA[Draft]:::agent --> B[Return]:::finish\nend',
  ])(
    'preserves Mermaid rendering for unsupported structures (%s)',
    async (source) => {
      const diagram = await mermaid.mermaidAPI.getDiagramFromText(
        'flowchart TD\n' + source,
      );
      expect(workflowChart(diagram.db)).toBeUndefined();
    },
  );
});
