import type { MessageRequest } from '@yes-chef/core/api';
import { actionRequest } from './action';
import { A2uiSurface, MarkdownComponentContext, type ReactCatalogComponent } from '@a2ui/react';
import type { ActionPayload, ProcessableMessage, SurfaceModel } from '@a2ui/web_core';
import { useEffect, useEffectEvent, useRef, useState, type MouseEvent } from 'react';
import { useT } from '../i18n';
import { useTheme } from '../theme';
import { cx } from '../ui';
import { MarkdownText } from '../ui/MarkdownText';
import './a2ui.css';
import { createProcessor } from './catalog';
import { DIAGRAM_COMPONENT, FLOW_SIMULATION_COMPONENT } from './ids';

const A2uiMarkdown = ({ markdown }: { markdown: string }) => (
  <MarkdownText markdown={markdown} className="yc-a2ui-md" />
);
type Surface = SurfaceModel<ReactCatalogComponent>;

/** Input element of basic components. Used to send actions or set values */
const CONTROLS = 'button, input, select, textarea, [tabindex]';
/**
 * `@a2ui/react` renders React components (`<a2ui-react-<name>>`). Yes-chef component buttons only toggle
 * visibility
 */
const OWN_HOSTS = [DIAGRAM_COMPONENT, FLOW_SIMULATION_COMPONENT]
  .map((name) => `a2ui-react-${name.toLowerCase()}`)
  .join(', ');

/** Locks or unlocks input elements of basic components on non-interactive screens */
function lockControls(root: HTMLElement, locked: boolean) {
  for (const control of root.querySelectorAll(CONTROLS)) {
    if (!control.closest(OWN_HOSTS)) control.toggleAttribute('inert', locked);
  }
}

interface A2uiViewProps {
  /** A2UI v1.0 message validated by the workflow engine (`TextPart`'s `a2ui` segment) */
  messages: object[];
  /**
   * If false, the button and input field of the base component are locked, and no actions can be sent. Diagrams
   * and flow simulation only change on the screen, so they remain unchanged.
   */
  active: boolean;
  /** Receives a button press as a regular conversation message: the action for the agent and the text to display. */
  onAction(message: MessageRequest): void;
}

/**
 * Renders one A2UI part of an agent's answer. Each part has its own processor, so parts that reuse a surface ID stay
 * separate. The processor is recreated only when the messages change.
 */
export default function A2uiView({ messages, active, onAction }: A2uiViewProps) {
  const t = useT();
  const { scheme } = useTheme();
  const [surfaces, setSurfaces] = useState<Surface[]>([]);
  const [failed, setFailed] = useState(false);
  /**
   * The first issue encountered when rendering the screen (e.g., missing components). The rendering process up to
   * this point remains unchanged.
   */
  const [problem, setProblem] = useState<string | null>(null);
  const label = useRef<string | undefined>(undefined);
  const send = useEffectEvent((action: ActionPayload) => {
    if (active) onAction(actionRequest(action, label.current));
  });

  useEffect(() => {
    const processor = createProcessor((action) => send(action));
    const subscriptions: { unsubscribe(): void }[] = [];
    setProblem(null);
    try {
      processor.processMessages(messages as ProcessableMessage[]);
      const created = [...processor.model.surfacesMap.values()];
      for (const surface of created) {
        subscriptions.push(surface.onError.subscribe((error) => setProblem((current) => current ?? error.message)));
      }
      setSurfaces(created);
      setFailed(false);
    } catch {
      setSurfaces([]);
      setFailed(true);
    }
    return () => {
      for (const subscription of subscriptions) subscription.unsubscribe();
      processor.dispose();
    };
  }, [messages]);

  // Since base components are rendered by Lit later, any newly rendered elements are also locked during the
  // locking period.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    lockControls(node, !active);
    if (active) return;
    const observer = new MutationObserver(() => lockControls(node, true));
    observer.observe(node, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [active, surfaces]);

  // Actions do not include the button that was pressed. instead, the name displayed in the conversation is read
  // when the button is clicked.
  const rememberLabel = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    label.current = target?.closest('button')?.textContent?.trim() || undefined;
  };

  if (failed) return <p className="yc-a2ui-failed">{t('a2ui.failed')}</p>;
  return (
    <div
      ref={root}
      className={cx('yc-a2ui', scheme === 'dark' && 'a2ui-dark', active && 'is-active')}
      onClickCapture={rememberLabel}
    >
      <MarkdownComponentContext value={A2uiMarkdown}>
        {surfaces.map((surface) => (
          <A2uiSurface key={surface.id} surface={surface} />
        ))}
      </MarkdownComponentContext>
      {problem !== null ? (
        <p className="yc-a2ui-failed" title={problem}>
          {t('a2ui.failed')}: {problem}
        </p>
      ) : null}
    </div>
  );
}
