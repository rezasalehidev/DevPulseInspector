import { describe, expect, it } from 'vitest';
import { createDevPulseClient } from '../src/core/client';
import { extractHostnameFromUrl, resolveDevHost } from '../src/core/host';
import type { WebSocketLike } from '../src/core/types';
import { createNoopDevPulseClient } from '../src/noop';

class MockWebSocket implements WebSocketLike {
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  sent: string[] = [];

  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  receive(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.({});
  }
}

describe('host resolution', () => {
  it('extracts LAN IP from Metro scriptURL when present', () => {
    expect(extractHostnameFromUrl('http://192.168.1.44:8081/index.bundle?platform=ios')).toBe(
      '192.168.1.44',
    );
    expect(extractHostnameFromUrl('http://localhost:8081/index.bundle')).toBeUndefined();
  });

  it('falls back to 10.0.2.2 on Android and localhost on iOS', () => {
    expect(resolveDevHost({ platformOS: 'android' })).toBe('10.0.2.2');
    expect(resolveDevHost({ platformOS: 'ios' })).toBe('localhost');
    expect(
      resolveDevHost({
        platformOS: 'android',
        scriptUrl: 'http://192.168.0.15:8081/index.bundle',
      }),
    ).toBe('192.168.0.15');
  });
});

describe('DevPulseClient', () => {
  it('queues offline logs and flushes them after WebSocket connects', () => {
    const mockSocket = new MockWebSocket();
    const client = createDevPulseClient({
      appName: 'TestApp',
      enabled: true,
      webSocketFactory: () => mockSocket,
    });

    client.log('queued message', { count: 1 });
    client.connect();
    expect(mockSocket.sent).toHaveLength(0);

    mockSocket.open();

    const messages = mockSocket.sent.map((raw) => JSON.parse(raw));
    expect(messages[0].kind).toBe('hello');
    expect(messages[0].session.appName).toBe('TestApp');
    expect(messages[1].kind).toBe('event');
    expect(messages[1].envelope.type).toBe('log');
    expect(messages[1].envelope.payload.message).toContain('queued message');

    client.disconnect();
  });

  it('executes registered commands and sends back command result', async () => {
    const mockSocket = new MockWebSocket();
    const client = createDevPulseClient({
      enabled: true,
      webSocketFactory: () => mockSocket,
    });

    client.registerCommand({
      id: 'reset-cache',
      title: 'Reset Cache',
      handler: (args) => ({ cleared: true, scope: args?.scope ?? 'all' }),
    });

    client.connect();
    mockSocket.open();

    mockSocket.receive({
      kind: 'action',
      targetSessionId: client.getSessionInfo().sessionId,
      action: {
        type: 'command.execute',
        commandId: 'reset-cache',
        args: { scope: 'images' },
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 10));

    const resultMsg = mockSocket.sent
      .map((raw) => JSON.parse(raw))
      .find((msg) => msg.kind === 'event' && msg.envelope.payload?.kind === 'result');

    expect(resultMsg.envelope.payload).toEqual({
      kind: 'result',
      commandId: 'reset-cache',
      ok: true,
      output: { cleared: true, scope: 'images' },
    });

    client.disconnect();
  });

  it('provides a safe no-op client for production builds', () => {
    const noop = createNoopDevPulseClient();
    expect(noop.isConnected()).toBe(false);
    expect(() => {
      noop.connect().log('hello');
      const bench = noop.benchmark('boot');
      bench.step('init');
      bench.stop();
      noop.disconnect();
    }).not.toThrow();
  });
});
