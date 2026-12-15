import { jsonFile, writeFileAtomic, assertFolderName } from '../files.js';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ListStore } from './types.js';
import type { StoredList } from '../records.js';

export function createListStore(workflowsDir: string): ListStore {
  const root = (workflow: string) => {
    assertFolderName('workflow ID', workflow);
    return join(workflowsDir, workflow, 'triggers');
  };
  const dir = (workflow: string, trigger: string) => {
    assertFolderName('trigger ID', trigger);
    return join(root(workflow), trigger);
  };
  const file = (workflow: string, trigger: string) => join(dir(workflow, trigger), 'list.json');

  return {
    async get(workflow, trigger) {
      try {
        const saved: StoredList = JSON.parse(await readFile(file(workflow, trigger), 'utf8'));
        if (!Array.isArray(saved.items) || typeof saved.fetchedAt !== 'string') return null;
        // Drop an invalid Cron baseline but keep the list, because the UI still shows it.
        const { seen, seenSource, ...rest } = saved;
        return Array.isArray(seen) && seen.every((id) => typeof id === 'string') && typeof seenSource === 'string'
          ? saved
          : rest;
      } catch {
        return null;
      }
    },
    async set(workflow, trigger, list) {
      await writeFileAtomic(file(workflow, trigger), jsonFile(list));
    },
    workspaceDir: (workflow, trigger) => join(dir(workflow, trigger), 'workspace'),
    async prepareWorkspace(workflow, trigger) {
      const cwd = this.workspaceDir(workflow, trigger);
      await mkdir(cwd, { recursive: true });
      return cwd;
    },
    async removeWorkflow(workflow) {
      await rm(root(workflow), { recursive: true, force: true });
    },
  };
}
