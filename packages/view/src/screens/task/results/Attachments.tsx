import type { JsonValue, ResultFile, RunRecord } from '@yes-chef/core/api';
import { joinPointer } from '@yes-chef/workflow';
import { useT } from '../../../i18n';
import { useInspect } from './Inspect';
import { FileTile } from './FileTile';
import { nameOf, shortNameOf, sourceAt } from './source';

/** Only hide the exact paths rendered by the gallery. The original JSON remains available for copying. */
export function withoutFiles(value: JsonValue, files: ResultFile[]) {
  const skip = new Set(files.map((file) => file.pointer));
  function visit(v: JsonValue, path: string): JsonValue | undefined {
    if (skip.has(path)) return;
    if (v === null || typeof v !== 'object') return v;
    const entries = Object.entries(v).flatMap(([k, item]) => {
      const child = visit(item, joinPointer(path, k));
      return child === undefined ? [] : [[k, child] as const];
    });
    if (!entries.length && Object.keys(v).length) return;
    return Array.isArray(v) ? entries.map(([, item]) => item) : Object.fromEntries(entries);
  }
  return visit(value, '');
}

export function Attachments({
  task,
  record,
  files = record.files,
}: {
  task: string;
  record: RunRecord;
  files?: ResultFile[];
}) {
  const t = useT();
  const inspect = useInspect();
  return (
    <div className="cp-gallery" role="group" aria-label={t('task.files')}>
      {files?.map((file) => {
        const source = sourceAt(record, file.pointer);
        if (!source) return null;
        const name = nameOf(source);
        return (
          <FileTile
            key={file.pointer}
            task={task}
            file={file}
            name={shortNameOf(source)}
            title={name}
            label={t('task.preview', { name })}
            onClick={() => inspect(source)}
          />
        );
      })}
    </div>
  );
}
