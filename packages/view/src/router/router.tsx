import { useMemo, useSyncExternalStore, type ComponentProps } from 'react';
import { formatRoute, parseRoute, type Route } from './routes';

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

function currentHash(): string {
  return window.location.hash;
}

/** Renders the screen for the current URL. Redraws when the URL changes. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, currentHash);
  return useMemo(() => parseRoute(hash), [hash]);
}

/** Navigates to the screen. Records navigation history so users can go back. */
export function navigate(route: Route): void {
  window.location.hash = formatRoute(route);
}

/** Update filters without adding a browser history entry on every keystroke. */
export function replaceRoute(route: Route): void {
  window.history.replaceState(window.history.state, '', formatRoute(route));
  // replaceState does not notify hash subscribers.
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

// Programmatic menu actions pass through the same unsaved-changes prompt as links.
let guard: ((proceed: () => void) => void) | undefined;
export function guardNavigation(block: (proceed: () => void) => void) {
  guard = block;
  return () => {
    if (guard === block) guard = undefined;
  };
}
export function requestNavigation(route: Route, onNavigate?: () => void) {
  const proceed = () => {
    navigate(route);
    onNavigate?.();
  };
  if (guard) guard(proceed);
  else proceed();
}

export type LinkProps = Omit<ComponentProps<'a'>, 'href'> & { to: Route };

/**
 * A link for navigating between screens. Behaves like a normal `<a>` tag, opening in a new tab and preserving
 * keyboard behavior.
 */
export function Link({ to, ...rest }: LinkProps) {
  return <a href={formatRoute(to)} {...rest} />;
}
