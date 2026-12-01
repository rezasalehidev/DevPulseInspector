import type { StorageEntry, StorageSyncPayload } from '../core/protocol';
import type { DevPulsePlugin, PluginContext } from '../core/types';

export interface StorageAdapter {
  name?: string;
  getAllKeys(): Promise<readonly string[]> | readonly string[];
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
  multiGet?(keys: readonly string[]): Promise<readonly [string, string | null][]>;
  clear?(): Promise<void> | void;
}

export interface StoragePluginOptions {
  adapter: StorageAdapter;
  syncOnConnect?: boolean;
}

export interface AsyncStorageLike {
  getAllKeys(): Promise<readonly string[]>;
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  multiGet?(keys: readonly string[]): Promise<readonly [string, string | null][]>;
  clear?(): Promise<void>;
}

export interface MmkvLike {
  getAllKeys(): string[];
  getString(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
  clearAll?(): void;
}

export function createAsyncStorageAdapter(
  asyncStorage: AsyncStorageLike,
  name = 'AsyncStorage',
): StorageAdapter {
  return {
    name,
    getAllKeys: () => asyncStorage.getAllKeys(),
    getItem: (key) => asyncStorage.getItem(key),
    setItem: (key, value) => asyncStorage.setItem(key, value),
    removeItem: (key) => asyncStorage.removeItem(key),
    multiGet: asyncStorage.multiGet ? (keys) => asyncStorage.multiGet!(keys) : undefined,
    clear: asyncStorage.clear ? () => asyncStorage.clear!() : undefined,
  };
}

export function createMmkvAdapter(mmkv: MmkvLike, name = 'MMKV'): StorageAdapter {
  return {
    name,
    getAllKeys: () => mmkv.getAllKeys(),
    getItem: (key) => mmkv.getString(key) ?? null,
    setItem: (key, value) => mmkv.set(key, value),
    removeItem: (key) => mmkv.delete(key),
    clear: mmkv.clearAll ? () => mmkv.clearAll!() : undefined,
  };
}

async function readAllEntries(adapter: StorageAdapter): Promise<StorageEntry[]> {
  const keys = await adapter.getAllKeys();
  if (keys.length === 0) {
    return [];
  }

  if (adapter.multiGet) {
    const pairs = await adapter.multiGet(keys);
    return pairs.map(([key, value]) => ({ key, value }));
  }

  const entries: StorageEntry[] = [];
  for (const key of keys) {
    const value = await adapter.getItem(key);
    entries.push({ key, value });
  }
  return entries;
}

async function publishSnapshot(context: PluginContext, adapter: StorageAdapter): Promise<void> {
  const adapterName = adapter.name ?? 'Storage';
  try {
    const entries = await readAllEntries(adapter);
    context.send<StorageSyncPayload>('storage', {
      kind: 'snapshot',
      adapterName,
      entries,
    });
  } catch (err) {
    context.send<StorageSyncPayload>('storage', {
      kind: 'error',
      adapterName,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
  }
}

export function storagePlugin(options: StoragePluginOptions): DevPulsePlugin {
  const { adapter, syncOnConnect = true } = options;
  const adapterName = adapter.name ?? 'Storage';

  return {
    name: 'storage',
    setup(context) {
      if (syncOnConnect) {
        void publishSnapshot(context, adapter);
      }

      const unsubList = context.onAction('storage.list', async () => {
        await publishSnapshot(context, adapter);
      });

      const unsubSet = context.onAction('storage.set', async (action) => {
        if (action.type !== 'storage.set') return;
        await adapter.setItem(action.key, action.value);
        context.send<StorageSyncPayload>('storage', {
          kind: 'updated',
          adapterName,
          key: action.key,
        });
        await publishSnapshot(context, adapter);
      });

      const unsubRemove = context.onAction('storage.remove', async (action) => {
        if (action.type !== 'storage.remove') return;
        await adapter.removeItem(action.key);
        context.send<StorageSyncPayload>('storage', {
          kind: 'removed',
          adapterName,
          key: action.key,
        });
        await publishSnapshot(context, adapter);
      });

      const unsubClear = context.onAction('storage.clear', async () => {
        if (adapter.clear) {
          await adapter.clear();
        } else {
          const keys = await adapter.getAllKeys();
          for (const key of keys) {
            await adapter.removeItem(key);
          }
        }
        context.send<StorageSyncPayload>('storage', {
          kind: 'cleared',
          adapterName,
          entries: [],
        });
      });

      return () => {
        unsubList();
        unsubSet();
        unsubRemove();
        unsubClear();
      };
    },
  };
}
