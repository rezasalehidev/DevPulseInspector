import { createUniqueId } from '../core/client';
import type { NetworkRequestPayload } from '../core/protocol';
import { safeSerialize } from '../core/serialize';
import type { DevPulsePlugin, PluginContext } from '../core/types';

export const DEFAULT_MAX_BODY_LENGTH = 16384;
export const DEFAULT_REDACT_HEADERS = ['authorization', 'cookie', 'set-cookie', 'x-api-key'];
const DEFAULT_IGNORE_PATTERNS: RegExp[] = [/\/symbolicate\b/, /hot-update/, /\/ws$/];

export interface NetworkPluginOptions {
  ignoreUrls?: Array<string | RegExp>;
  redactHeaders?: string[];
  maxBodyLength?: number;
  captureFetch?: boolean;
  captureXhr?: boolean;
}

interface NormalizedNetworkOptions {
  ignorePatterns: Array<string | RegExp>;
  redactSet: Set<string>;
  maxBodyLength: number;
  captureFetch: boolean;
  captureXhr: boolean;
}

function normalizeOptions(options?: NetworkPluginOptions): NormalizedNetworkOptions {
  const redactList = options?.redactHeaders ?? DEFAULT_REDACT_HEADERS;
  return {
    ignorePatterns: [...DEFAULT_IGNORE_PATTERNS, ...(options?.ignoreUrls ?? [])],
    redactSet: new Set(redactList.map((header) => header.toLowerCase())),
    maxBodyLength: options?.maxBodyLength ?? DEFAULT_MAX_BODY_LENGTH,
    captureFetch: options?.captureFetch ?? true,
    captureXhr: options?.captureXhr ?? true,
  };
}

export function shouldIgnoreUrl(url: string, patterns: Array<string | RegExp>): boolean {
  for (const pattern of patterns) {
    if (typeof pattern === 'string') {
      if (url.includes(pattern)) return true;
    } else if (pattern.test(url)) {
      return true;
    }
  }
  return false;
}

interface HeadersWithForEach {
  forEach(callback: (value: string, key: string) => void): void;
}

export function normalizeHeaders(
  rawHeaders: unknown,
  redactSet: Set<string>,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!rawHeaders) {
    return result;
  }

  const assignHeader = (key: string, value: string) => {
    const lower = key.toLowerCase();
    result[key] = redactSet.has(lower) ? '[REDACTED]' : value;
  };

  if (typeof (rawHeaders as HeadersWithForEach).forEach === 'function' && !Array.isArray(rawHeaders)) {
    (rawHeaders as HeadersWithForEach).forEach((value, key) => assignHeader(key, value));
    return result;
  }

  if (Array.isArray(rawHeaders)) {
    for (const pair of rawHeaders) {
      if (Array.isArray(pair) && pair.length >= 2) {
        assignHeader(String(pair[0]), String(pair[1]));
      }
    }
    return result;
  }

  if (typeof rawHeaders === 'object') {
    for (const [key, value] of Object.entries(rawHeaders as Record<string, unknown>)) {
      if (value !== undefined) {
        assignHeader(key, String(value));
      }
    }
  }
  return result;
}

export function parseBodyPreview(rawBody: unknown, maxLength: number): unknown {
  if (rawBody === undefined || rawBody === null) {
    return undefined;
  }
  if (typeof rawBody === 'string') {
    const trimmed = rawBody.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return safeSerialize(JSON.parse(trimmed));
      } catch {
        // Fallback to string preview below.
      }
    }
    if (rawBody.length > maxLength) {
      return `${rawBody.slice(0, maxLength)}… [truncated ${rawBody.length - maxLength} chars]`;
    }
    return rawBody;
  }
  return safeSerialize(rawBody);
}

export function extractGraphqlOperation(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) {
    return undefined;
  }
  const record = body as Record<string, unknown>;
  if (typeof record.operationName === 'string' && record.operationName.length > 0) {
    return record.operationName;
  }
  if (typeof record.query === 'string') {
    const match = /\b(?:query|mutation|subscription)\s+([A-Za-z0-9_]+)/.exec(record.query);
    return match?.[1];
  }
  return undefined;
}

