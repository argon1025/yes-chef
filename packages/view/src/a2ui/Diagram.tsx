import { createComponentImplementation } from '@a2ui/react';
import { memo, useEffect, useState } from 'react';
import { z } from 'zod';
import { useT } from '../i18n';
import { type ColorScheme, useTheme } from '../theme';
import { Spinner } from '../ui';
import { DIAGRAM_COMPONENT } from './ids';
import { renderMermaid } from './mermaid';

/** The `Diagram` property in `packages/core/src/a2ui/catalog/yes-chef.json` */
const DiagramApi = { name: DIAGRAM_COMPONENT, schema: z.object({ mermaid: z.string() }) };

type Drawn = { source: string; scheme: ColorScheme } & (
  { svg: string; error?: undefined } | { svg?: undefined; error: string }
);

/**
 * A diagram rendered from Mermaid text to SVG. It is regenerated whenever the text or color mode changes. Only the
 * SVG sanitized by Mermaid under strict security level is included.
 */
export const DiagramView = memo(function DiagramView({ source }: { source: string }) {
  const t = useT();
  const { scheme } = useTheme();
  const [drawn, setDrawn] = useState<Drawn | null>(null);

  useEffect(() => {
    let current = true;
    renderMermaid(source, scheme).then(
      (svg) => {
        if (current) setDrawn({ source, scheme, svg });
      },
      (error: unknown) => {
        if (!current) return;
        setDrawn({ source, scheme, error: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [source, scheme]);

  if (drawn?.source !== source || drawn.scheme !== scheme) {
    return <Spinner label={t('a2ui.diagram.loading')} className="py-2" />;
  }
  if (drawn.error !== undefined) {
    return (
      <div className="text-[12.5px]">
        <p className="text-w-red">{t('a2ui.diagram.failed', { error: drawn.error })}</p>
        <pre className="yc-raw w-scroll">{source}</pre>
      </div>
    );
  }
  return (
    <figure
      role="img"
      aria-label={t('a2ui.diagram')}
      className="yc-diagram w-scroll"
      // SVG sanitized by Mermaid under strict security level (mermaid.ts)
      dangerouslySetInnerHTML={{ __html: drawn.svg }}
    />
  );
});

/** Implementation for registering the yes-chef component catalog */
export const Diagram = createComponentImplementation(DiagramApi, ({ props }) => <DiagramView source={props.mermaid} />);
