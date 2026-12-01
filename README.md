# react-native-devpulse

[![npm version](https://img.shields.io/npm/v/react-native-devpulse.svg)](https://www.npmjs.com/package/react-native-devpulse)
[![license](https://img.shields.io/npm/l/react-native-devpulse.svg)](./LICENSE)
[![node](https://img.shields.io/node/v/react-native-devpulse.svg)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178c6.svg)](https://www.typescriptlang.org/)

**Zero-native-dependency developer tools for React Native & Expo.**  
Stream network traffic, inspect React element trees & layout bounds, view console logs and global errors, edit AsyncStorage/MMKV keys, monitor JS FPS, track state stores, and run custom debug commands from a local dark-mode browser dashboard.

> Works with **Bare React Native**, **Expo Go**, and **Expo Dev Client** — no native Pods, Gradle changes, or desktop Electron app required.

---

## Table of Contents

- [Features](#features)
- [How It Works](#how-it-works)
- [Requirements](#requirements)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [Feature Guides](#feature-guides)
  - [Network Inspector](#network-inspector)
  - [Element & Layout Inspector](#element--layout-inspector)
  - [Console & Error Capture](#console--error-capture)
  - [Storage Inspector (AsyncStorage & MMKV)](#storage-inspector-asyncstorage--mmkv)
  - [State Tracking (Zustand & Redux)](#state-tracking-zustand--redux)
  - [Performance & Benchmarks](#performance--benchmarks)
  - [Custom Commands](#custom-commands)
  - [Building a Custom Plugin](#building-a-custom-plugin)
- [Production Safety](#production-safety)
- [CLI Reference](#cli-reference)
- [Configuration Reference](#configuration-reference)
- [Troubleshooting](#troubleshooting)
- [Development & Publishing](#development--publishing)
- [License](#license)

---

## Features

| Tool | Capabilities |
| :--- | :--- |
| **Network Inspector** | Intercepts `fetch` & `XMLHttpRequest`, redacts auth headers (`Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key`), detects GraphQL operations, formats JSON payloads, exports **cURL**, and supports **Replay** from the browser. |
| **Element Inspector** | Pure-JS React Fiber tree browser + **Touch-to-Inspect** overlay on the device, layout box metrics (`x`, `y`, `width`, `height`), source file/line metadata, and live style overrides. |
| **Console & Errors** | Hooks `console.debug`, `log`, `info`, `warn`, `error` (while keeping Metro logs intact) plus React Native `ErrorUtils` global JS error capture. Safe serialization for circular references, `Error`, `Map`, `Set`, `BigInt`, and `Symbol`. |
| **Storage Inspector** | Live key/value browser & editor with adapters for `@react-native-async-storage/async-storage`, `react-native-mmkv`, or any custom `StorageAdapter`. |
| **State & Perf** | Track Zustand or Redux state snapshots, measure multi-step benchmarks, and view a live JS-thread FPS sparkline & dropped-frame count. |
| **Custom Commands** | Register interactive commands with typed arguments in your app and trigger them with one click from the dashboard. |
| **Multi-Device Hub** | Connect iOS Simulator, Android Emulator, and physical devices simultaneously and switch sessions from the dashboard header. |

---

## How It Works

```text
┌───────────────────────────────┐        ws://<host>:9090/ws        ┌─────────────────────────────┐
│  React Native / Expo App      │ ────────────────────────────────► │  DevPulse CLI Hub (Node)    │
│  • setupDevPulse(...)         │                                   │  • Multi-session WS router  │
│  • <DevPulseInspectorRoot>    │ ◄──────────────────────────────── │  • 1000-event ring history  │
└───────────────────────────────┘   remote actions (inspect/replay) └──────────────┬──────────────┘
                                                                                   │
                                                                      http://localhost:9090
                                                                                   ▼
                                                                    ┌─────────────────────────────┐
                                                                    │  DevPulse Web Dashboard     │
                                                                    │  Timeline • Network • Tree  │
                                                                    │  Storage • State • Commands │
                                                                    └─────────────────────────────┘
```

Events emitted before the CLI starts are buffered in a bounded in-memory ring buffer (default `500` events) and automatically flushed once the WebSocket connects.

---

## Requirements

- **Node.js** `>= 18.18.0` (for running the CLI dashboard)
- **React** `>= 18.0.0`
- **React Native** `>= 0.72.0` (or any compatible Expo SDK)

---

## Installation

Install as a dev dependency in your React Native or Expo project:

```bash
# pnpm (recommended)
pnpm add -D react-native-devpulse

# npm
npm install -D react-native-devpulse

# yarn
yarn add -D react-native-devpulse
```

---

## Quick Start

### 1. Start the DevPulse CLI Dashboard

```bash
pnpm exec devpulse
# or: npx devpulse
```

This launches the local WebSocket hub and opens the web dashboard at `http://localhost:9090`.

### 2. Initialize DevPulse in Your App

Create `src/devpulse.ts` and import it once at the top of your entry file (`index.js`, `index.ts`, or `App.tsx`):

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createAsyncStorageAdapter,
  setupDevPulse,
} from 'react-native-devpulse';

export const devPulse = setupDevPulse({
  appName: 'MyApp',
  storage: createAsyncStorageAdapter(AsyncStorage),
});
```

### 3. Enable Element & Layout Inspection (Optional)

Wrap your root UI with `<DevPulseInspectorRoot>` in `App.tsx`:

```tsx
import React from 'react';
import { DevPulseInspectorRoot } from 'react-native-devpulse';
import './src/devpulse';

export default function App() {
  return (
    <DevPulseInspectorRoot>
      <RootNavigator />
    </DevPulseInspectorRoot>
  );
}
```

> In production (`__DEV__ === false`), `setupDevPulse` returns a no-op client and `<DevPulseInspectorRoot>` renders `{children}` directly with zero overlay or overhead.

---

## Feature Guides

### Network Inspector

Enabled by default in `setupDevPulse`. Customize URL filtering, header redaction, and body truncation:

```ts
setupDevPulse({
  appName: 'MyApp',
  network: {
    ignoreUrls: ['/healthcheck', /analytics\.example\.com/],
    redactHeaders: ['authorization', 'cookie', 'x-api-key', 'x-session-token'],
    maxBodyLength: 16384,
    captureFetch: true,
    captureXhr: true,
  },
});
```

In the dashboard **Network** tab you can:
- Filter by HTTP method (`GET`, `POST`, `PUT`, `DELETE`), errors, URL, status code, or GraphQL operation name.
- Inspect **Overview**, **Headers**, **Request Body**, and **Response Body**.
- Click **Copy cURL** to copy a reproducible shell command.
- Click **Replay** to re-execute the request directly from the connected device.

---

### Element & Layout Inspector

When your app is wrapped in `<DevPulseInspectorRoot>`:

1. Open the **Inspector** tab in the web dashboard.
2. Click **Refresh Tree** to browse the React component & host-view hierarchy (`<HomeScreen>`, `<View>`, `<Text>`, etc.), props, computed flattened styles, and `_debugSource` file/line metadata.
3. Click **Touch to Inspect: OFF** to enable the interactive overlay on your phone/simulator, then tap any element on screen to highlight its bounding box and jump straight to it in the tree.
4. Use **Live Style Override** in the right pane to tweak style properties (e.g. `backgroundColor: "#38bdf8"`, `padding: 16`) in real time.

> **Note on Fabric (New Architecture):** Tree inspection, `measureInWindow` hit-testing, props, and computed styles work across Paper and Fabric. Live style overrides rely on `setNativeProps` when exposed by the host view.

---

### Console & Error Capture

`console.debug`, `console.log`, `console.info`, `console.warn`, and `console.error` are automatically forwarded to the **Timeline** tab while preserving normal Metro/Xcode/Logcat output. Global uncaught JS errors are captured via React Native's `ErrorUtils`.

You can also emit structured logs directly:

```ts
devPulse.log('User logged in', { id: 42, plan: 'pro' });
devPulse.info('Sync completed');
devPulse.warn('Cache miss for key', cacheKey);
devPulse.error(new Error('Payment failed'));
devPulse.sendCustom('navigation:route', { screen: 'Checkout' });
```

To customize console levels or disable global error hooking:

```ts
setupDevPulse({
  console: {
    levels: ['log', 'warn', 'error'],
    captureUnhandledErrors: true,
  },
});
```

---

### Storage Inspector (AsyncStorage & MMKV)

Pass an adapter to `setupDevPulse` to browse, search, edit, create, and delete keys live from the **Storage** tab.

**AsyncStorage:**

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStorageAdapter, setupDevPulse } from 'react-native-devpulse';

setupDevPulse({
  storage: createAsyncStorageAdapter(AsyncStorage),
});
```

**MMKV (`react-native-mmkv`):**

```ts
import { MMKV } from 'react-native-mmkv';
import { createMmkvAdapter, setupDevPulse } from 'react-native-devpulse';

const mmkv = new MMKV();

setupDevPulse({
  storage: createMmkvAdapter(mmkv),
});
```

**Custom Storage Engine:** implement `StorageAdapter` (`getAllKeys`, `getItem`, `setItem`, `removeItem`, optional `multiGet` and `clear`).

---

### State Tracking (Zustand & Redux)

**Zustand (or any store with `getState()` and `subscribe()`):**

```ts
import { trackStore } from 'react-native-devpulse';
import { devPulse } from './devpulse';
import { useAuthStore } from './stores/auth';

trackStore(devPulse, 'authStore', useAuthStore);
```

**Redux:**

```ts
import { createReduxDevPulseMiddleware } from 'react-native-devpulse';
import { devPulse } from './devpulse';

const devPulseMiddleware = createReduxDevPulseMiddleware(devPulse, 'redux');
```

---

### Performance & Benchmarks

JS thread FPS (`requestAnimationFrame` sampling) is enabled by default and appears in the top header and **State & Perf** tab. You can also measure multi-step operations:

```ts
const bench = devPulse.benchmark('app-startup');
await loadConfig();
bench.step('load-config');
await hydrateAuth();
bench.step('hydrate-auth');
bench.stop();
```

---

### Custom Commands

Register actions in your app that appear as runnable cards in the **Commands** tab:

```ts
const unregister = devPulse.registerCommand({
  id: 'seed-cart',
  title: 'Seed Demo Cart',
  description: 'Adds sample items to the shopping cart',
  args: [
    { name: 'itemCount', type: 'number', defaultValue: 3 },
  ],
  handler: async (args) => {
    const count = Number(args?.itemCount ?? 1);
    await addDemoItems(count);
    return { added: count };
  },
});
```

---

### Building a Custom Plugin

If you prefer manual composition instead of `setupDevPulse`, use `createDevPulseClient` and `DevPulsePlugin`:

```ts
import { createDevPulseClient, networkPlugin, type DevPulsePlugin } from 'react-native-devpulse';

const featureFlagPlugin: DevPulsePlugin = {
  name: 'feature-flags',
  setup(context) {
    const unsub = context.registerCommand({
      id: 'toggle-flag',
      title: 'Toggle Beta Flag',
      handler: () => ({ beta: true }),
    });
    context.send('custom', { name: 'flags:ready', data: { beta: false } });
    return () => unsub();
  },
};

export const devPulse = createDevPulseClient({ appName: 'MyApp' })
  .use(networkPlugin())
  .use(featureFlagPlugin)
  .connect();
```

---

## Production Safety

1. **Automatic `__DEV__` guard:** `setupDevPulse()` and `DevPulseClient` disable themselves when `__DEV__` is `false` (or `NODE_ENV === 'production'`).
2. **Zero-bundle-footprint subpath:** For strict production bundles, you can alias `react-native-devpulse` to `react-native-devpulse/noop` in release builds or conditionally import:

```ts
import type { DevPulseApi } from 'react-native-devpulse';

export const devPulse: DevPulseApi = __DEV__
  ? require('react-native-devpulse').setupDevPulse({ appName: 'MyApp' })
  : require('react-native-devpulse/noop').devPulse;
```

---

## CLI Reference

```bash
devpulse [options]
# alias: rn-devpulse [options]
```

| Option | Default | Description |
| :--- | :--- | :--- |
| `-p, --port <number>` | `9090` | Port for the HTTP dashboard and `/ws` WebSocket server |
| `--host <address>` | `0.0.0.0` | Network interface to bind |
| `--no-open` | `false` | Do not automatically launch the browser on startup |
| `-h, --help` | — | Print CLI help |

---

## Configuration Reference

`setupDevPulse(options)` accepts:

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `appName` | `string` | `'ReactNativeApp'` | Display name shown in the dashboard device picker |
| `host` | `string` | Auto-detected | Override WebSocket host (auto-detects Metro IP, `10.0.2.2` on Android, `localhost` on iOS) |
| `port` | `number` | `9090` | WebSocket port matching the CLI `--port` |
| `enabled` | `boolean` | `__DEV__` | Force enable/disable telemetry |
| `maxQueueSize` | `number` | `500` | Offline event ring buffer capacity |
| `reconnectDelayMs` | `number` | `1000` | Initial WebSocket reconnect delay |
| `maxReconnectDelayMs` | `number` | `15000` | Maximum exponential backoff delay |
| `network` | `boolean \| NetworkPluginOptions` | `true` | Configure or disable network interception |
| `console` | `boolean \| ConsolePluginOptions` | `true` | Configure or disable console/error capture |
| `inspector` | `boolean` | `true` | Enable or disable element inspector bridge |
| `performance` | `boolean \| PerformancePluginOptions` | `true` | Configure or disable JS FPS monitor |
| `storage` | `StorageAdapter` | `undefined` | Storage adapter (`createAsyncStorageAdapter` / `createMmkvAdapter`) |
| `plugins` | `DevPulsePlugin[]` | `[]` | Additional custom plugins |

---

## Troubleshooting

- **Android Emulator cannot connect to `localhost`:** `DevPulseClient` automatically uses `10.0.2.2` when `Platform.OS === 'android'` and no Metro LAN IP is present. If you use USB debugging on a physical Android device, run:
  ```bash
  adb reverse tcp:9090 tcp:9090
  ```
- **Physical Device on Wi-Fi:** Ensure your phone and computer are on the same Wi-Fi network and port `9090` is allowed through your firewall. The CLI prints your LAN URL on startup (`Network: http://192.168.x.x:9090`). You can also pass `host: '192.168.x.x'` explicitly to `setupDevPulse`.
- **Element Inspector tree is empty:** Make sure your app root is wrapped in `<DevPulseInspectorRoot>` and click **Refresh Tree** in the Inspector tab.

---

## Development & Publishing

```bash
# Install dependencies
pnpm install

# Run static typecheck, unit tests, and production build
pnpm run typecheck
pnpm run test
pnpm run build

# Verify npm package contents
pnpm pack --dry-run

# Publish to npm
pnpm publish --access public
```

---

## License

[MIT](./LICENSE)
