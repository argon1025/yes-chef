import type { WorkflowInspection } from '@yes-chef/core/api';
import { MAX_ATTACHMENT_BYTES, workflowSetup } from '@yes-chef/workflow';
import { useRef } from 'react';
import { useInspectWorkflow, WorkflowFileError } from '../../api';
import { errorText, useLanguage, useT } from '../../i18n';
import { requestNavigation } from '../../router';
import { Alert, Badge, Button, Icons, Menu, Spinner } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';
import { openNewWorkflow } from '../new-workflow';

export function AddWorkflow({ compact }: { compact: boolean }) {
  const t = useT();
  const language = useLanguage();
  const input = useRef<HTMLInputElement>(null);
  const inspect = useInspectWorkflow();
  const preview = inspect.data;
  const setup = preview && workflowSetup(preview);
  const close = inspect.reset;

  function proceed() {
    if (setup) {
      close();
      requestNavigation(
        setup.kind === 'install'
          ? { name: 'plugins', store: { market: 'official', ids: setup.ids } }
          : { name: 'plugin', id: setup.id },
      );
      return;
    }
    if (!inspect.isSuccess) return;
    // Recheck the original file against the latest plugins and profiles before opening the editor.
    inspect.mutate(inspect.variables, {
      onSuccess(result) {
        if (workflowSetup(result)) return;
        close();
        openNewWorkflow(result.definition);
      },
    });
  }

  const error =
    inspect.error instanceof WorkflowFileError
      ? t(`share.${inspect.error.reason}`, { megabytes: MAX_ATTACHMENT_BYTES / 1024 / 1024 })
      : inspect.isError
        ? errorText(t, inspect.error)
        : undefined;
  return (
    <>
      <Menu
        label={t('nav.addWorkflow')}
        className="wg-new"
        icon={<Icons.Plus size={16} />}
        align={compact ? 'start' : 'end'}
        items={[
          { label: t('share.new'), icon: <Icons.FilePlus2 size={15} />, onSelect: () => openNewWorkflow() },
          { label: t('share.import'), icon: <Icons.FileUp size={15} />, onSelect: () => input.current?.click() },
        ]}
      />
      <input
        hidden
        ref={input}
        type="file"
        accept=".json,application/json"
        aria-label={t('share.import')}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) inspect.mutate({ file, language });
        }}
      />
      <Dialog
        open={!inspect.isIdle}
        title={t('share.import')}
        onClose={close}
        footer={!preview && <Button onClick={close}>{t('common.close')}</Button>}
        confirm={
          preview
            ? {
                label: t(!setup ? 'share.open' : setup.kind === 'install' ? 'share.install' : 'share.setup'),
                cancelLabel: t('common.close'),
                onClick: proceed,
              }
            : undefined
        }
      >
        {error ? (
          <Alert>{error}</Alert>
        ) : preview ? (
          <WorkflowPreview preview={preview} needsSetup={!!setup} />
        ) : (
          <div className="flex items-center gap-2">
            <Spinner size={16} />
            {t('share.checking')}
          </div>
        )}
      </Dialog>
    </>
  );
}

function WorkflowPreview({ preview, needsSetup }: { preview: WorkflowInspection; needsSetup: boolean }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <WorkflowIcon icon={preview.definition.ui.icon} size={36} />
        <div className="min-w-0 wrap-anywhere">
          <h3 className="text-[16px] font-semibold">{preview.definition.name}</h3>
          {preview.description && <p className="mt-1 whitespace-pre-wrap text-w-fg-2">{preview.description}</p>}
        </div>
      </div>
      {preview.definition.triggers.some((trigger) => trigger.on === 'cron') && (
        <p className="flex items-start gap-2 rounded-w-md bg-w-panel p-3 text-w-sm">
          <Icons.TriangleAlert className="shrink-0" size={15} />
          {t('share.schedule')}
        </p>
      )}
      {preview.plugins.length > 0 ? (
        <div>
          <p className="mb-2 text-w-fg-2">{t('share.dependencies')}</p>
          <ul className="divide-y divide-w-line rounded-w-md border border-w-line-2">
            {preview.plugins.map((p) => (
              <li key={p.id} className="flex items-center gap-2 px-3 py-2.5">
                <Icons.Puzzle size={15} className="shrink-0 text-w-fg-3" />
                <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                {p.version && <span className="w-mono max-w-24 truncate text-w-fg-3">{p.version}</span>}
                <Badge tone={p.status === 'ready' ? 'green' : 'amber'}>
                  {t(p.source === 'builtin' ? 'share.builtin' : `share.state.${p.status}`)}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-w-fg-2">{t('share.noPlugins')}</p>
      )}
      {needsSetup && <p className="text-w-sm text-w-fg-3">{t('share.retry')}</p>}
    </div>
  );
}
