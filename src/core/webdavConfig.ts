import type { WebDavConfig } from '@/types';

/**
 * Pure zero-dependency check kept separate from syncEngine/webdavClient so
 * cold WebDAV sync code stays out of the initial entry bundle.
 */
export function isWebDavConfigured(config: WebDavConfig): boolean {
  return Boolean(
    config.enabled &&
      config.baseUrl.trim() &&
      config.username.trim() &&
      config.password.length > 0
  );
}
