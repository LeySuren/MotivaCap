import type { StorageAdapter } from './StorageAdapter';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

let singletonAdapter: StorageAdapter | null = null;
let loadingAdapter: Promise<StorageAdapter> | null = null;

/**
 * Dynamically loads only the active platform's storage adapter so native Tauri builds
 * never parse IndexedDB (`idb`) at cold start and Web builds never load Tauri SQLite.
 */
export async function loadStorageAdapter(): Promise<StorageAdapter> {
  if (singletonAdapter) return singletonAdapter;
  if (!loadingAdapter) {
    loadingAdapter = (async () => {
      if (isTauriRuntime()) {
        const { TauriStorageAdapter } = await import('./tauriAdapter');
        singletonAdapter = new TauriStorageAdapter();
      } else {
        const { WebStorageAdapter } = await import('./webAdapter');
        singletonAdapter = new WebStorageAdapter();
      }
      return singletonAdapter;
    })();
  }
  return loadingAdapter;
}

export { type StorageAdapter, DEFAULT_SETTINGS, DEFAULT_GRAPH_STATE } from './StorageAdapter';
