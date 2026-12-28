import { useEffect, useState } from 'react';
import { guardNavigation, parseRoute, requestNavigation } from '../../router';

interface Destination {
  proceed(): void;
}

/**
 * The undo in the editor and app links share the same confirmation popup. Navigation to a new tab and redirection
 * after save or delete remain unchanged.
 */
export function useLeaveEditor(dirty: boolean) {
  const [destination, setDestination] = useState<Destination | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const onLink = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#/"]') : null;
      if (
        !link ||
        (link.target && link.target !== '_self') ||
        link.hasAttribute('download') ||
        link.hash === window.location.hash
      )
        return;
      event.preventDefault();
      requestNavigation(parseRoute(link.hash));
    };
    // In environments where browser back/forward navigation can also be undone, after confirmation, navigation
    // proceeds to the same record.
    const history = window.navigation;
    const onHistory = (event: NavigateEvent) => {
      if (event.navigationType !== 'traverse' || !event.hashChange || !event.cancelable || event.defaultPrevented)
        return;
      const key = event.destination.key;
      if (!key) return;
      event.preventDefault();
      setDestination({
        proceed: () => {
          history.removeEventListener('navigate', onHistory);
          history.traverseTo(key);
        },
      });
    };
    const onUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    const release = guardNavigation((proceed) => setDestination({ proceed }));
    document.addEventListener('click', onLink);
    history?.addEventListener('navigate', onHistory);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      release();
      document.removeEventListener('click', onLink);
      history?.removeEventListener('navigate', onHistory);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [dirty]);

  return { destination, stay: () => setDestination(null) };
}
