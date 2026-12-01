import { describe, expect, it } from 'vitest';
import type { DevPulseEventType, NetworkRequestPayload } from '../src/core/protocol';
import type { PluginContext } from '../src/core/types';
import {
  buildCurlCommand,
  extractGraphqlOperation,
  networkPlugin,
  normalizeHeaders,
  shouldIgnoreUrl,
} from '../src/plugins/network';

describe('network helpers', () => {
  it('redacts sensitive headers case-insensitively', () => {
    const headers = normalizeHeaders(
      {
        Authorization: 'Bearer secret-token',
        'Content-Type': 'application/json',
        'X-API-KEY': '12345',
      },
      new Set(['authorization', 'x-api-key']),
    );

    expect(headers.Authorization).toBe('[REDACTED]');
    expect(headers['X-API-KEY']).toBe('[REDACTED]');
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('detects ignored URLs and GraphQL operations', () => {
    expect(shouldIgnoreUrl('http://localhost:8081/symbolicate', [/\/symbolicate\b/])).toBe(true);
    expect(shouldIgnoreUrl('https://api.example.com/graphql', [/\/symbolicate\b/])).toBe(false);
    expect(extractGraphqlOperation({ operationName: 'GetUserProfile' })).toBe('GetUserProfile');
    expect(extractGraphqlOperation({ query: 'mutation UpdateSettings { ok }' })).toBe(
      'UpdateSettings',
    );
  });

  it('builds a valid cURL command', () => {
    const curl = buildCurlCommand({
      method: 'post',
      url: 'https://api.example.com/items',
      headers: { 'Content-Type': 'application/json' },
      body: { name: 'Book' },
    });

    expect(curl).toContain("curl -X POST 'https://api.example.com/items'");
    expect(curl).toContain("-H 'Content-Type: application/json'");
    expect(curl).toContain('--data-raw \'{"name":"Book"}\'');
  });
});

describe('networkPlugin fetch interception', () => {
  it('captures start and complete events and restores fetch on cleanup', async () => {
    const originalFetch = globalThis.fetch;
    const events: Array<{ type: DevPulseEventType; payload: unknown }> = [];

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const fakeContext: PluginContext = {
      send: (type, payload) => events.push({ type, payload }),
      onAction: () => () => undefined,
      registerCommand: () => () => undefined,
      getSessionInfo: () => ({
        sessionId: 's1',
        appName: 'App',
        platform: 'ios',
        connectedAt: 0,
      }),
      isConnected: () => true,
    };

    const cleanup = networkPlugin({ captureXhr: false }).setup(fakeContext) as () => void;

    const res = await globalThis.fetch('https://api.example.com/users', {
      method: 'POST',
      headers: { Authorization: 'Bearer abc' },
      body: JSON.stringify({ role: 'admin' }),
    });
    expect(await res.json()).toEqual({ ok: true });

    expect(events).toHaveLength(2);
    const start = events[0]!.payload as NetworkRequestPayload;
    const complete = events[1]!.payload as NetworkRequestPayload;
    expect(start.phase).toBe('start');
    expect(start.headers.Authorization).toBe('[REDACTED]');
    expect(complete.phase).toBe('complete');
    expect(complete.status).toBe(200);
    expect(complete.responseBody).toEqual({ ok: true });

    cleanup();
    globalThis.fetch = originalFetch;
  });
});
