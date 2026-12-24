import type { CompositionRequest, Draft, RunRecord } from '@yes-chef/core/api';
import { Activity, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSubmitComposition } from '../../../api';
import { errorText, useT } from '../../../i18n';
import { Alert, Button, Icons } from '../../../ui';
import { StepActions } from '../StepCard';
import { StepGuide } from '../StepValue';
import { resultItems } from '../results/source';
import { ResultForm } from './ResultForm';
import { SourcePicker } from './SourcePicker';
import { materialize, ready, updateDraft, type Destination, type Trail } from './model';
import './compose.css';

export interface CompositionDraft {
  run: string;
  draft?: Draft;
}

interface Props {
  heading?: ReactNode;
  task: string;
  request: CompositionRequest;
  runs: RunRecord[];
  work: CompositionDraft;
  nextName?: string;
  change(work: CompositionDraft): void;
}

export function Compose({ heading, task, request, runs, work, nextName, change }: Props) {
  const t = useT();
  const submit = useSubmitComposition();
  const [picker, setPicker] = useState<Destination>();
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  function choose(dest: Destination, opener: HTMLButtonElement) {
    returnFocus.current = opener;
    setPicker(dest);
  }
  useLayoutEffect(() => {
    if (!picker) {
      returnFocus.current?.focus({ preventScroll: true });
      returnFocus.current = null;
    }
  }, [picker]);
  const { schema } = request;
  const { run, draft } = work;
  const root: Destination = { label: t('compose.result'), schema, draft, trail: [], required: true };
  const sources = useMemo(() => resultItems(runs, 'all'), [runs]);
  const value = materialize(runs, draft);
  const complete = ready(schema, value);
  function write(trail: Trail, next?: Draft) {
    change({ run, draft: updateDraft(runs, draft, trail, next) });
    if (submit.error) submit.reset();
  }
  return (
    <>
      <Activity mode={picker ? 'hidden' : 'visible'}>
        {heading}
        <div className="cp-workspace">
          <div className="cp-form cp-scroll w-scroll">
            <div className="td-step-log">
              <StepGuide kind="compose" question={request.question} />
              <ResultForm task={task} root={root} runs={runs} choose={choose} write={write} sources={sources} />
            </div>
          </div>
          <StepActions dock>
            {submit.error && <Alert className="w-full whitespace-pre-wrap">{errorText(t, submit.error)}</Alert>}
            {draft && !complete && <span className="w-full text-w-sm text-w-fg-3">{t('compose.missing')}</span>}
            {nextName && (
              <span className="cp-next">
                {t('task.nextNode')}
                <Icons.ArrowRight size={14} />
                <strong className="truncate font-medium text-w-fg" title={nextName}>
                  {nextName}
                </strong>
              </span>
            )}
            <Button
              className="ml-auto"
              variant="primary"
              disabled={!complete || submit.isPending}
              onClick={() => draft && submit.mutate({ id: task, run, draft })}
            >
              {t(nextName ? 'compose.send' : 'compose.confirm')}
              {nextName && <Icons.ArrowRight size={15} />}
            </Button>
          </StepActions>
        </div>
      </Activity>
      {picker && (
        <SourcePicker
          task={task}
          dest={picker}
          runs={runs}
          sources={sources}
          close={() => setPicker(undefined)}
          apply={(next) => {
            write(picker.trail, next);
            setPicker(undefined);
          }}
        />
      )}
    </>
  );
}
