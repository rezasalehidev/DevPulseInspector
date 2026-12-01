import { DevPulseClient, createDevPulseClient } from './core/client';
import type { DevPulseApi, DevPulseConfig, DevPulsePlugin } from './core/types';
import { createNoopDevPulseClient } from './noop';
import { consolePlugin, type ConsolePluginOptions } from './plugins/console';
import {
  DevPulseInspectorRoot,
  inspectorBridge,
  inspectorPlugin,
  type DevPulseInspectorRootProps,
} from './plugins/inspector';
import { networkPlugin, type NetworkPluginOptions } from './plugins/network';
import { performancePlugin, type PerformancePluginOptions } from './plugins/performance';
import { createReduxDevPulseMiddleware, trackStore, type SubscribableStore } from './plugins/state';
import {
  createAsyncStorageAdapter,
  createMmkvAdapter,
  storagePlugin,
  type AsyncStorageLike,
  type MmkvLike,
  type StorageAdapter,
} from './plugins/storage';

export interface SetupDevPulseOptions extends DevPulseConfig {
  network?: boolean | NetworkPluginOptions;
  console?: boolean | ConsolePluginOptions;
  inspector?: boolean;
  performance?: boolean | PerformancePluginOptions;
  storage?: StorageAdapter | AsyncStorageLike;
}

function isStorageAdapter(candidate: StorageAdapter | AsyncStorageLike): candidate is StorageAdapter {
  return 'getAllKeys' in candidate && 'getItem' in candidate;
}

function isDevEnvironment(enabledOverride?: boolean): boolean {
  if (typeof enabledOverride === 'boolean') {
    return enabledOverride;
  }
  const devFlag = (globalThis as { __DEV__?: boolean }).__DEV__;
  if (typeof devFlag === 'boolean') {
    return devFlag;
  }
  const nodeEnv = (globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env
    ?.NODE_ENV;
  return nodeEnv !== 'production';
}

export function setupDevPulse(options: SetupDevPulseOptions = {}): DevPulseApi {
  if (!isDevEnvironment(options.enabled)) {
    return createNoopDevPulseClient();
  }

  const plugins: DevPulsePlugin[] = [...(options.plugins ?? [])];

  if (options.network !== false) {
    plugins.push(networkPlugin(typeof options.network === 'object' ? options.network : undefined));
  }
  if (options.console !== false) {
    plugins.push(consolePlugin(typeof options.console === 'object' ? options.console : undefined));
  }
  if (options.inspector !== false) {
    plugins.push(inspectorPlugin(inspectorBridge));
  }
  if (options.performance !== false) {
    plugins.push(
      performancePlugin(typeof options.performance === 'object' ? options.performance : undefined),
    );
  }
  if (options.storage && isStorageAdapter(options.storage)) {
    plugins.push(storagePlugin({ adapter: options.storage }));
  }

  const client = createDevPulseClient({
    ...options,
    plugins,
  });
  return client.connect();
}

export {
  DevPulseClient,
  createDevPulseClient,
  createNoopDevPulseClient,
  DevPulseInspectorRoot,
  inspectorBridge,
  inspectorPlugin,
  networkPlugin,
  consolePlugin,
  performancePlugin,
  storagePlugin,
  createAsyncStorageAdapter,
  createMmkvAdapter,
  trackStore,
  createReduxDevPulseMiddleware,
};

export type {
  AsyncStorageLike,
  ConsolePluginOptions,
  DevPulseApi,
  DevPulseConfig,
  DevPulseInspectorRootProps,
  DevPulsePlugin,
  MmkvLike,
  NetworkPluginOptions,
  PerformancePluginOptions,
  StorageAdapter,
  SubscribableStore,
};

export type * from './core/protocol';
export type {
  ActionHandler,
  BenchmarkHandle,
  CommandSpec,
  PluginContext,
  WebSocketFactory,
  WebSocketLike,
} from './core/types';
