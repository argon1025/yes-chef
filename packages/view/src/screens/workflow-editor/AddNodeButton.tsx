import type { PluginIndex } from '../../plugins/model';
import type { NodeChoice } from '../../workflow';
import { useCallback, useRef, useState } from 'react';
import { NodePicker } from '../../graph/NodePicker';
import { useT } from '../../i18n';
import { Button, Icons } from '../../ui';

/**
 * The "Add Node" button above the editor. Clicking it displays a selection popup below the button. Instead of having
 * a button for each plugin node, we avoid adding new buttons for every plugin to prevent button proliferation. Focus
 * is returned to the button upon selection or dismissal.
 */
export function AddNodeButton({ onPick, plugins }: { plugins: PluginIndex; onPick(choice: NodeChoice): void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);

  return (
    <div className="relative">
      <Button ref={button} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Icons.Plus size={14} />
        {t('graph.addNode')}
      </Button>
      {open ? (
        <NodePicker
          plugins={plugins}
          className="absolute top-full left-0 z-50 mt-1.5"
          ignore={button}
          onClose={close}
          onPick={(choice) => {
            close();
            onPick(choice);
          }}
        />
      ) : null}
    </div>
  );
}
