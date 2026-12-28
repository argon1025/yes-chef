import type { WorkflowDefinition, WorkflowShare } from '@yes-chef/core/api';
import { useState } from 'react';
import { useShareWorkflow } from '../../api';
import { errorText, useT } from '../../i18n';
import { Alert, IconButton, Icons, Textarea } from '../../ui';
import { Dialog } from '../../ui/Dialog';
import { WorkflowIcon } from '../../workflow/WorkflowIcon';

function download(share: WorkflowShare) {
  const name = share.definition.name
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, '-')
    .trim()
    .slice(0, 72);
  const file = new Blob([JSON.stringify(share, null, 2) + '\n'], { type: 'application/json' });
  const link = document.createElement('a');
  link.download = (name || 'workflow') + '.yes-chef.json';
  const url = URL.createObjectURL(file);
  const revoke = URL.revokeObjectURL.bind(URL);
  link.href = url;
  link.click();
  setTimeout(() => revoke(url), 1000);
}

export function ShareWorkflow({ id, definition }: { id: string; definition: WorkflowDefinition }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState('');
  const share = useShareWorkflow();
  const close = () => {
    setOpen(false);
    share.reset();
    setDescription('');
  };
  return (
    <>
      <IconButton label={t('share.action')} onClick={() => setOpen(true)}>
        <Icons.Share2 size={15} />
      </IconButton>
      <Dialog
        open={open}
        title={t('share.title')}
        onClose={close}
        confirm={{
          label: t('share.download'),
          disabled: share.isPending,
          onClick() {
            share.mutate(
              { id, description: description.trim() || undefined },
              {
                onSuccess(file) {
                  download(file);
                  close();
                },
              },
            );
          },
        }}
      >
        <div className="flex flex-col gap-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <WorkflowIcon icon={definition.ui.icon} size={32} />
            <span className="truncate text-w-lg font-semibold">{definition.name}</span>
          </div>
          <Textarea
            label={t('share.description')}
            rows={3}
            placeholder={t('share.placeholder')}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="flex gap-2 rounded-w-md bg-w-panel p-3 text-w-sm leading-5 text-w-fg-2">
            <Icons.TriangleAlert className="mt-0.5 shrink-0" size={15} />
            <p>{t('share.warning')}</p>
          </div>
          {share.isError && <Alert>{errorText(t, share.error)}</Alert>}
        </div>
      </Dialog>
    </>
  );
}
