import { readdirSync } from 'node:fs';
import { posix as path } from 'node:path';

const ignored =
  /(?:^|\/)(?:dist|release|coverage|\.vitest|node_modules|test|test-support)(?:\/|$)/;
const testFile =
  /\.test\.|\/vitest\.config\.ts$|\/graph\/(?:testing|fixtures)\.ts$|\/a2ui\/test-(?:dom|messages)\.ts$/;

export function production(file) {
  return (
    /\.(?:[cm]?[jt]sx?|css|html)$/.test(file) &&
    !ignored.test(file) &&
    !testFile.test(file)
  );
}

export function* sources(folder = 'packages') {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory() && !ignored.test(file)) yield* sources(file);
    if (entry.isFile() && production(file)) yield file;
  }
}
