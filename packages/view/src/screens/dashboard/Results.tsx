import { useMemo, useState } from 'react';
import { useT } from '../../i18n';
import { Link, taskRoute } from '../../router';
import { FilterSelect, Icons } from '../../ui';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { outcomes, pageSize, resultName, type Entry, type WorkflowResults } from './activity';
import { Heading, Page, Time } from './parts';
import { ResultCalendar } from './ResultCalendar';

type Scope = { focus?: WorkflowResults['workflow']; select: (id: string) => void; options: WorkflowResults[] };
type Outcome = (typeof outcomes)[number];

export function Recent({ entries, focus, select, options }: Scope & { entries: Entry[] }) {
  const t = useT();
  const [filter, setFilter] = useState<Outcome>();
  const [day, setDay] = useState<number>();
  const categories = useMemo(() => Map.groupBy(entries, ({ task }) => task.reason), [entries]);
  const selected = filter ? categories.get(filter) : undefined;
  if (filter && !selected) setFilter(undefined);
  const results = selected ?? entries;
  const days = useMemo(
    () => Map.groupBy(results, ({ task }) => new Date(task.updatedAt).setHours(0, 0, 0, 0)),
    [results],
  );
  const daily = day === undefined ? undefined : days.get(day);
  if (day !== undefined && !daily) setDay(undefined);
  const rows = daily ?? results;
  const name = t('screen.dashboard.recent');
  return (
    <section className="db-recent" aria-label={name}>
      <Heading icon={<Icons.History size={18} />} title={name} count={rows.length}>
        {entries.length > 0 && (
          <div className="db-scope">
            {(focus || filter) && (
              <button
                type="button"
                title={t('screen.dashboard.clear')}
                aria-label={t('screen.dashboard.clear')}
                onClick={() => {
                  setDay(undefined);
                  setFilter(undefined);
                  select('');
                }}
              >
                <Icons.X size={13} />
              </button>
            )}
            {options.length > 1 && (
              <FilterSelect
                label={t('screen.dashboard.scope')}
                value={focus?.id ?? ''}
                icon={focus && <WorkflowIcon size={17} icon={focus.icon} />}
                onChange={select}
                options={[
                  { value: '', label: t('screen.dashboard.allWorkflows') },
                  ...options.map(({ workflow }) => ({ value: workflow.id, label: workflow.name })),
                ]}
              />
            )}
            <FilterSelect
              label={t('screen.dashboard.outcome')}
              value={filter ?? ''}
              onChange={(value) => setFilter(outcomes.find((reason) => reason === value))}
              options={[
                { value: '', label: t('tasks.allStatuses') },
                ...outcomes.map((value) => ({
                  value,
                  label: resultName(t, value),
                  count: categories.get(value)?.length ?? 0,
                })),
              ]}
            />
          </div>
        )}
      </Heading>
      <ResultCalendar days={days} selected={day} onSelect={setDay} />
      <Page key={JSON.stringify([focus?.id, filter, day])} items={rows} size={pageSize.results} name={name}>
        {(rows) =>
          rows.length > 0 && (
            <table className="db-results" aria-label={name}>
              <thead>
                <tr>
                  <th scope="col">{t('screen.dashboard.taskName')}</th>
                  <th scope="col">{t('task.workflow')}</th>
                  <th scope="col">{t('screen.dashboard.result')}</th>
                  <th scope="col">{t('screen.dashboard.finishedAt')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ task, workflow }) => {
                  const label = resultName(t, task.reason);
                  return (
                    <tr key={task.id}>
                      <td>
                        <Link
                          className="db-result"
                          to={taskRoute(task)}
                          title={[task.title, workflow.name, label].join(' · ')}
                        >
                          <span className="block truncate">{task.title}</span>
                        </Link>
                      </td>
                      <td className="truncate">{workflow.name}</td>
                      <td>{label}</td>
                      <td>
                        <Time iso={task.updatedAt} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        }
      </Page>
    </section>
  );
}

export function Overview({ groups, focus, select, options }: Scope & { groups: WorkflowResults[] }) {
  const t = useT();
  const name = t('screen.dashboard.overview');
  return (
    <section className="db-matrix" aria-label={name}>
      <Heading icon={<Icons.Workflow size={18} />} title={name} count={groups.length} />
      <Page items={groups} size={pageSize.workflows} name={name}>
        {(rows) => (
          <ul className="db-workflows">
            {rows.map(({ workflow: w, results }) => {
              const selected = focus?.id === w.id;
              const label = selected ? t('screen.dashboard.clear') : t('screen.dashboard.filter', { name: w.name });
              return (
                <li key={w.id}>
                  <Link to={{ name: 'workflow', id: w.id }} title={w.name}>
                    <WorkflowIcon icon={w.icon} size={26} />
                    <span className="truncate">{w.name}</span>
                  </Link>
                  {results.length > 0 && options.length > 1 && (
                    <button
                      type="button"
                      className="db-focus"
                      aria-label={label}
                      title={label}
                      aria-pressed={selected}
                      onClick={() => select(selected ? '' : w.id)}
                    >
                      <Icons.ListFilter size={14} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Page>
    </section>
  );
}
