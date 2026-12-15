// The app icon (build/icon.png) is generated from the screen logo (view/public/chef.svg). It runs only when the
// logo is updated and commits the resulting PNG file. On macOS, the SVG to PNG conversion is performed using the
// sips command-line tool, with the icon placed in a 1024px canvas centered at 824px width.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = join(root, '..', 'view', 'public', 'chef.svg');
const target = join(root, 'build', 'icon.png');

const CANVAS = 1024;
const BODY = 824;

const svg = await readFile(source, 'utf8');
const match = /viewBox="0 0 (\d+(?:\.\d+)?) \1"/.exec(svg);
if (!match) throw new Error(`Could not find a square viewBox in ${source}.`);
const size = Number(match[1]);
const full = (size * CANVAS) / BODY;
const offset = (full - size) / 2;
const padded = svg.replace(
  match[0],
  `viewBox="${-offset} ${-offset} ${full} ${full}" width="${CANVAS}" height="${CANVAS}"`,
);

const temp = await mkdtemp(join(tmpdir(), 'yes-chef-icon-'));
try {
  const input = join(temp, 'icon.svg');
  await writeFile(input, padded);
  await mkdir(join(root, 'build'), { recursive: true });
  execFileSync('sips', ['-s', 'format', 'png', input, '--out', target], { stdio: 'ignore' });
} finally {
  await rm(temp, { recursive: true, force: true });
}
console.log(`build/icon.png ${CANVAS}px`);
