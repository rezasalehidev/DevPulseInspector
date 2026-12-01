export const DEFAULT_MAX_DEPTH = 6;
export const DEFAULT_MAX_STRING_LENGTH = 8192;
export const DEFAULT_MAX_COLLECTION_ITEMS = 100;

export interface SerializeOptions {
  maxDepth?: number;
  maxStringLength?: number;
  maxCollectionItems?: number;
}

interface NormalizedOptions {
  maxDepth: number;
  maxStringLength: number;
  maxCollectionItems: number;
}

function normalizeOptions(options?: SerializeOptions): NormalizedOptions {
  return {
    maxDepth: options?.maxDepth ?? DEFAULT_MAX_DEPTH,
    maxStringLength: options?.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH,
    maxCollectionItems: options?.maxCollectionItems ?? DEFAULT_MAX_COLLECTION_ITEMS,
  };
}

function truncateString(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  const omitted = text.length - maxLength;
  return `${text.slice(0, maxLength)}… [truncated ${omitted} chars]`;
}

function serializeError(error: Error, maxStringLength: number): Record<string, unknown> {
  return {
    __type: 'Error',
    name: error.name,
    message: truncateString(error.message, maxStringLength),
    stack: error.stack ? truncateString(error.stack, maxStringLength) : undefined,
  };
}

function serializeObject(
  value: object,
  depth: number,
  seen: WeakSet<object>,
  opts: NormalizedOptions,
): unknown {
  if (seen.has(value)) {
    return '[Circular]';
  }
  if (value instanceof Error) {
    return serializeError(value, opts.maxStringLength);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  }
  if (value instanceof RegExp) {
    return value.toString();
  }
  if (depth >= opts.maxDepth) {
    return Array.isArray(value) ? `[Array(${value.length})]` : '[Object]';
  }

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const slice = value.slice(0, opts.maxCollectionItems);
      const mapped = slice.map((item) => serializeValue(item, depth + 1, seen, opts));
      if (value.length > opts.maxCollectionItems) {
        mapped.push(`… (${value.length - opts.maxCollectionItems} more items)`);
      }
      return mapped;
    }

    if (value instanceof Map) {
      const entries: Record<string, unknown> = {};
      let count = 0;
      for (const [k, v] of value.entries()) {
        if (count >= opts.maxCollectionItems) break;
        entries[String(k)] = serializeValue(v, depth + 1, seen, opts);
        count += 1;
      }
      return { __type: 'Map', entries };
    }

    if (value instanceof Set) {
      const items: unknown[] = [];
      for (const item of value.values()) {
        if (items.length >= opts.maxCollectionItems) break;
        items.push(serializeValue(item, depth + 1, seen, opts));
      }
      return { __type: 'Set', values: items };
    }

    const record: Record<string, unknown> = {};
    const keys = Object.keys(value);
    const limit = Math.min(keys.length, opts.maxCollectionItems);
    for (let i = 0; i < limit; i += 1) {
      const key = keys[i];
      if (key === undefined) continue;
      try {
        const raw = (value as Record<string, unknown>)[key];
        record[key] = serializeValue(raw, depth + 1, seen, opts);
      } catch {
        record[key] = '[Unreadable]';
      }
    }
    if (keys.length > opts.maxCollectionItems) {
      record.__truncatedKeys = keys.length - opts.maxCollectionItems;
    }
    return record;
  } finally {
    seen.delete(value);
  }
}

function serializeValue(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
  opts: NormalizedOptions,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  switch (typeof value) {
    case 'string':
      return truncateString(value, opts.maxStringLength);
    case 'number':
      return Number.isFinite(value) ? value : String(value);
    case 'boolean':
      return value;
    case 'bigint':
      return `${value.toString()}n`;
    case 'symbol':
      return value.toString();
    case 'function': {
      const fnName = (value as { name?: string }).name || 'anonymous';
      return `[Function: ${fnName}]`;
    }
    case 'object':
      return serializeObject(value, depth, seen, opts);
  }
}

export function safeSerialize(value: unknown, options?: SerializeOptions): unknown {
  const opts = normalizeOptions(options);
  return serializeValue(value, 0, new WeakSet<object>(), opts);
}

export function safeJsonStringify(value: unknown, space?: number): string {
  try {
    return JSON.stringify(safeSerialize(value), null, space);
  } catch {
    return '"[Unserializable]"';
  }
}
