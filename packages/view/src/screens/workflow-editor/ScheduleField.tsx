import { useProblem } from '../../forms';
import { useState } from 'react';
import { useT } from '../../i18n';
import { Alert, Input, EnumSelect } from '../../ui';
import { withWarning, type FieldNote } from './fields';

import { readSchedule, type Frequency } from '../../workflow';

function expression(frequency: Exclude<Frequency, 'custom'>, time: string) {
  if (frequency === 'hourly') return '0 * * * *';
  const [hour, minute] = time.split(':').map(Number);
  return [minute, hour, '*', '*', frequency === 'weekdays' ? '1-5' : '*'].join(' ');
}

export function ScheduleField({
  value,
  onChange,
  note,
}: {
  value: string;
  onChange(value: string): void;
  note: FieldNote;
}) {
  const t = useT();
  const [custom, setCustom] = useState(false);
  const [emptyTime, setEmptyTime] = useState(false);
  const schedule = readSchedule(value);
  const frequency = custom ? 'custom' : schedule.frequency;
  useProblem(emptyTime);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start gap-2">
        <EnumSelect
          className="min-w-0 flex-1"
          label={t('schedule.frequency')}
          value={frequency}
          values={['weekdays', 'daily', 'hourly', 'custom']}
          display={(item) => t(`schedule.${item}`)}
          onChange={(next) => {
            setCustom(next === 'custom');
            setEmptyTime(false);
            if (next !== 'custom') onChange(expression(next, schedule.time));
          }}
        />
        {frequency === 'daily' || frequency === 'weekdays' ? (
          <Input
            type="time"
            className="min-w-0 flex-1"
            label={t('schedule.time')}
            value={emptyTime ? '' : schedule.time}
            error={emptyTime ? t('schedule.missing') : undefined}
            onChange={(event) => {
              const time = event.currentTarget.value;
              setEmptyTime(!time);
              if (time) onChange(expression(frequency, time));
            }}
          />
        ) : null}
      </div>
      {frequency === 'custom' ? (
        <Input
          label={t('screen.editor.trigger.cron')}
          value={value}
          spellCheck={false}
          onChange={(event) => {
            setCustom(true);
            onChange(event.target.value);
          }}
          hint={withWarning(t('screen.editor.trigger.cronHint'), note.warning)}
          error={note.error}
        />
      ) : (
        <>
          <p className="w-hint">{withWarning(t('schedule.hint'), note.warning)}</p>
          {note.error ? <Alert>{note.error}</Alert> : null}
        </>
      )}
    </div>
  );
}
