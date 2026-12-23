/**
 * Load Mermaid on demand for both ordinary SVG diagrams and typed workflow previews.
 */
import type { MermaidConfig } from 'mermaid';
import type { ColorScheme } from '../theme';
import themeCSS from './theme.css?inline';
import { workflowChart, type WorkflowChart } from './workflow-chart';

const CONFIG: MermaidConfig = {
  startOnLoad: false,
  // Replaces tags in the text with plain characters and disables click actions. We do not trust text written by an
  // agent.
  securityLevel: 'strict',
  htmlLabels: false,
  look: 'classic',
  // Leave room for a short label on one line and a review loop in the chat column.
  flowchart: { diagramPadding: 6, padding: 14, minNodeWidth: 76, wrappingWidth: 220, nodeSpacing: 32, rankSpacing: 30 },
  // Set the font before Mermaid measures its labels. CSS alone would leave the original node dimensions.
  fontFamily: 'var(--font-w)',
  fontSize: 13,
  themeVariables: { fontSize: '13px', dropShadow: 'none' },
  sequence: { width: 128, height: 48, actorMargin: 42, messageMargin: 24 },
  themeCSS,
  // If the text is incorrect, it only rejects it without generating an error diagram in the document.
  suppressErrorRendering: true,
  // Settings that cannot be overridden via diagram instructions (%%{init}%%). Added HTML and sanitization settings
  // to Mermaid's defaults.
  secure: [
    'secure',
    'securityLevel',
    'startOnLoad',
    'maxTextSize',
    'suppressErrorRendering',
    'maxEdges',
    'htmlLabels',
    'dompurifyConfig',
  ],
};

let count = 0;
let initializedScheme: ColorScheme | undefined;

/** Mermaid owns parsing for both the editor-style view and the general SVG renderer. */
export async function renderMermaid(source: string, scheme: ColorScheme = 'dark'): Promise<string | WorkflowChart> {
  const { default: mermaid } = await import('mermaid');
  if (initializedScheme !== scheme) {
    mermaid.initialize({ ...CONFIG, theme: scheme === 'light' ? 'neutral' : 'dark' });
    initializedScheme = scheme;
  }
  if (/^\s*(?:flowchart|graph)\s+(?:TD|TB|LR)\b/.test(source) && source.includes(':::') && !source.includes('%%')) {
    try {
      const diagram = await mermaid.mermaidAPI.getDiagramFromText(source);
      const chart = workflowChart(diagram.db);
      if (chart) return chart;
    } catch {
      // Use Mermaid's normal rendering and error reporting if a diagram uses a different database.
    }
  }
  const { svg } = await mermaid.render(`yc-mermaid-${++count}`, source);
  return svg;
}
