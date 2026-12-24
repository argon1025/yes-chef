import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { assertFolderName, jsonFile, readOptional, writeFileAtomic } from '../files.js';
import type { Diagnostic } from '../errors.js';
import type { StoredCron } from '../records.js';
import type { CronStore } from './types.js';

const instant = z.iso.datetime();
const count = z.int().nonnegative();
const issue = z.object({ code: z.string(), message: z.string(), params: z.custom<Diagnostic['params']>().optional() });
const result = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('completed'), created: count }),
  z.object({ kind: z.literal('failed'), created: count, failed: count, error: issue }),
  z.object({ kind: z.literal('skipped'), reason: z.enum(['paused', 'busy']) }),
]);
const saved: z.ZodType<StoredCron> = z.object({
  pause: z.object({ startAt: instant, endAt: instant.nullable() }).nullable(),
  lastRunAt: instant.nullable(),
  recent: z.array(z.object({ scheduledAt: instant, result })),
});

export function createCronStore(workflowsDir: string): CronStore {
  function file(workflow: string, trigger: string) {
    assertFolderName('workflow ID', workflow);
    assertFolderName('trigger ID', trigger);
    return join(workflowsDir, workflow, 'triggers', trigger, 'cron.json');
  }

  return {
    async get(workflow, trigger) {
      const raw = await readOptional(file(workflow, trigger));
      // A damaged pause must never silently turn automatic execution back on.
      return raw === undefined ? { pause: null, lastRunAt: null, recent: [] } : saved.parse(JSON.parse(raw));
    },
    set: (workflow, trigger, state) => writeFileAtomic(file(workflow, trigger), jsonFile(state), 0o600),
    remove: (workflow, trigger) => rm(file(workflow, trigger), { force: true }),
  };
}
