import type { CompositionRequest, Draft, RunRecord } from '@yes-chef/core/api';
import { useMemo, useRef } from 'react';
import { useSubmitComposition } from '../../../api';
import { NodeIcon } from '../../../graph/NodeIcon';
import { errorText, useT } from '../../../i18n';
import { Alert, Button, Icons } from '../../../ui';
import { renderMarkdownPreview } from '../../../ui/MarkdownText';
import { useInspect } from '../results/Inspect';
import { resultItems } from '../results/source';
import { ResultForm } from './ResultForm';
import { SourcePicker } from './SourcePicker';
import { destinations, equalTrail, materialize, ready, updateDraft, type Destination, type Trail } from './model';
import './compose.css';

export interface CompositionDraft {
  run: string;
  draft?: Draft;
  active?: Trail;
}

interface Props {
  task: string;
  name: string;
  request: CompositionRequest;
  runs: RunRecord[];
  work: CompositionDraft;
  change(work: CompositionDraft): void;
}

export function Compose({ task, name, request, runs, work, change }: Props) {
  const t = useT();
  const submit = useSubmitComposition();
  const inspect = useInspect();
  const trigger = useRef<HTMLElement | null>(null);
  const { schema } = request;
  const { run, draft } = work;
  const root: Destination = { label: t('compose.result'), schema, draft, trail: [], required: true };
  const sources = useMemo(() => resultItems(runs, 'all'), [runs]);
  const current = work.active && destinations(root, runs).find((d) => equalTrail(work.active, d.trail));
  const complete = ready(schema, materialize(runs, draft));
  function write(trail: Trail, value?: Draft) {
    change({ run, draft: updateDraft(runs, draft, trail, value) });
    if (submit.error) submit.reset();
  }
  function focus(active: Trail) {
    if (equalTrail(work.active, active)) return close();
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    change({ ...work, active });
  }
  function close() {
    change({ run, draft });
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  return (
    <div className="cp-workspace" data-picking={!!current}>
      <header className="cp-intro">
        <NodeIcon node={{ type: 'compose' }} size={30} />
        <h2 className="truncate font-semibold" title={name}>
          {name}
        </h2>
        <div className="cp-question min-w-0">{renderMarkdownPreview(request.question)}</div>
      </header>
      <div className="cp-panes">
        <ResultForm
          task={task}
          root={root}
          runs={runs}
          inspect={inspect}
          focus={focus}
          current={current}
          write={write}
          sources={sources}
        />
        {current && (
          <SourcePicker
            key={JSON.stringify(current.trail)}
            dest={current}
            task={task}
            runs={runs}
            sources={sources}
            inspect={inspect}
            close={close}
            pick={(value) => {
              if (current.schema.type !== 'array') {
                write(current.trail, value);
                requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
                return;
              }
              change({ ...work, draft: updateDraft(runs, draft, current.trail, value) });
              if (submit.error) submit.reset();
            }}
          />
        )}
      </div>
      {!current && (
        <footer className="cp-footer">
          {submit.error && <Alert className="w-full whitespace-pre-wrap">{errorText(t, submit.error)}</Alert>}
          {draft && !complete && <span className="text-w-sm text-w-fg-3">{t('compose.missing')}</span>}
          <Button
            className="ml-auto"
            variant="primary"
            disabled={!complete || submit.isPending}
            onClick={() => draft && submit.mutate({ id: task, run, draft })}
          >
            <Icons.Check size={15} />
            {t('compose.confirm')}
          </Button>
        </footer>
      )}
    </div>
  );
}
