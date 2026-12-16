import { useCliLink, useLinkCli } from '../../api';
import { errorText, useT } from '../../i18n';
import { Alert, CopyButton, Button, QueryStatus, Icons } from '../../ui';
import { Section } from './parts';

/**
 * Add `yes-chef` to the PATH so it can be executed in the terminal. No need to add it inside nodes since the workflow
 * engine automatically includes it in the PATH.
 */
export function CliSection() {
  const t = useT();
  const status = useCliLink();
  const link = useLinkCli();

  return (
    <Section icon={<Icons.SquareTerminal />} title={t('screen.settings.cli')}>
      <p className="w-hint">{t('screen.settings.cliHint')}</p>
      {!status.isSuccess ? (
        <QueryStatus query={status} layout="inline" />
      ) : (
        <>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5" data-tone={status.data.linked ? 'green' : 'grey'}>
              <i className="w-dot" />
              {status.data.linked ? t('screen.settings.cliLinked') : t('screen.settings.cliUnlinked')}
            </span>
            {status.data.linked ? null : (
              <Button disabled={link.isPending} onClick={() => link.mutate()}>
                {t('screen.settings.cliLink')}
              </Button>
            )}
          </div>
          {status.data.target ? (
            <p className="text-w-fg-2">
              {t('screen.settings.cliTarget')} <code className="w-mono break-all text-w-fg">{status.data.target}</code>
            </p>
          ) : null}
          {link.isError || status.data.error ? (
            <Alert>{link.isError ? errorText(t, link.error) : status.data.error && t(status.data.error)}</Alert>
          ) : null}
          {/* When rechecking, if a value is missing, read it from the result of the connection attempt. */}
          {link.data?.manual && !status.data.linked ? <ManualCommand command={link.data.manual} /> : null}
        </>
      )}
    </Section>
  );
}

/** Command that a user runs in the terminal when automatic connection fails. */
function ManualCommand({ command }: { command: string }) {
  const t = useT();

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="text-w-fg-2">{t('screen.settings.cliManual')}</p>
      <div className="flex flex-wrap items-start gap-2">
        <pre className="w-scroll min-w-0 flex-1 overflow-x-auto rounded-w border border-w-line bg-w-sunken px-3 py-2">
          <code className="w-mono select-all">{command}</code>
        </pre>
        <CopyButton reportFailure key={command} text={command} />
      </div>
    </div>
  );
}
