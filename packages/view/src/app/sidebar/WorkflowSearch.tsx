import type { TaskRecord, WorkflowSummary } from '@yes-chef/core/api';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { WorkflowLink, TaskLink } from './Links';
import { Icons, isTyping, Spinner } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { workflowNames } from '../../workflow';
import { SEARCH_TASK_LIMIT, searchTasks, searchWorkflows, searchTerm } from './tasks';

interface SearchProps {
  workflows: readonly WorkflowSummary[];
  tasks?: readonly TaskRecord[];
  pending: boolean;
  currentWorkflow?: string;
  currentTask?: TaskRecord;
}

export function WorkflowSearch(props: SearchProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.isComposing || isTyping(event.target)) return;
      const command = event.metaKey || event.ctrlKey;
      if (command ? event.key.toLowerCase() !== 'k' : event.key !== '/') return;
      if (document.querySelector('[aria-modal="true"],[role="menu"]')) return;
      event.preventDefault();
      setOpen(true);
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);
  const label = t('nav.search');
  const close = () => setOpen(false);
  return (
    <>
      <button
        type="button"
        className="w-side-row w-side-search"
        aria-haspopup="dialog"
        aria-label={label}
        title={label}
        aria-keyshortcuts="/ Meta+k Control+k"
        onClick={() => setOpen(true)}
      >
        <Icons.Search size={16} />
        <span className="truncate">{t('common.search')}</span>
        <kbd className="w-kbd ml-auto" aria-hidden="true">
          /
        </kbd>
      </button>
      <Dialog open={open} title={label} size="palette" onClose={close}>
        <SearchPanel {...props} onClose={close} />
      </Dialog>
    </>
  );
}

function SearchPanel({ onClose, ...props }: SearchProps & { onClose(): void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const term = searchTerm(query);
  return (
    <div
      className="w-find"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
        if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
        const links = Array.from(event.currentTarget.querySelectorAll('a'));
        if (!links.length) return;
        const field = input.current;
        if (event.key === 'Enter') {
          if (event.target === field) {
            event.preventDefault();
            links[0]?.click();
          }
          return;
        }
        event.preventDefault();
        const current = links.findIndex((link) => link === document.activeElement);
        const next = event.key === 'ArrowDown' ? current + 1 : current < 0 ? links.length - 1 : current - 1;
        (links[next] ?? field)?.focus();
      }}
    >
      <div role="search" className="w-find-input">
        <Icons.Search size={25} strokeWidth={1.8} aria-hidden="true" />
        <input
          type="search"
          ref={input}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={t('nav.search')}
          placeholder={t('nav.search')}
          spellCheck={false}
          autoComplete="off"
        />
        {query && (
          <button
            type="button"
            className="w-side-icon"
            aria-label={t('nav.searchClear')}
            onClick={() => {
              setQuery('');
              input.current?.focus();
            }}
          >
            <Icons.CircleX size={17} />
          </button>
        )}
        <button type="button" className="w-kbd" aria-label={t('common.close')} onClick={onClose}>
          esc
        </button>
      </div>
      {term && (
        <>
          <div
            key={term}
            className="w-scroll w-find-results"
            onClick={(event) => {
              if (event.target instanceof Element && event.target.closest('a') && !event.defaultPrevented) onClose();
            }}
          >
            <SearchResults {...props} term={term} />
          </div>
          <footer>
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            {t('nav.searchMove')}
            <kbd className="ml-3">↵</kbd>
            {t('nav.searchOpen')}
          </footer>
        </>
      )}
    </div>
  );
}

function SearchResults({
  term,
  workflows,
  tasks,
  pending,
  currentWorkflow,
  currentTask,
}: SearchProps & { term: string }) {
  const t = useT();
  const foundWorkflows = useMemo(() => searchWorkflows(workflows, term), [workflows, term]);
  const foundTasks = useMemo(() => (tasks ? searchTasks(tasks, term) : []), [tasks, term]);
  const names = useMemo(() => workflowNames(workflows), [workflows]);

  if (foundWorkflows.length === 0 && foundTasks.length === 0) {
    return pending ? (
      <Spinner className="px-2 py-2" />
    ) : (
      <p role="status" className="py-7 text-center text-w-md text-w-fg-2">
        {t('nav.noResults')}
      </p>
    );
  }

  function results<T extends { id: string }>(
    title: string,
    items: T[],
    link: (item: T) => ReactNode,
    limit = items.length,
  ) {
    if (!items.length) return null;
    const rest = items.length - limit;
    return (
      <div>
        <span className="w-find-heading">{title}</span>
        <ul aria-label={title} className="flex flex-col gap-px">
          {items.slice(0, limit).map((item) => (
            <li key={item.id}>{link(item)}</li>
          ))}
        </ul>
        {rest > 0 && <p className="px-2 pt-1 text-w-sm text-w-fg-3">{t('common.moreCount', { count: rest })}</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {results(t('nav.workflows'), foundWorkflows, (workflow) => (
        <WorkflowLink iconSize={26} workflow={workflow} current={workflow.id === currentWorkflow} />
      ))}
      {results(
        t('nav.tasks'),
        foundTasks,
        (task) => (
          <TaskLink
            task={task}
            current={task.id === currentTask?.id}
            workflow={names.get(task.workflow) ?? task.workflow}
          />
        ),
        SEARCH_TASK_LIMIT,
      )}
    </div>
  );
}
