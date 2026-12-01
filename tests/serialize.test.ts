import { describe, expect, it } from 'vitest';
import { safeJsonStringify, safeSerialize } from '../src/core/serialize';

describe('safeSerialize', () => {
  it('handles circular object references without throwing', () => {
    const node: Record<string, unknown> = { name: 'root' };
    node.self = node;

    const result = safeSerialize(node) as Record<string, unknown>;
    expect(result.name).toBe('root');
    expect(result.self).toBe('[Circular]');
  });

  it('serializes Error, Map, Set, BigInt, Symbol, and Function', () => {
    const err = new TypeError('bad input');
    const input = {
      err,
      map: new Map([['a', 1]]),
      set: new Set(['x', 'y']),
      big: BigInt(42),
      sym: Symbol('token'),
      fn: function handlePress() {},
    };

    const result = safeSerialize(input) as Record<string, unknown>;
    expect((result.err as Record<string, unknown>).__type).toBe('Error');
    expect((result.err as Record<string, unknown>).name).toBe('TypeError');
    expect(result.map).toEqual({ __type: 'Map', entries: { a: 1 } });
    expect(result.set).toEqual({ __type: 'Set', values: ['x', 'y'] });
    expect(result.big).toBe('42n');
    expect(result.sym).toBe('Symbol(token)');
    expect(result.fn).toBe('[Function: handlePress]');
  });

  it('truncates long strings and caps nesting depth', () => {
    const longText = 'a'.repeat(50);
    const nested = { a: { b: { c: { d: 'deep' } } } };

    expect(safeSerialize(longText, { maxStringLength: 10 })).toBe('aaaaaaaaaa… [truncated 40 chars]');
    expect(safeSerialize(nested, { maxDepth: 2 })).toEqual({
      a: { b: '[Object]' },
    });
    expect(() => safeJsonStringify({ nonFinite: Number.NaN })).not.toThrow();
  });
});
