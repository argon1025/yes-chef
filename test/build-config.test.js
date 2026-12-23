import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { buildConfig } from '../scripts/build-config.js';
import { buildConfig as core } from '../packages/core/src/build-config.generated.ts';
import {
  buildConfig as cli,
  nodeCli,
  workflowExamples,
} from '../packages/cli/src/build-config.generated.ts';
import { nodeCli as adapterCommands } from '../packages/core/src/agents/node-cli.ts';
import { workflowExamples as assistantExamples } from '../packages/core/src/prompts/workflow-examples.ts';
import { ID_PATTERN } from '../packages/workflow/src/identifiers.ts';
import { buildConfig as view } from '../packages/view/src/build-config.generated.ts';
import { buildConfig as desktop } from '../packages/desktop/src/build-config.generated.ts';

const github = `DEFAULT_API_PORT=8400
DEV_SERVER_PORT=8401
UPDATE_PROVIDER=github
UPDATE_REPOSITORY=team/my-app
YES_CHEF_PLUGIN_MARKETS='[]'`;

test('matches the repository .env settings in all four packages', () => {
  const env = readFileSync(new URL('../.env', import.meta.url), 'utf8');
  assert.deepEqual({ core, cli, view, desktop }, buildConfig(env));
});

test('ships the adapter command catalog with the standalone CLI', () => {
  assert.deepEqual(workflowExamples, assistantExamples);
  assert.deepEqual(nodeCli, {
    ...adapterCommands,
    idPattern: ID_PATTERN.source,
  });
});

test('exposes API and dev server ports only to packages that use them', () => {
  const config = buildConfig(github);
  assert.deepEqual(config.cli, { apiPort: 8400 });
  assert.deepEqual(config.view, { apiPort: 8400, devPort: 8401 });
  assert.equal(config.core.apiPort, 8400);
  assert.equal(config.desktop.devPort, 8401);
  assert.equal(config.core.repository, 'team/my-app');
  assert.deepEqual(config.desktop.publish, {
    provider: 'github',
    owner: 'team',
    repo: 'my-app',
  });
});

test('rejects missing, duplicate and out-of-range build settings', () => {
  for (const input of [
    github.replace('DEFAULT_API_PORT=8400', ''),
    github + '\nDEFAULT_API_PORT=8300',
    github + '\nUNKNOWN=foo',
    github.replace('8400', '8401'),
    github.replace('8400', '1023'),
    github.replace('8401', '65536'),
    github.replace('8401', '1e4'),
    github.replace('github', 'other'),
    github.replace('team/my-app', 'team'),
    github.replace('team/my-app', 'team/..'),
  ]) {
    assert.throws(() => buildConfig(input), /\.env/);
  }
});

test('exposes markets only to Core and rejects duplicate IDs and URLs containing credentials', () => {
  const market = {
    id: 'office',
    name: 'Internal',
    url: 'https://example.org/repo.git',
  };
  const config = (items) =>
    buildConfig(github.replace('[]', JSON.stringify(items)));
  assert.deepEqual(config([market]).core.markets, [market]);
  for (const items of [
    [market, market],
    [{ ...market, id: '../escape' }],
    [{ ...market, url: 'https://user:secret@example.org' }],
    [{ ...market, url: 'file:///tmp' }],
  ]) {
    assert.throws(() => config(items), /YES_CHEF_PLUGIN_MARKETS/);
  }
});
