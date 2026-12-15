import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { parseMarkets } from '../packages/core/src/plugins/market-config.ts';
import { parseEnv } from 'node:util';

function port(key, value) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || n < 1024 || n > 65535)
    throw new Error(
      `${key} in .env must be an integer between 1024 and 65535.`,
    );
  return n;
}

export function buildConfig(source) {
  const keys = new Set([
    'DEFAULT_API_PORT',
    'DEV_SERVER_PORT',
    'UPDATE_PROVIDER',
    'UPDATE_REPOSITORY',
    'YES_CHEF_PLUGIN_MARKETS',
  ]);
  const env = parseEnv(source);
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const key = line.split('=', 1)[0].trim();
    if (!keys.delete(key))
      throw new Error('Unknown or duplicate setting in .env.');
  }
  if (keys.size)
    throw new Error(
      `Missing required settings in .env: ${[...keys].join(', ')}`,
    );
  const apiPort = port('DEFAULT_API_PORT', env.DEFAULT_API_PORT);
  const devPort = port('DEV_SERVER_PORT', env.DEV_SERVER_PORT);
  if (apiPort === devPort)
    throw new Error(
      'DEFAULT_API_PORT and DEV_SERVER_PORT must differ in .env.',
    );

  const provider = env.UPDATE_PROVIDER;
  const repository = env.UPDATE_REPOSITORY;
  if (provider !== 'github')
    throw new Error('UPDATE_PROVIDER in .env must be github.');
  if (!/^[\w-]+\/[\w.-]+$/.test(repository) || /\/\.{1,2}$/.test(repository))
    throw new Error('Set UPDATE_REPOSITORY in .env to a GitHub owner/repo.');
  const [owner, repo] = repository.split('/');
  return {
    core: {
      apiPort,
      repository,
      markets: parseMarkets(env.YES_CHEF_PLUGIN_MARKETS),
    },
    cli: { apiPort },
    view: { apiPort, devPort },
    desktop: { devPort, publish: { provider, owner, repo } },
  };
}

// Build each package with its own constants. The installed app and CLI do not read .env from the working
// directory.
if (argv[1] === import.meta.filename) {
  const config = buildConfig(
    readFileSync(new URL('../.env', import.meta.url), 'utf8'),
  );
  const target = argv[2];
  if (target && !Object.hasOwn(config, target))
    throw new Error(`Unknown package ${target}`);
  for (const name of target ? [target] : Object.keys(config)) {
    const file = new URL(
      `../packages/${name}/src/build-config.generated.ts`,
      import.meta.url,
    );
    const text = `// Generated from the root .env file.\nexport const buildConfig = ${JSON.stringify(config[name])} as const;\n`;
    if (!existsSync(file) || readFileSync(file, 'utf8') !== text)
      writeFileSync(file, text);
  }
}
