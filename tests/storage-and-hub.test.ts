import { describe, expect, it } from 'vitest';
import { DevPulseHub, type HubSocket } from '../src/cli/hub';
import type { DevPulseEnvelope, RemoteAction, SessionInfo } from '../src/core/protocol';
import type { ActionHandler, PluginContext } from '../src/core/types';
import { createAsyncStorageAdapter, storagePlugin } from '../src/plugins/storage';

class FakeHubSocket implements HubSocket {
  readyState = 1;
  sent: string[] = [];

  send(data: string): void {
    this.sent.push(data);
  }
}

describe('storagePlugin', () => {
  it('syncs and mutates storage entries via remote actions', async () => {
    const store = new Map<string, string>([['theme', 'dark']]);
    const handlers = new Map<RemoteAction['type'], ActionHandler>();
    const sentEvents: unknown[] = [];

    const adapter = createAsyncStorageAdapter({
      getAllKeys: async () => Array.from(store.keys()),
      getItem: async (key) => store.get(key) ?? null,
      setItem: async (key, value) => {
        store.set(key, value);
      },
      removeItem: async (key) => {
        store.delete(key);
      },
      clear: async () => {
        store.clear();
      },
    });

    const context: PluginContext = {
      send: (_type, payload) => sentEvents.push(payload),
      onAction: (type, handler) => {
        handlers.set(type, handler);
        return () => handlers.delete(type);
      },
      registerCommand: () => () => undefined,
      getSessionInfo: () => ({
        sessionId: 's1',
        appName: 'App',
        platform: 'ios',
        connectedAt: 0,
      }),
      isConnected: () => true,
    };

    storagePlugin({ adapter, syncOnConnect: false }).setup(context);

    await handlers.get('storage.set')?.({ type: 'storage.set', key: 'token', value: 'xyz' });
    expect(store.get('token')).toBe('xyz');

    await handlers.get('storage.remove')?.({ type: 'storage.remove', key: 'theme' });
    expect(store.has('theme')).toBe(false);
    expect(sentEvents.length).toBeGreaterThanOrEqual(2);
  });
});

describe('DevPulseHub', () => {
  it('routes device events, replays history to dashboards, and forwards actions', () => {
    const hub = new DevPulseHub();
    const deviceSocket = new FakeHubSocket();
    const dashboardSocket = new FakeHubSocket();

    const session: SessionInfo = {
      sessionId: 'sess_1',
      appName: 'ShopApp',
      platform: 'android',
      connectedAt: 1000,
    };

    hub.handleMessage(deviceSocket, JSON.stringify({ kind: 'hello', role: 'device', session }));

    const envelope: DevPulseEnvelope = {
      id: 'evt_1',
      type: 'log',
      timestamp: 1001,
      sessionId: 'sess_1',
      payload: { level: 'log', message: 'App started', args: ['App started'] },
    };
    hub.handleMessage(deviceSocket, JSON.stringify({ kind: 'event', envelope }));

    hub.handleMessage(dashboardSocket, JSON.stringify({ kind: 'hello', role: 'dashboard' }));
    const dashboardMsgs = dashboardSocket.sent.map((raw) => JSON.parse(raw));
    expect(dashboardMsgs[0].kind).toBe('sessions');
    expect(dashboardMsgs[0].sessions).toHaveLength(1);
    expect(dashboardMsgs[1].kind).toBe('history');
    expect(dashboardMsgs[1].events[0].id).toBe('evt_1');

    hub.handleMessage(
      dashboardSocket,
      JSON.stringify({
        kind: 'action',
        targetSessionId: 'sess_1',
        action: { type: 'storage.list' },
      }),
    );

    const forwarded = JSON.parse(deviceSocket.sent[0]!);
    expect(forwarded.kind).toBe('action');
    expect(forwarded.action.type).toBe('storage.list');
  });
});
