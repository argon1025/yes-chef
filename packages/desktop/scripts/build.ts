// Include the SDK in the bundle, but use the Claude installed by the user. Exclude executable files that are
// optional dependencies.
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { PRODUCT_NAME } from '../src/app-info.ts';
import { A2UI_CATALOG } from '../src/paths.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const core = join(root, '..', 'core');

// `@yes-chef/core` exports the built dist/.
if (!existsSync(join(core, 'dist', 'index.js'))) {
  console.error(
    'Build Core first with pnpm --filter @yes-chef/core build or run pnpm build:desktop at the repository root to build all packages in order.',
  );
  process.exit(1);
}

await rm(dist, { recursive: true, force: true });

const { metafile } = await build({
  entryPoints: { main: join(root, 'src', 'main.ts') },
  outdir: dist,
  bundle: true,
  metafile: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: ['electron'],
  // Provide `require` for bundled CommonJS dependencies that load Node built-ins from the ESM bundle.
  banner: {
    js: "import { createRequire as __yesChefCreateRequire } from 'node:module';\nconst require = __yesChefCreateRequire(import.meta.url);",
  },
  logLevel: 'warning',
});

// Collect notices for packages that esbuild actually bundled. Exclude optional dependencies such as CLI
// executables.
const dirs = new Set<string>();
for (const output of Object.values(metafile.outputs)) {
  for (const file of Object.keys(output.inputs)) {
    const dir = file.replaceAll('\\', '/').match(/^.*\bnode_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
    if (dir) dirs.add(dir);
  }
}
const notices = [];
for (const dir of dirs) {
  const { name, version } = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  const files = (await readdir(dir)).filter((file) => /^(licen[cs]e|notice|copying)(\.|$)/i.test(file)).sort();
  if (!files.length) throw new Error(`Missing license file for ${name}@${version}.`);
  const texts = await Promise.all(files.map((file) => readFile(join(dir, file), 'utf8')));
  notices.push(`${name}@${version}\n\n${texts.join('\n').trim()}`);
}
await writeFile(join(dist, 'LICENSES.main.txt'), notices.sort().join('\n\n') + '\n');

// Copy the same catalog that Core loads from `@a2ui/web_core` in processor.ts.
const webCore = createRequire(join(core, 'package.json')).resolve('@a2ui/web_core');
const catalog = join(dist, A2UI_CATALOG);
await mkdir(dirname(catalog), { recursive: true });
await copyFile(join(dirname(dirname(webCore)), 'src', 'v1_0', 'schemas', 'catalogs', 'basic', 'catalog.json'), catalog);

const { version, description, license, author } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const manifest = {
  name: 'yes-chef',
  productName: PRODUCT_NAME,
  version,
  description,
  license,
  author,
  type: 'module',
  main: 'main.js',
};
await writeFile(join(dist, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`dist/main.js ${version}`);
