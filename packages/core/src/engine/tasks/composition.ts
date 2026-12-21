import { fileValues, resolveDraft, type Draft } from '@yes-chef/workflow';
import { invalidRef, readRef } from './references.js';
import { CoreError, diagnostic, messages } from '../../errors.js';
import { defined, type JsonSchema } from '../../json.js';
import { validateValue } from '../../json-schema.js';
import type { RunRecord, ResultFile } from '../../records.js';
import { linkedFiles } from './journal.js';

/** Expand only the user's bindings. Literal objects (including ones with a ref or path field) are ordinary data. */
export function assemble(runs: readonly RunRecord[], draft: Draft, schema?: JsonSchema) {
  const files: ResultFile[] = [];
  const result = resolveDraft(draft, (ref, destination) => {
    const { source, value } = readRef(runs, ref);
    files.push(...linkedFiles(source, ref.path, destination));
    return value;
  });
  if (schema) {
    const errors = validateValue(schema, result);
    if (errors.length) throw new CoreError('INVALID', diagnostic('INPUT_ANSWER', messages(errors), { detail: errors }));
    for (const { path } of fileValues(schema, result)) {
      if (!files.some((f) => f.pointer === path)) invalidRef();
    }
  }
  return defined({ result: structuredClone(result), files: files.length ? files : undefined });
}
