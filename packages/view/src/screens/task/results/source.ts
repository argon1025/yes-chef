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

export const refKey = ({ runID, path }: ValueRef) => JSON.stringify([runID, path]);
export const matches = (a: ValueRef, b?: ValueRef) => a.runID === b?.runID && a.path === b.path;

// Traverse only this subtree. A stored file is one choice even when its JSON representation is an object.
export function sourceItems(root: Source, scope: 'leaves' | 'all' = 'leaves') {
  if (root.file || !root.value || typeof root.value !== 'object') return [root];
  const { record } = root;
  const files = new Map(record.files?.map((file) => [file.pointer, file]));
  const items: Source[] = [];
  function visit(source: Source) {
    const { value, file, ref } = source;
    const entries = !file && value && typeof value === 'object' ? Object.entries(value) : [];
    if (!entries.length || scope === 'all') items.push(source);
    for (const [key, child] of entries) {
      const path = joinPointer(ref.path, key);
      visit({ record, ref: { runID: record.run, path }, value: child, file: files.get(path) });
    }
  }
  visit(root);
  return items;
}

// The viewer shows leaves. Composition also offers objects and arrays as whole values.
export function resultItems(runs: RunRecord[], scope: 'leaves' | 'all' = 'leaves') {
  return runs.toReversed().flatMap((record) => {
    const root = sourceAt(record, '');
    return root ? sourceItems(root, scope) : [];
  });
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
