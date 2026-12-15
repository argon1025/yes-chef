import type { WorkflowSummary } from '@yes-chef/core/api';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTasks, useUpdateConfig, useWorkflows } from '../../api';
import { errorText, useT } from '../../i18n';
import { useRoute } from '../../router';
import { QUICK_THEMES, useTheme } from '../../theme';
import { isTyping, Alert, Icons } from '../../ui';
import { PageLink, ChatsLink } from './Links';
import { ConnectionIndicator, UpdateIndicator } from '../indicators';
import { WorkflowSection } from './WorkflowSection';
import { SearchResults } from './SearchResults';
import { searchTerm, summarizeTasks } from './tasks';
import './sidebar.css';

const NO_WORKFLOWS: readonly WorkflowSummary[] = [];

export function Sidebar() {
  const t = useT();
  const route = useRoute();
  const page = route.name;
  const currentWorkflow = route.name === 'workflow' || route.name === 'workflow-edit' ? route.id : undefined;
  const workflows = useWorkflows();
  const tasks = useTasks();
  const summary = useMemo(() => (tasks.data ? summarizeTasks(tasks.data) : undefined), [tasks.data]);
  const [query, setQuery] = useState('');
  const term = searchTerm(query);
  const search = useRef<HTMLInputElement>(null);
  useSearchShortcut(search);

  return (
    <nav className="w-side" aria-label={t('nav.label')}>
      <div className="w-side-brand group flex h-11.5 shrink-0 items-center gap-[9px] px-4.5 text-[18px] font-bold tracking-[-0.055em] text-w-fg short:h-9.5">
        <img
          src="/chef.svg"
          width="27"
          height="27"
          alt=""
          className="rounded-lg shadow-(--w-shadow-sm) group-hover:[transform:rotate(-9deg)]"
        />
        {t('app.name')}
      </div>
      <div role="search" className="group relative mx-3 mt-1.5 mb-2.5 shrink-0 short:mt-1 short:mb-1.5">
        <Icons.Search
          size={14}
          className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-w-fg-3 group-focus-within:text-w-fg"
        />
        <input
          ref={search}
          type="search"
          className="w-input h-8.5 bg-(--w-search) px-8 focus:bg-w-panel [&::-webkit-search-cancel-button]:appearance-none"
          aria-label={t('nav.search')}
          placeholder={t('common.search')}
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query !== '') {
              event.preventDefault();
              setQuery('');
            }
          }}
        />
        <span className="absolute top-1/2 right-1.5 flex -translate-y-1/2">
          {query !== '' ? (
            <button
              type="button"
              className="w-focus grid size-5 place-items-center rounded-[5px] text-w-fg-3 hover:bg-w-hover hover:text-w-fg"
              aria-label={t('nav.searchClear')}
              title={t('nav.searchClear')}
              onClick={() => {
                setQuery('');
                search.current?.focus();
              }}
            >
              <Icons.X size={12} />
            </button>
          ) : (
            <kbd className="w-kbd" aria-hidden="true">
              /
            </kbd>
          )}
        </span>
      </div>

      {term !== '' ? (
        <div className="w-side-scroll w-scroll">
          <SearchResults
            term={term}
            workflows={workflows.data ?? NO_WORKFLOWS}
            tasks={tasks.data}
            pending={workflows.isPending || tasks.isPending}
            currentWorkflow={currentWorkflow}
          />
        </div>
      ) : (
        <>
          <div className="grid shrink-0 gap-[3px] px-2.5 short:gap-0">
            <ChatsLink current={page === 'chats' || page === 'chat'} />
            <PageLink name="home" current={page === 'home'} count={summary?.active} />
          </div>
          <div className="mx-4.5 mt-2.5 mb-2 h-px shrink-0 bg-w-line short:my-1.5" />
          <WorkflowSection workflows={workflows} summary={summary} currentWorkflow={currentWorkflow} />
        </>
      )}

      <div className="mx-2.5 grid shrink-0 gap-0.5 border-t border-w-line pt-2 short:gap-0 short:pt-1">
        <PageLink name="settings" current={page === 'settings'} />
        <PageLink name="plugins" current={page === 'plugins' || page === 'plugin'} />
        <div className="mx-[5px] mt-1.5 flex items-center gap-1 border-t border-w-line pt-2 pl-1.5 short:mt-1 short:pt-1">
          <ConnectionIndicator />
          <UpdateIndicator />
          <QuickTheme />
        </div>
      </div>
    </nav>
  );
}

function QuickTheme() {
  const t = useT();
  const current = useTheme();
  const update = useUpdateConfig();
  return (
    <div
      className="relative ml-auto flex rounded-[9px] border border-w-line bg-(--w-switcher) p-0.5"
      role="group"
      aria-label={t('common.theme')}
    >
      {QUICK_THEMES.map(({ id, label, Icon }) => {
        const hint = t('theme.switch', { theme: t(label) });
        return (
          <button
            key={id}
            className="w-theme-option"
            type="button"
            aria-pressed={id === current.id}
            title={hint}
            aria-label={hint}
            disabled={update.isPending}
            onClick={() => {
              if (id !== current.id) update.mutate({ theme: id });
            }}
          >
            <Icon size={14} />
          </button>
        );
      })}
      {update.isError && (
        <Alert className="absolute right-0 bottom-[calc(100%+6px)] w-[175px] rounded-w bg-w-overlay p-2 shadow-(--w-shadow-menu)">
          {errorText(t, update.error)}
        </Alert>
      )}
    </div>
  );
}

function useSearchShortcut(search: RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTyping(event.target)) return;
      // Focuses inside the dialog if one is currently open
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      search.current?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [search]);
}
