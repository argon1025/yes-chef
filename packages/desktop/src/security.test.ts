import { describe, expect, it } from 'vitest';
import {
  isAllowedPermission,
  isExternalUrl,
  navigationAction,
} from './security.js';

describe('isExternalUrl', () => {
  it('redirects http and https URLs to the default browser', () => {
    expect(isExternalUrl('https://github.com/argon1025/yes-chef')).toBe(true);
    expect(isExternalUrl('http://example.com/')).toBe(true);
  });

  it('ignores other protocols and non-URL text', () => {
    expect(isExternalUrl('file:///etc/passwd')).toBe(false);
    expect(isExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isExternalUrl('smb://server/share')).toBe(false);
    expect(isExternalUrl('mailto:a@example.com')).toBe(false);
    expect(isExternalUrl('invalid address')).toBe(false);
  });
});

describe('navigationAction', () => {
  const app = 'http://127.0.0.1:4720';

  it('keeps navigation within same-origin app in the same window', () => {
    expect(navigationAction(`${app}/#/settings`, app)).toBe('allow');
    expect(navigationAction(`${app}/api/health`, app)).toBe('allow');
  });

  it('redirects http(s) URLs from different origins to default browser without leaving the window', () => {
    expect(navigationAction('https://github.com/', app)).toBe('external');
    expect(navigationAction('http://127.0.0.1:9999/', app)).toBe('external');
    expect(navigationAction('http://localhost:4720/', app)).toBe('external');
  });

  it('does not navigate to other types of URLs', () => {
    expect(navigationAction('file:///etc/passwd', app)).toBe('block');
    expect(navigationAction('javascript:alert(1)', app)).toBe('block');
  });
});

describe('isAllowedPermission', () => {
  it('allows clipboard write only through screen copy button', () => {
    expect(isAllowedPermission('clipboard-sanitized-write')).toBe(true);
    expect(isAllowedPermission('clipboard-read')).toBe(false);
    expect(isAllowedPermission('media')).toBe(false);
    expect(isAllowedPermission('notifications')).toBe(false);
    expect(isAllowedPermission('geolocation')).toBe(false);
    expect(isAllowedPermission('openExternal')).toBe(false);
  });
});
