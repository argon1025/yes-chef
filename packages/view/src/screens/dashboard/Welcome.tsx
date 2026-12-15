import { useT } from '../../i18n';
import { Link } from '../../router';
import { Icons } from '../../ui';

/**
 * A small example starting from a trigger, passing through an agent and two parallel tasks, ending at the final
 * step
 */
function FlowPreview() {
  return (
    <div className="db-preview relative aspect-[5/2] w-[min(86%,400px)] text-w-grid" aria-hidden="true">
      <svg
        className="absolute inset-0 w-full [mask-image:linear-gradient(90deg,transparent,black_8%_92%,transparent)] text-w-line-2"
        viewBox="0 0 400 160"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <path d="M0 80H400" strokeDasharray="3 5" />
        <path d="M40 80H140C218 80 180 36 250 36S293 80 360 80" />
        <path d="M140 80C218 80 180 124 250 124S293 80 360 80" />
        <path className="db-signal" d="M40 80H140C218 80 180 36 250 36S293 80 360 80" />
      </svg>
      <span data-tone="orange" style={{ left: '10%' }}>
        <Icons.Zap size={20} />
      </span>
      <span data-tone="violet" className="db-agent" style={{ left: '35%' }}>
        <Icons.Bot size={31} />
      </span>
      <span data-tone="sky" style={{ left: '62.5%', top: '22.5%' }}>
        <Icons.SquareTerminal size={20} />
      </span>
      <span data-tone="pink" style={{ left: '62.5%', top: '77.5%' }}>
        <Icons.MessageSquare size={19} />
      </span>
      <span data-tone="green" style={{ left: '90%' }}>
        <Icons.CircleCheck size={21} />
      </span>
    </div>
  );
}

export function Welcome() {
  const t = useT();
  return (
    <section className="db-welcome">
      <FlowPreview />
      <h2 className="mx-0 mt-6 mb-[9px] text-[24px] leading-[1.4] font-[650] tracking-[-0.035em]">
        {t('screen.dashboard.noWorkflows')}
      </h2>
      <p className="text-[14px] leading-[1.65] text-w-fg-3">{t('screen.dashboard.noWorkflowsBody')}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2.5">
        <Link to={{ name: 'chats' }} className="w-btn w-btn-lg w-btn-primary">
          <Icons.Sparkles size={16} />
          {t('screen.dashboard.assisted')}
        </Link>
        <Link to={{ name: 'workflow-new' }} className="w-btn w-btn-lg">
          <Icons.Plus size={16} />
          {t('nav.addWorkflow')}
        </Link>
      </div>
    </section>
  );
}
