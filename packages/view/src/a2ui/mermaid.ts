/**
 * The diagram component renders Mermaid text as SVG. Since Mermaid is large, it's loaded separately on first
 * rendering and not included in the initial screen bundle.
 */
import type { Mermaid, MermaidConfig } from 'mermaid';
import type { ColorScheme } from '../theme';

const CONFIG: MermaidConfig = {
  startOnLoad: false,
  // Replaces tags in the text with plain characters and disables click actions. We do not trust text written by an
  // agent.
  securityLevel: 'strict',
  htmlLabels: false,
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
  fontFamily: "Pretendard, -apple-system, system-ui, 'Apple SD Gothic Neo', sans-serif",
};

let loading: Promise<Mermaid> | undefined;
let count = 0;
let initializedScheme: ColorScheme | undefined;

function load(): Promise<Mermaid> {
  loading ??= import('mermaid').then(
    ({ default: mermaid }) => mermaid,
    (error: unknown) => {
      // If loading fails, attempts retry on the next try.
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/** Renders Mermaid text as SVG text. Rejects if the text is incorrect, based on reasons provided by Mermaid. */
export async function renderMermaid(source: string, scheme: ColorScheme = 'dark'): Promise<string> {
  const mermaid = await load();
  if (initializedScheme !== scheme) {
    mermaid.initialize({ ...CONFIG, theme: scheme === 'light' ? 'neutral' : 'dark' });
    initializedScheme = scheme;
  }
  count += 1;
  const { svg } = await mermaid.render(`yc-mermaid-${count}`, source);
  return svg;
}
