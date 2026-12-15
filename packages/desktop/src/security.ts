const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:']);

const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write']);

export function isExternalUrl(url: string): boolean {
  return EXTERNAL_PROTOCOLS.has(URL.parse(url)?.protocol ?? '');
}

export function navigationAction(url: string, appOrigin: string): 'allow' | 'external' | 'block' {
  const target = URL.parse(url);
  if (!target) return 'block';
  if (target.origin === appOrigin) return 'allow';
  return EXTERNAL_PROTOCOLS.has(target.protocol) ? 'external' : 'block';
}

export function isAllowedPermission(permission: string): boolean {
  return ALLOWED_PERMISSIONS.has(permission);
}
