import type { RequestPanelProps } from '../../conversation';
import { useT } from '../../i18n';
import { displayValue, isRecord } from '../../json';
import { Icons } from '../../ui';
import { StepActions, StepCard, StepField, StepFields } from './StepCard';

export function StepRequest({ approval, actions, children }: RequestPanelProps) {
  const t = useT();
  const title = t(approval ? 'task.approval' : 'task.question');
  const input = approval?.input;
  const fields = isRecord(input) && Object.keys(input).length > 0;
  const text = fields ? undefined : displayValue(input);
  return (
    <div className="td-request">
      <StepCard
        title={title}
        kind={approval ? 'approval' : 'input'}
        icon={approval ? Icons.TriangleAlert : Icons.MessageCircleQuestionMark}
        note={approval?.tool}
        collapsible={false}
        copy={fields ? input : text || undefined}
        footer={<StepActions>{actions}</StepActions>}
      >
        {approval ? (
          fields ? (
            <StepFields>
              {Object.entries(input).map(([key, value]) => (
                <StepField key={key} label={key} name={key}>
                  <code>{displayValue(value) || '""'}</code>
                </StepField>
              ))}
            </StepFields>
          ) : (
            <pre className="cp-raw">{text}</pre>
          )
        ) : (
          children
        )}
      </StepCard>
    </div>
  );
}
