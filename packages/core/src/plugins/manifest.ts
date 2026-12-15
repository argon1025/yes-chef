import { defined, isObject, parseObject } from '../json.js';
import { NLS_HINT } from './nls.js';
import { PLUGIN_API_VERSION, type PluginMeta } from './types.js';

export const MANIFEST_FILE = 'package.json';

const DEFAULT_MAIN = 'index.js';

interface Manifest {
  meta: Partial<Pick<PluginMeta, 'name' | 'description' | 'version' | 'author' | 'homepage' | 'license'>>;
  icon?: unknown;
  main: string;
  apiVersion?: unknown;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

export function parseManifest(content: string): { manifest: Manifest } | { error: string } {
  const parsed = parseObject(content, MANIFEST_FILE);
  if ('error' in parsed) return parsed;
  const { yesChef, description, author, version, homepage, license, main } = parsed.value;
  const chef = isObject(yesChef) ? yesChef : {};
  const fields = { 'yesChef.name': chef.name, 'yesChef.description': chef.description, description };
  const objects = Object.entries(fields)
    .filter(([, value]) => isObject(value))
    .map(([key]) => key);
  if (objects.length) return { error: `Use strings for ${objects.join(', ')} in ${MANIFEST_FILE}. ${NLS_HINT}` };
  const meta = defined({
    name: text(chef.name),
    description: text(chef.description) ?? text(description),
    author: text(isObject(author) ? author.name : author),
    version: text(version),
    homepage: text(homepage),
    license: text(license),
  });
  return {
    manifest: defined({ meta, icon: chef.icon, apiVersion: chef.apiVersion, main: text(main) ?? DEFAULT_MAIN }),
  };
}

export function checkApiVersion(apiVersion: unknown): string | null {
  if (apiVersion === PLUGIN_API_VERSION) return null;
  const supported = `This app supports API version ${PLUGIN_API_VERSION}.`;
  if (apiVersion === undefined) {
    return `Missing yesChef.apiVersion in ${MANIFEST_FILE}. ${supported}`;
  }
  return `Unsupported plugin API version ${JSON.stringify(apiVersion)}. ${supported}`;
}
