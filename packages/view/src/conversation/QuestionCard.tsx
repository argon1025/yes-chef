import type { UserQuestion } from '@yes-chef/core/api';
import { useId, useState } from 'react';
import { errorText, useT } from '../i18n';
import { Button, Icons, Select } from '../ui';

interface Props {
  questions: UserQuestion[];
  pending: boolean;
  error: unknown;
  skip?(): void;
  submit(answers: string[][]): void;
}

interface Draft {
  selected: string[];
  text: string;
}

export function QuestionCard({ questions, pending, error, skip, submit }: Props) {
  const t = useT();
  const id = useId();
  const [drafts, setDrafts] = useState<Draft[]>(() => questions.map(() => ({ selected: [], text: '' })));
  const answers = drafts.map(({ selected, text }) => (text.trim() ? [...new Set([...selected, text])] : selected));
  const update = (index: number, draft: Draft) => setDrafts(drafts.with(index, draft));

  return (
    <section className="td-approval min-w-0" data-tone="blue" aria-label={t('task.question')}>
      <header className="mb-2 flex items-center gap-2 font-medium text-(--tone)">
        <Icons.MessageCircleQuestionMark size={15} />
        {t('task.question')}
      </header>
      <div className="w-scroll grid max-h-[min(38vh,400px)] min-w-0 grid-cols-1 gap-4 overflow-y-auto px-1 py-0.5">
        {questions.map((q, i) => {
          const name = id + '-' + i;
          const { selected, text } = drafts[i]!;
          return (
            <fieldset key={i} className="min-w-0 space-y-1.5" disabled={pending}>
              <legend className="mb-2 w-full font-semibold wrap-anywhere whitespace-pre-wrap">
                {questions.length > 1 && (
                  <span className="mr-2 text-w-fg-3">
                    {i + 1} / {questions.length} {q.header}
                  </span>
                )}
                {q.question}
                {q.multiSelect && (
                  <span className="ml-2 text-w-xs font-normal text-w-fg-2">{t('task.question.multiple')}</span>
                )}
              </legend>
              {!q.multiSelect &&
              q.options.length > 6 &&
              q.options.every((option) => !option.description && !option.preview) ? (
                <Select
                  label={q.question}
                  hideLabel
                  value={selected[0] ?? ''}
                  onChange={(e) => update(i, { selected: [e.target.value], text: '' })}
                >
                  <option disabled value="">
                    {t('field.choose')}
                  </option>
                  {q.options.map(({ label }) => (
                    <option key={label} value={label}>
                      {label}
                    </option>
                  ))}
                </Select>
              ) : (
                q.options.map(({ label, description, preview }, j) => {
                  const key = name + '-' + j;
                  const checked = selected.includes(label);
                  return (
                    <label
                      key={key}
                      className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-w-line-2 bg-w-raised px-3 py-2 hover:bg-w-hover has-checked:border-w-blue has-checked:bg-w-blue/5"
                    >
                      <input
                        className="mt-0.5 shrink-0 accent-w-blue"
                        name={name}
                        type={q.multiSelect ? 'checkbox' : 'radio'}
                        aria-labelledby={key}
                        aria-describedby={key + '-description'}
                        checked={checked}
                        onChange={() =>
                          update(
                            i,
                            q.multiSelect
                              ? { selected: checked ? selected.filter((v) => v !== label) : [...selected, label], text }
                              : { selected: [label], text: '' },
                          )
                        }
                      />
                      <span className="min-w-0 wrap-anywhere">
                        <span id={key} className="block font-medium">
                          {label}
                        </span>
                        <span id={key + '-description'} className="block text-w-sm whitespace-pre-wrap text-w-fg-2">
                          {description}
                        </span>
                        {preview && (
                          <span className="mt-1 block font-mono text-w-xs whitespace-pre-wrap">{preview}</span>
                        )}
                      </span>
                    </label>
                  );
                })
              )}
              {q.allowCustom && (
                <input
                  className="w-input"
                  type={q.isSecret ? 'password' : 'text'}
                  autoComplete="off"
                  placeholder={t('task.question.custom')}
                  aria-label={t('task.question.custom')}
                  value={text}
                  onChange={(e) =>
                    update(i, { selected: q.multiSelect || !e.target.value ? selected : [], text: e.target.value })
                  }
                />
              )}
            </fieldset>
          );
        })}
      </div>
      <div className="mt-2.5 flex items-center justify-end gap-2">
        {!error && questions.length > 1 && (
          <span className="mr-auto text-w-sm text-w-fg-2" aria-live="polite">
            {t('task.question.progress', { done: answers.filter((a) => a.length).length, total: questions.length })}
          </span>
        )}
        {error ? (
          <p role="alert" className="w-inline-error mt-0 mr-auto">
            {errorText(t, error)}
          </p>
        ) : null}
        {skip && (
          <Button variant="quiet" disabled={pending} onClick={skip}>
            {t('task.question.skip')}
          </Button>
        )}
        <Button variant="primary" disabled={pending || answers.some((a) => !a.length)} onClick={() => submit(answers)}>
          {t('task.question.submit')}
        </Button>
      </div>
    </section>
  );
}
