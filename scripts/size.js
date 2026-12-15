import { log } from 'node:console';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { format, resolveConfig } from 'prettier';
import { production, sources } from './sources.js';

const { values, positionals } = parseArgs({
  options: { formatted: { type: 'boolean' } },
  allowPositionals: true,
});
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const base = git(
  'rev-parse',
  '--verify',
  '--end-of-options',
  `${positionals[0] ?? 'HEAD'}^{commit}`,
).trim();

// Apply the current formatting rules to both versions in memory.
async function count(entries) {
  const total = {};
  for (let [file, text] of entries) {
    if (values.formatted && /\.(js|tsx?)$/.test(file)) {
      text = await format(text, {
        ...(await resolveConfig(file)),
        filepath: file,
      });
    }
    const lines = text.split('\n').length - Number(text.endsWith('\n'));
    const pkg = file.split('/')[1];
    total[pkg] = (total[pkg] ?? 0) + lines;
    total.total = (total.total ?? 0) + lines;
  }
  return total;
}

// Read hundreds of files in one pass. Git reports sizes in UTF-8 bytes.
function* originals() {
  const paths = git('ls-tree', '-rz', '--name-only', base, '--', 'packages')
    .split('\0')
    .filter(production);
  const data = execFileSync('git', ['cat-file', '--batch=%(objectsize)'], {
    input: paths.map((file) => `${base}:${file}\n`).join(''),
    maxBuffer: Infinity,
  });
  let pos = 0;
  for (const path of paths) {
    const end = data.indexOf(10, pos);
    const size = Number(data.toString('utf8', pos, end));
    if (!Number.isInteger(size)) throw new Error(`${base}:${path}`);
    yield [path, data.toString('utf8', end + 1, end + 1 + size)];
    pos = end + size + 2;
  }
}

const before = await count(originals());
const after = await count(
  Array.from(sources(), (file) => [file, readFileSync(file, 'utf8')]),
);
const groups = new Set([...Object.keys(before), ...Object.keys(after)]);
for (const group of [...groups]
  .filter((key) => key !== 'total')
  .sort()
  .concat('total')) {
  const old = before[group] ?? 0;
  const next = after[group] ?? 0;
  const change = old ? `${((100 * (old - next)) / old).toFixed(2)}%` : '-';
  log(group.padEnd(9), old, '→', next, change);
}
