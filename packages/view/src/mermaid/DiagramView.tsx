import { lazy, memo, Suspense, useEffect, useState } from 'react';
import { useT } from '../i18n';
import { type ColorScheme, useTheme } from '../theme';
import { CopyButton, Icons, Spinner } from '../ui';
import { renderMermaid } from './render';
import type { WorkflowChart } from './workflow-chart';

const WorkflowDiagram = lazy(() => import('./WorkflowDiagram'));

type DiagramResult = string | WorkflowChart | Error;
interface Drawing {
  source: string;
  scheme: ColorScheme;
  result: DiagramResult;
}

export const DiagramView = memo(function DiagramView({ source }: { source: string }) {
  const t = useT();
  const { scheme } = useTheme();
  const [drawn, setDrawn] = useState<Drawing>();
  const [showSource, setShowSource] = useState(false);

  useEffect(() => {
    let current = true;
    function finish(result: DiagramResult) {
      if (current) setDrawn({ source, scheme, result });
    }
    renderMermaid(source, scheme).then(finish, (error: unknown) =>
      finish(error instanceof Error ? error : new Error(String(error))),
    );
    return () => {
      current = false;
    };
  }, [source, scheme]);

  const result = drawn?.source === source && drawn.scheme === scheme ? drawn.result : undefined;
  const failed = result instanceof Error;
  const loading = <Spinner label={t('diagram.loading')} className="w-full items-center justify-center py-3" />;
  const Toggle = showSource ? Icons.Workflow : Icons.CodeXml;
  return (
    <div className="my-2.5 min-w-0 overflow-hidden rounded-w-lg border border-w-line-2 bg-w-sunken">
      <div className="flex h-9 items-center gap-1 border-b border-w-line bg-w-raised py-1 pr-1.5 pl-3 text-w-fg-3 select-none">
        <Icons.Workflow size={14} aria-hidden="true" />
        <span className="mr-auto truncate pl-1 text-w-sm font-medium">Mermaid</span>
        {!failed && (
          <button
            type="button"
            className="w-focus flex h-6.5 shrink-0 items-center gap-1.5 rounded-w-sm px-2 text-w-sm text-w-fg-2 hover:bg-w-hover hover:text-w-fg"
            aria-pressed={showSource}
            onClick={() => setShowSource((value) => !value)}
          >
            <Toggle size={14} aria-hidden="true" />
            {t(showSource ? 'diagram.showDiagram' : 'diagram.showSource')}
          </button>
        )}
        <CopyButton text={source} label={t('task.code.copy')} />
      </div>
      {failed && <p className="px-3 pt-2 text-w-sm text-w-red">{t('diagram.failed', { error: result.message })}</p>}
      {showSource || failed ? (
        <pre className="w-scroll m-0 max-h-[440px] cursor-text overflow-auto rounded-none border-0 px-4 py-3 font-w-mono text-w-sm leading-5 whitespace-pre text-w-fg-2 select-text">
          {source}
        </pre>
      ) : result === undefined ? (
        loading
      ) : typeof result === 'string' ? (
        <figure
          role="img"
          aria-label={t('diagram')}
          className="w-scroll m-0 overflow-x-auto bg-[radial-gradient(var(--color-w-grid)_0.65px,transparent_0.8px)] bg-size-[16px_16px] p-3 [&>svg]:mx-auto [&>svg]:block [&>svg]:h-auto [&>svg]:max-w-full"
          // Only the SVG sanitized by Mermaid under strict security level is inserted.
          dangerouslySetInnerHTML={{ __html: result }}
        />
      ) : (
        <Suspense fallback={loading}>
          <WorkflowDiagram chart={result} />
        </Suspense>
      )}
    </div>
  );
});
