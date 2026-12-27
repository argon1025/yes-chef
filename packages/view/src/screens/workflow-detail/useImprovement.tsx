import { useRef, useState } from 'react';
import { useT } from '../../i18n';
import { navigate } from '../../router';
import { BorderGlow, IconButton, Icons } from '../../ui';

// WorkflowDetailScreen remounts when the workflow ID changes.
export function useImprovement(id: string, at?: string) {
  const t = useT();
  const key = 'yes-chef.workflow.improvement.' + id;
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(key) ?? '';
    } catch {
      return '';
    }
  });
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const review = useRef<HTMLButtonElement>(null);
  if (!at) return {};
  const suggested = at > dismissed;
  if (!expanded && !suggested) {
    return {
      toggle: (
        <IconButton
          ref={toggle}
          label={t('screen.detail.improve.expand')}
          aria-expanded={false}
          className="wd-improvement-toggle"
          onClick={() => {
            setExpanded(true);
            requestAnimationFrame(() => review.current?.focus());
          }}
        >
          <BorderGlow />
          <Icons.Sparkles size={17} aria-hidden="true" />
        </IconButton>
      ),
    };
  }

  const dismiss = () => {
    setExpanded(false);
    if (!suggested) return;
    setDismissed(at);
    try {
      localStorage.setItem(key, at);
    } catch {
      // Keep the dismissal for this visit even when local storage is disabled.
    }
  };
  function open() {
    dismiss();
    navigate({ name: 'chats', draft: { mode: 'improve', workflow: id } });
  }
  return {
    notice: (
      <div className="wd-improvement">
        <BorderGlow />
        <span aria-hidden="true">✨</span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">{t('screen.detail.improve.title')}</p>
          <button type="button" className="wd-improvement-link w-focus" onClick={open} ref={review}>
            {t('screen.detail.improve.open')} <span aria-hidden="true">→</span>
          </button>
        </div>
        <IconButton
          label={t('screen.detail.improve.dismiss')}
          onClick={() => {
            dismiss();
            requestAnimationFrame(() => toggle.current?.focus());
          }}
        >
          <Icons.X size={14} />
        </IconButton>
      </div>
    ),
  };
}