export function buildCurlCommand(req: {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
}): string {
  const parts = [`curl -X ${req.method.toUpperCase()} '${req.url.replace(/'/g, "'\\''")}'`];
  if (req.headers) {
    for (const [key, value] of Object.entries(req.headers)) {
      parts.push(`-H '${key}: ${value.replace(/'/g, "'\\''")}'`);
    }
  }
  if (req.body !== undefined && req.body !== null) {
    const serialized = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    parts.push(`--data-raw '${serialized.replace(/'/g, "'\\''")}'`);
  }
  return parts.join(' \\\n  ');
}

function parseRawHeaderString(headerBlock: string, redactSet: Set<string>): Record<string, string> {
  const headers: Record<string, string> = {};
  const lines = headerBlock.split(/\r?\n/);
  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim();
    const value = line.slice(colonIdx + 1).trim();
    headers[key] = redactSet.has(key.toLowerCase()) ? '[REDACTED]' : value;
  }
  return headers;
}

function resolveFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (typeof URL !== 'undefined' && input instanceof URL) return input.toString();
  if (typeof input === 'object' && input !== null && 'url' in input) {
    return String((input as Request).url);
  }
  return String(input);
}

function installFetchInterceptor(
  context: PluginContext,
  opts: NormalizedNetworkOptions,
): (() => void) | undefined {
  const target = globalThis as { fetch?: typeof fetch };
  if (typeof target.fetch !== 'function') {
    return undefined;
  }

  const originalFetch = target.fetch.bind(globalThis);

  target.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = resolveFetchUrl(input);
    if (shouldIgnoreUrl(url, opts.ignorePatterns)) {
      return originalFetch(input, init);
    }

    const requestId = createUniqueId('net');
    const method = (init?.method ?? (input as Request)?.method ?? 'GET').toUpperCase();
    const rawHeaders = init?.headers ?? (input as Request)?.headers;
    const headers = normalizeHeaders(rawHeaders, opts.redactSet);
    const requestBody = parseBodyPreview(init?.body, opts.maxBodyLength);
    const graphqlOperation = extractGraphqlOperation(requestBody);
    const startedAt = Date.now();

    const startPayload: NetworkRequestPayload = {
      requestId,
      phase: 'start',
      method,
      url,
      headers,
      requestBody,
      graphqlOperation,
      transport: 'fetch',
    };
    context.send('network', startPayload);

    try {
      const response = await originalFetch(input, init);
      const durationMs = Date.now() - startedAt;
      const responseHeaders = normalizeHeaders(response.headers, opts.redactSet);
      let responseBody: unknown;
      let responseSizeBytes: number | undefined;

      try {
        const cloned = response.clone();
        const text = await cloned.text();
        responseSizeBytes = text.length;
        responseBody = parseBodyPreview(text, opts.maxBodyLength);
      } catch {
        responseBody = '[Unreadable response body]';
      }

      const completePayload: NetworkRequestPayload = {
        requestId,
        phase: 'complete',
        method,
        url,
        headers,
        requestBody,
        status: response.status,
        statusText: response.statusText,
        responseHeaders,
        responseBody,
        durationMs,
        responseSizeBytes,
        graphqlOperation,
        transport: 'fetch',
      };
      context.send('network', completePayload);
      return response;
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const errorPayload: NetworkRequestPayload = {
        requestId,
        phase: 'error',
        method,
        url,
        headers,
        requestBody,
        durationMs,
        errorMessage: err instanceof Error ? err.message : String(err),
        graphqlOperation,
        transport: 'fetch',
      };
      context.send('network', errorPayload);
      throw err;
    }
  };

  return () => {
    target.fetch = originalFetch;
  };
}

interface XhrTrackerState {
  requestId: string;
  method: string;
  url: string;
  headers: Record<string, string>;
  startedAt: number;
  ignored: boolean;
}

