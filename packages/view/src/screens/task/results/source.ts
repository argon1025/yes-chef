import type { RunRecord, ResultFile, ValueRef, JsonValue } from '@yes-chef/core/api';
import { atPointer, joinPointer } from '@yes-chef/workflow';

export interface Source {
  record: RunRecord;
  ref: ValueRef;
  value: JsonValue;
  file?: ResultFile;
}

export function sourceAt(record: RunRecord, path: string): Source | undefined {
  if (record.status !== 'done' || record.result === undefined) return;
  const value = atPointer(record.result, path);
  if (value === undefined) return;
  return { record, ref: { runID: record.run, path }, value, file: record.files?.find((f) => f.pointer === path) };
}

export const matches = (a: ValueRef, b?: ValueRef) => a.runID === b?.runID && a.path === b.path;

// The viewer shows leaves. Composition also offers objects and arrays as whole values.
export function resultItems(runs: RunRecord[], scope: 'leaves' | 'all' = 'leaves'): Source[] {
  const items: Source[] = [];
  function visit(record: RunRecord, path: string) {
    const source = sourceAt(record, path);
    if (!source) return;
    const value = source.value;
    const keys = !source.file && value && typeof value === 'object' ? Object.keys(value) : [];
    if (!keys.length || scope === 'all') items.push(source);
    for (const key of keys) visit(record, joinPointer(path, key));
  }
  for (const run of runs.toReversed()) {
    visit(run, '');
  }
  return items;
}

export function findSource(runs: RunRecord[], ref: ValueRef) {
  const record = runs.find((r) => r.run === ref.runID);
  return record && sourceAt(record, ref.path);
}

// Keep user-facing item numbers consistent across the picker, feedback and the result form.
export function displayPath(trail: (number | string)[]) {
  return trail.map((v, i) => (typeof v === 'number' ? '[' + (v + 1) + ']' : (i ? ' / ' : '') + v)).join('');
}

export function shortNameOf(s: Source) {
  const file = s.file;
  const duplicate = file && s.record.files?.some((f) => f.pointer !== file.pointer && f.name === file.name);
  return file?.name && !duplicate ? file.name : nameOf(s);
}

export function nameOf(s: Source) {
  return s.file ? [s.file.name, fileDetail(s)].filter(Boolean).join(' · ') : pathOf(s);
}

// Two slots may have the same label, filename and bytes. Show the output path instead of an internal ID.
export function fileDetail(s: Source) {
  const file = s.file;
  if (!file) return '';
  const duplicate = s.record.files?.some(
    (other) => other.pointer !== file.pointer && other.name === file.name && other.filename === file.filename,
  );
  if (duplicate) return pathOf(s);
  return file.name === file.filename ? '' : file.filename;
}

function pathOf(s: Source) {
  let parent = s.record.result;
  const trail = s.ref.path
    .split('/')
    .slice(1)
    .map((part) => {
      const label = Array.isArray(parent) ? Number(part) : part.replaceAll('~1', '/').replaceAll('~0', '~');
      if (parent !== undefined) parent = atPointer(parent, '/' + part);
      return label;
    });
  return displayPath(trail) || s.record.nodeName;
}