function installXhrInterceptor(
  context: PluginContext,
  opts: NormalizedNetworkOptions,
): (() => void) | undefined {
  const XhrCtor = (globalThis as { XMLHttpRequest?: typeof XMLHttpRequest }).XMLHttpRequest;
  if (!XhrCtor || !XhrCtor.prototype) {
    return undefined;
  }

  const proto = XhrCtor.prototype;
  const origOpen = proto.open;
  const origSetRequestHeader = proto.setRequestHeader;
  const origSend = proto.send;
  const stateMap = new WeakMap<XMLHttpRequest, XhrTrackerState>();

  proto.open = function openPatched(
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ): void {
    const urlStr = String(url);
    stateMap.set(this, {
      requestId: createUniqueId('xhr'),
      method: method.toUpperCase(),
      url: urlStr,
      headers: {},
      startedAt: 0,
      ignored: shouldIgnoreUrl(urlStr, opts.ignorePatterns),
    });
    return (origOpen as (...args: unknown[]) => void).apply(this, [method, url, ...rest]);
  } as typeof proto.open;

  proto.setRequestHeader = function setRequestHeaderPatched(
    this: XMLHttpRequest,
    header: string,
    value: string,
  ): void {
    const tracker = stateMap.get(this);
    if (tracker && !tracker.ignored) {
      tracker.headers[header] = opts.redactSet.has(header.toLowerCase()) ? '[REDACTED]' : value;
    }
    return origSetRequestHeader.call(this, header, value);
  };

  proto.send = function sendPatched(
    this: XMLHttpRequest,
    body?: Document | XMLHttpRequestBodyInit | null,
  ): void {
    const tracker = stateMap.get(this);
    if (!tracker || tracker.ignored) {
      return origSend.call(this, body);
    }

    tracker.startedAt = Date.now();
    const requestBody = parseBodyPreview(body, opts.maxBodyLength);
    const graphqlOperation = extractGraphqlOperation(requestBody);

    context.send<NetworkRequestPayload>('network', {
      requestId: tracker.requestId,
      phase: 'start',
      method: tracker.method,
      url: tracker.url,
      headers: tracker.headers,
      requestBody,
      graphqlOperation,
      transport: 'xhr',
    });

    const onLoadEnd = () => {
      this.removeEventListener('loadend', onLoadEnd);
      const durationMs = Date.now() - tracker.startedAt;
      if (this.status === 0) {
        context.send<NetworkRequestPayload>('network', {
          requestId: tracker.requestId,
          phase: 'error',
          method: tracker.method,
          url: tracker.url,
          headers: tracker.headers,
          requestBody,
          durationMs,
          errorMessage: 'Network request failed',
          graphqlOperation,
          transport: 'xhr',
        });
        return;
      }

      const rawResponseHeaders =
        typeof this.getAllResponseHeaders === 'function' ? this.getAllResponseHeaders() : '';
      const responseText = typeof this.responseText === 'string' ? this.responseText : undefined;

      context.send<NetworkRequestPayload>('network', {
        requestId: tracker.requestId,
        phase: 'complete',
        method: tracker.method,
        url: tracker.url,
        headers: tracker.headers,
        requestBody,
        status: this.status,
        statusText: this.statusText,
        responseHeaders: parseRawHeaderString(rawResponseHeaders, opts.redactSet),
        responseBody: parseBodyPreview(responseText ?? this.response, opts.maxBodyLength),
        durationMs,
        responseSizeBytes: responseText ? responseText.length : undefined,
        graphqlOperation,
        transport: 'xhr',
      });
    };

    this.addEventListener('loadend', onLoadEnd);
    return origSend.call(this, body);
  };

  return () => {
    proto.open = origOpen;
    proto.setRequestHeader = origSetRequestHeader;
    proto.send = origSend;
  };
}

export function networkPlugin(options?: NetworkPluginOptions): DevPulsePlugin {
  const opts = normalizeOptions(options);

  return {
    name: 'network',
    setup(context) {
      const cleanups: Array<() => void> = [];

      if (opts.captureFetch) {
        const cleanupFetch = installFetchInterceptor(context, opts);
        if (cleanupFetch) cleanups.push(cleanupFetch);
      }

      if (opts.captureXhr) {
        const cleanupXhr = installXhrInterceptor(context, opts);
        if (cleanupXhr) cleanups.push(cleanupXhr);
      }

      const unsubReplay = context.onAction('network.replay', async (action) => {
        if (action.type !== 'network.replay') return;
        const fetchFn = (globalThis as { fetch?: typeof fetch }).fetch;
        if (typeof fetchFn !== 'function') return;

        const init: RequestInit = {
          method: action.method,
          headers: action.headers,
        };
        if (action.body !== undefined && action.method !== 'GET' && action.method !== 'HEAD') {
          init.body = action.body;
        }
        await fetchFn(action.url, init);
      });
      cleanups.push(unsubReplay);

      return () => {
        for (const cleanup of cleanups) {
          cleanup();
        }
      };
    },
  };
}
